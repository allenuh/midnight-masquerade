import { randomInt } from 'node:crypto';
import { createServer } from 'node:http';
import { performance } from 'node:perf_hooks';
import { WebSocket, WebSocketServer } from 'ws';
import { flashlightStage } from '../shared/flashlight.js';
import { GAMEPLAY } from '../shared/gameplay-config.js';
import { chooseLook, isColourId, spareLooks, type Look } from '../shared/colours.js';
import { isMaskId } from '../shared/masks.js';
import { botName, cleanName } from '../shared/names.js';
import type { RoomMessage, ServerMessage } from '../shared/protocol.js';
import {
  MIN_PLAYERS, PLAYER_COUNT, STEP_SECONDS, abandonRound, createGame, expireInput,
  hunterProximity, reviveTicks, secondsToTicks, setInput, snapshotFor, startRound, stepGame, type Game,
} from './game.js';
import { loadMapCatalog, type MapCatalog, type MapEntry } from './maps.js';
import { defaultTuning, tuningDifferences, validateTuning, type Tuning } from '../shared/tuning.js';
import { botId, createBots, stepBots, type Bots } from './bots/index.js';
import { dummyLooks, isDebugRole, startDebugRound } from './debug-room.js'; // DEBUG-ROOM

// `look` is the mask and colour this client has while in a room (src/shared/colours.ts): each unique in its room.
// `name` is what they asked to go by there, '' if nothing (src/shared/names.ts): never logged.
// `waiting` is the Discord instance they wait for a seat in, with the message that asked for it.
type Client = {
  id: string; socket: WebSocket; lastInput: number; alive: boolean; room: Room | null; look: Look; name: string;
  waiting: { instance: string; wanted: Record<string, unknown> } | null;
};
// The host's only authority is starting rounds and choosing the map between them; the
// simulation never consults it. `map` is the catalogue entry the room's game plays on.
type Room = {
  code: string; host: Client; players: Client[]; game: Game; map: MapEntry; lastStart: number;
  // How many bots sit after the players, and the minds of those in the round (none in the lobby).
  botCount: number; bots: Bots;
  // The Discord Activity instance this room is for: everyone who opened the game in one channel.
  instance?: string;
  debug?: true; // DEBUG-ROOM
};

// Room codes avoid characters that are easily confused when read aloud or typed.
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const CODE_LENGTH = 4;
export const ROOM_CODE_PATTERN = new RegExp(`^[${CODE_ALPHABET}]{${CODE_LENGTH}}$`);

const INSTANCE_PATTERN = /^[\w-]{1,200}$/;

// What a new room starts on: the defaults from gameplay-config.ts, with the match length
// taken from MATCH_SECONDS when the server was started with one. A server-side knob only;
// the host may still change it in the lobby like any other value.
export function roomTuning(): Tuning {
  const tuning = defaultTuning();
  const override = Number(process.env.MATCH_SECONDS);
  if (Number.isFinite(override) && override > 0) tuning.matchSeconds = override;
  return tuning;
}

// `log` is the console line per connection and room event; tests turn it off.
export function createGameServer(catalog: MapCatalog = loadMapCatalog(), { log = true } = {}) {
  const server = createServer();
  const sockets = new WebSocketServer({ noServer: true, maxPayload: 4096, perMessageDeflate: false });
  // The game socket lives at /ws, relative to whatever origin served the page. Any other
  // upgrade is refused and closed, unless another listener shares this server (Vite's
  // HMR socket in development), in which case it is that listener's to answer.
  server.on('upgrade', (request, socket, head) => {
    if (request.url?.split('?')[0] !== '/ws') {
      if (server.listenerCount('upgrade') === 1) socket.end('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n');
      return;
    }
    sockets.handleUpgrade(request, socket, head, (client) => sockets.emit('connection', client, request));
  });
  const rooms = new Map<string, Room>();
  const clients = new Set<Client>();
  let nextClientId = 1;
  let closing = false;

  // Connection and room events on the server console, so a remote session can be
  // followed from the host machine: connection ids and room codes only, nothing that
  // identifies a person, and nothing stored.
  function logRoom(room: Room, event: string): void {
    if (log) console.log(`[room] ${room.code} ${event} (${room.players.length}/${PLAYER_COUNT}${room.botCount > 0 ? ` +${room.botCount} bots` : ''})`);
  }
  function logConnection(client: Client, event: string): void {
    if (log) console.log(`[conn] ${client.id} ${event}, ${clients.size} connected`);
  }

  function send(client: Client, message: ServerMessage): void {
    if (client.socket.readyState !== WebSocket.OPEN) return;
    if (client.socket.bufferedAmount > 64 * 1024) {
      client.socket.terminate();
      return;
    }
    client.socket.send(JSON.stringify(message));
  }

  function broadcastRoom(room: Room): void {
    const guests = room.players.map((guest) => guest.look);
    const dummies = room.debug ? dummyLooks(guests) : []; // DEBUG-ROOM
    const looks = [...guests, ...spareLooks(guests, room.botCount), ...dummies];
    for (const [seat, player] of room.players.entries()) {
      send(player, {
        type: 'room', code: room.code, players: room.players.length, host: room.host === player, seat,
        inRound: room.game.roundState !== 'lobby',
        maps: catalog.summaries, mapId: room.map.id, tuning: room.game.tuning,
        masks: looks.map((look) => look.mask), colours: looks.map((look) => look.colour),
        names: room.players.map((guest) => guest.name),
        bots: room.botCount,
        dummies: dummies.length, // DEBUG-ROOM
      });
    }
  }

  // The full map, from which a client builds its scene. Sent to one client on join and to
  // everyone when the host switches; the client bundles no map of its own.
  function sendMap(client: Client, room: Room): void {
    send(client, { type: 'map', map: room.map.map });
  }

  function broadcastSnapshots(room: Room): void {
    if (room.game.roundState === 'lobby') return;
    // Each player's role is bound to its connection id, never supplied by a message.
    for (const player of room.players) send(player, snapshotFor(room.game, player.id));
  }

  // One line of playtest data per finished round, on the server console. Counters only:
  // no storage, no player identity, no telemetry service.
  function logRoundStats(room: Room): void {
    const { game } = room;
    const { stats } = game;
    const lightSeconds = Object.entries(stats.lightTicks)
      .map(([id, ticks]) => `${id} ${(ticks * STEP_SECONDS).toFixed(1)}s`).join(' ');
    console.log(
      `[round] room=${room.code} id=${game.roundId} result=${game.result}` +
      ` duration=${(game.tuning.matchSeconds - game.timeTicks * STEP_SECONDS).toFixed(1)}s` +
      ` creatureHp=${game.creatureState.hp.toFixed(1)} downs=${stats.incapacitations} revives=${stats.revives}` +
      ` batteries=${stats.pickupsCollected} exposure=${(stats.exposureTicks * STEP_SECONDS).toFixed(1)}s light=[${lightSeconds}]` +
      ` tuning=[${tuningDifferences(game.tuning)}]`,
    );
  }

  // DEBUG_SERVER=1 prints the whole balance picture once a second, including every
  // Hunter's proximity band. Deliberately server-side: no client is ever sent the four
  // bands together, because that would locate the Creature by triangulation.
  const debugServer = process.env.DEBUG_SERVER === '1';
  function logDebugState(room: Room): void {
    const { game, code } = room;
    const state = game.creatureState;
    // The one place the battery's spawn countdown appears: clients are told where the
    // battery is, never when the next one is due.
    const battery = game.pickup.at === null
      ? `none (next in ${(game.pickup.spawnTicks * STEP_SECONDS).toFixed(1)}s)`
      : `point ${game.pickup.at}`;
    const hunters = game.hunters.map((hunter) =>
      `${hunter.id} ${hunter.battery.toFixed(0)}/${flashlightStage(hunter.battery)}` +
      ` ${hunter.down ? `DOWN ${Math.floor(100 * hunter.reviveTicks / reviveTicks(game.tuning))}%` : 'ACTIVE'}` +
      ` ${hunterProximity(game, hunter)}${room.bots.has(hunter.player) ? ` bot:${room.bots.get(hunter.player)!.state}` : ''}`).join(' | ');
    console.log(
      `[debug] room=${code} t=${(game.timeTicks * STEP_SECONDS).toFixed(1)}s hp=${state.hp.toFixed(1)}` +
      ` sprintCd=${(state.sprintCooldownTicks * STEP_SECONDS).toFixed(1)}` +
      ` staggerCd=${(state.staggerCooldownTicks * STEP_SECONDS).toFixed(1)}` +
      ` burn=${(state.burnTicks * STEP_SECONDS).toFixed(1)}` +
      ` battery=${battery}` +
      ` active=${game.hunters.filter((hunter) => !hunter.down).length} :: ${hunters}`,
    );
  }

  function newCode(): string {
    let code: string;
    do {
      code = '';
      for (let index = 0; index < CODE_LENGTH; index++) code += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
    } while (rooms.has(code));
    return code;
  }

  // How a room's players look now and what they go by, for the round about to start. The bots look as the
  // lobby showed them.
  const roomLooks = (room: Room): Map<string, Look> => new Map([
    ...room.players.map((player) => [player.id, player.look] as const),
    ...spareLooks(room.players.map((player) => player.look), room.botCount).map((look, index) => [botId(index), look] as const),
  ]);
  const roomNames = (room: Room): Map<string, string> => new Map([
    ...room.players.map((player) => [player.id, player.name] as const),
    ...Array.from({ length: room.botCount }, (_, index) => [botId(index), botName(index)] as const),
  ]);

  // `wanted` (here and in joinRoom) is the message itself, whose mask, colour and name may be anything.
  function createRoom(client: Client, wanted: Record<string, unknown>, debug = false, instance?: string): void { // DEBUG-ROOM: the debug parameter
    const map = catalog.default;
    client.look = chooseLook(wanted, 0, []);
    client.name = cleanName(wanted.name);
    const room: Room = {
      code: newCode(), host: client, players: [client], game: createGame(map.world, roomTuning()), map, lastStart: -Infinity,
      botCount: 0, bots: new Map(), instance,
    };
    if (debug) room.debug = true; // DEBUG-ROOM
    rooms.set(room.code, room);
    client.room = room;
    client.waiting = null;
    logRoom(room, `${debug ? 'debug room ' : ''}created by ${client.id} on ${map.id}`); // DEBUG-ROOM: the debug label
    sendMap(client, room);
    broadcastRoom(room);
  }

  // Host only, and only between rounds: a finished round is dropped (roles forgotten, ids
  // kept) and the room's game is rebuilt on the new map. During the reveal or a running
  // round the request is ignored, so a mis-click never cuts a round short.
  function selectMap(room: Room, id: string): void {
    const entry = catalog.entries.find((candidate) => candidate.id === id);
    if (!entry || entry === room.map) return;
    if (room.game.roundState === 'reveal' || room.game.roundState === 'running') return;
    if (room.game.roundState === 'ended') abandonRound(room.game);
    room.map = entry;
    room.game.world = entry.world;
    for (const player of room.players) sendMap(player, room);
    broadcastRoom(room);
    seatWaiting(room.instance);
  }

  // Host only, and only between rounds, with the same finished-round handling as the map
  // picker. The whole table is replaced at once and only if every value validates, so the
  // room never holds a half-applied or out-of-bounds tuning. It takes effect at the next
  // start; a running or revealing round is never altered underneath the players.
  function tuneRoom(room: Room, raw: unknown): void {
    const tuning = validateTuning(raw);
    if (!tuning) return;
    if (room.game.roundState === 'reveal' || room.game.roundState === 'running') return;
    room.game.tuning = tuning;
    if (room.game.roundState === 'ended') abandonRound(room.game);
    logRoom(room, `tuning ${tuningDifferences(tuning)}`);
    broadcastRoom(room);
    seatWaiting(room.instance);
  }

  function joinRoom(client: Client, code: string, wanted: Record<string, unknown>): void {
    const room = rooms.get(code);
    if (!room) {
      send(client, { type: 'error', reason: 'not-found' });
      return;
    }
    if (room.players.length >= PLAYER_COUNT) {
      send(client, { type: 'error', reason: 'full' });
      return;
    }
    // A round may leave seats empty, but nobody takes one until it is over and the room is back in
    // the lobby: a player without a role in the round has no snapshot.
    if (room.game.roundState !== 'lobby') {
      send(client, { type: 'error', reason: 'started' });
      return;
    }
    client.look = chooseLook(wanted, room.players.length, room.players.map((player) => player.look));
    client.name = cleanName(wanted.name);
    room.players.push(client);
    // In a room filled up with bots, one of them makes way.
    room.botCount = Math.min(room.botCount, PLAYER_COUNT - room.players.length);
    client.room = room;
    client.waiting = null;
    logRoom(room, `${client.id} joined`);
    sendMap(client, room);
    broadcastRoom(room);
  }

  // Discord has already brought these players together, so nobody is turned away: whoever finds no seat
  // waits for one.
  function enterInstance(client: Client, instance: string, wanted: Record<string, unknown>): void {
    const room = [...rooms.values()].find((candidate) => candidate.instance === instance);
    if (!room) {
      createRoom(client, wanted, false, instance);
    } else if (room.game.roundState === 'lobby' && room.players.length < PLAYER_COUNT) {
      joinRoom(client, room.code, wanted);
    } else {
      client.waiting = { instance, wanted };
      send(client, { type: 'waiting', reason: room.game.roundState === 'lobby' ? 'full' : 'started' });
    }
  }

  // Called whenever an instance's room is back in the lobby, loses a guest there, or closes. The longest
  // connected come first.
  function seatWaiting(instance: string | undefined): void {
    if (instance === undefined) return;
    for (const client of clients) {
      if (client.waiting?.instance === instance) enterInstance(client, instance, client.waiting.wanted);
    }
  }

  // Disconnect policy, also used when a player leaves with the room's Leave button (the
  // connection then stays open for the title screen). During a round it goes on without them: their
  // character stands where it is for the rest of it, and can still be caught, revived or burned. If
  // they were the host, the next guest to have joined becomes it, as someone has to end the result
  // screen. Outside a round, host gone: the room closes and everyone else is told why; anyone else
  // gone: a finished round is dropped and the rest are back in the lobby. No reconnect or takeover.
  // A Discord room outlives its host there too, as the others are still in the channel: the next guest
  // becomes the host.
  function leaveRoom(client: Client): void {
    const room = client.room;
    if (!room) return;
    client.room = null;
    room.players = room.players.filter((player) => player !== client);
    if (room.players.length === 0) {
      rooms.delete(room.code);
      logRoom(room, `${client.id} left; room closed`);
      seatWaiting(room.instance);
      return;
    }
    if (room.game.roundState === 'reveal' || room.game.roundState === 'running') {
      // Nothing more comes from them, so what they held when they left must not stay held.
      expireInput(room.game, client.id);
      const wasHost = room.host === client;
      if (wasHost) room.host = room.players[0];
      logRoom(room, `${client.id} left; the round goes on${wasHost ? `, host is now ${room.host.id}` : ''}`);
      broadcastRoom(room);
      return;
    }
    if (room.host === client && room.instance === undefined) {
      rooms.delete(room.code);
      logRoom(room, `host ${client.id} left; room closed`);
      for (const player of room.players) {
        player.room = null;
        send(player, { type: 'error', reason: 'host-left' });
        player.socket.close(1000, 'The host left the room');
      }
      return;
    }
    if (room.host === client) room.host = room.players[0];
    if (room.game.roundState === 'ended') abandonRound(room.game);
    logRoom(room, `${client.id} left`);
    broadcastRoom(room);
    seatWaiting(room.instance);
  }

  function handleMessage(client: Client, message: unknown, now: number): void {
    if (typeof message !== 'object' || message === null || Array.isArray(message)) return;
    const room = client.room;
    if (room && setInput(room.game, client.id, message)) {
      client.lastInput = now;
      return;
    }
    const fields = message as Record<string, unknown>;
    const keys = Object.keys(fields);
    // Only these fields, besides `type`: a message with any other is ignored.
    const only = (...allowed: string[]): boolean => keys.every((key) => key === 'type' || allowed.includes(key));
    if (fields.type === 'create' && only('mask', 'colour', 'name') && !room) {
      createRoom(client, fields);
    } else if (fields.type === 'join' && only('code', 'mask', 'colour', 'name') && typeof fields.code === 'string' && !room) {
      const code = fields.code.trim().toUpperCase();
      if (ROOM_CODE_PATTERN.test(code)) joinRoom(client, code, fields);
      else send(client, { type: 'error', reason: 'not-found' });
    } else if (
      fields.type === 'enter' && only('instance', 'mask', 'colour', 'name') && !room && !client.waiting &&
      typeof fields.instance === 'string' && INSTANCE_PATTERN.test(fields.instance)
    ) {
      enterInstance(client, fields.instance, fields);
    } else if (
      fields.type === 'look' && keys.length === 3 && isMaskId(fields.mask) && isColourId(fields.colour) &&
      room && room.game.roundState === 'lobby' &&
      !room.players.some((player) => player !== client && (player.look.mask === fields.mask || player.look.colour === fields.colour))
    ) {
      // Looks change in the lobby only, and never to a mask or a colour another guest has.
      client.look = { mask: fields.mask, colour: fields.colour };
      broadcastRoom(room);
    } else if (
      fields.type === 'name' && keys.length === 2 && typeof fields.name === 'string' && room && room.game.roundState === 'lobby'
    ) {
      client.name = cleanName(fields.name);
      broadcastRoom(room);
    } else if (
      fields.type === 'bots' && keys.length === 2 && room && room.host === client && room.game.roundState === 'lobby' &&
      !room.debug && // DEBUG-ROOM: dummies sit in a test lobby's seats
      typeof fields.count === 'number' && Number.isInteger(fields.count) && fields.count >= 0 &&
      fields.count <= PLAYER_COUNT - room.players.length
    ) {
      room.botCount = fields.count;
      logRoom(room, 'bots changed');
      broadcastRoom(room);
    } else if (fields.type === 'selectMap' && keys.length === 2 && typeof fields.id === 'string' && room && room.host === client) {
      selectMap(room, fields.id);
    } else if (fields.type === 'tune' && keys.length === 2 && room && room.host === client) {
      tuneRoom(room, fields.tuning);
    } else if (
      fields.type === 'start' && keys.length === 1 && room && room.host === client &&
      room.players.length + room.botCount >= MIN_PLAYERS && now - room.lastStart >= 500
    ) {
      // Starting again during or after a round is the testing reset: new spawns, new roles.
      room.lastStart = now;
      // Play again skips the lobby, where those waiting would have been given the free seats.
      if (room.instance !== undefined && room.game.roundState === 'ended') {
        abandonRound(room.game);
        seatWaiting(room.instance);
      }
      room.bots = createBots(room.botCount);
      const bots = new Set(room.bots.keys());
      startRound(room.game, [...room.players.map((player) => player.id), ...bots], roomLooks(room), roomNames(room), bots);
      broadcastSnapshots(room);
    } else if (fields.type === 'lobby' && keys.length === 1 && room && room.host === client && room.game.roundState === 'ended') {
      // The result screen's "Back to the lobby": the finished round is dropped (roles forgotten)
      // and everyone returns to the room screen. Only once a round has ended, so it never cuts
      // one short.
      abandonRound(room.game);
      logRoom(room, 'back to the lobby');
      broadcastRoom(room);
      seatWaiting(room.instance);
    } else if (fields.type === 'leave' && keys.length === 1 && room) {
      leaveRoom(client);
    // DEBUG-ROOM: create a debug room, and start one with any number of players.
    } else if (fields.type === 'debugCreate' && only('mask', 'colour', 'name') && !room) {
      createRoom(client, fields, true);
    } else if (
      fields.type === 'debugStart' && keys.length === 2 && isDebugRole(fields.role) && room?.debug && room.host === client &&
      now - room.lastStart >= 500
    ) {
      room.lastStart = now;
      startDebugRound(room.game, room.players.map((player) => player.id), client.id, fields.role, roomLooks(room), roomNames(room));
      broadcastSnapshots(room);
    // DEBUG-ROOM end
    // DEBUG-MENU: the host sets the running clock; at 0 the next step ends the round as expired.
    } else if (
      fields.type === 'setClock' && keys.length === 2 && typeof fields.seconds === 'number' && room && room.host === client &&
      room.game.roundState === 'running' && fields.seconds >= 0 && fields.seconds <= room.game.tuning.matchSeconds
    ) {
      room.game.timeTicks = secondsToTicks(fields.seconds);
    // The host brings the Creature's HP to zero; the next step starts the exorcism.
    } else if (fields.type === 'exorcise' && keys.length === 1 && room && room.host === client && room.game.roundState === 'running') {
      room.game.creatureState.hp = 0;
    // DEBUG-MENU end
    }
  }

  sockets.on('connection', (socket) => {
    socket.on('error', () => socket.terminate());
    const client: Client = { id: `p${nextClientId++}`, socket, lastInput: performance.now(), alive: true, room: null, look: chooseLook({}, 0, []), name: '', waiting: null };
    clients.add(client);
    logConnection(client, 'connected');

    socket.on('pong', () => { client.alive = true; });
    socket.on('message', (data, isBinary) => {
      if (isBinary || closing) return;
      let message: unknown;
      try {
        message = JSON.parse(data.toString());
      } catch {
        return;
      }
      handleMessage(client, message, performance.now());
    });

    socket.on('close', () => {
      clients.delete(client);
      if (closing) return;
      logConnection(client, 'disconnected');
      leaveRoom(client);
    });
  });

  // Input volume cannot advance simulation time. A stalled loop slows the game
  // instead of applying a large catch-up step or accepting a client's delta time.
  let debugTicks = 0;
  function stepRooms(now: number): void {
    debugTicks += 1;
    for (const room of rooms.values()) {
      if (room.game.roundState === 'lobby') continue;
      for (const player of room.players) {
        if (now - player.lastInput > GAMEPLAY.inputTimeoutMs) expireInput(room.game, player.id);
      }
      const wasRunning = room.game.roundState === 'running';
      stepBots(room.game, room.bots);
      stepGame(room.game);
      broadcastSnapshots(room);
      if (wasRunning && room.game.roundState === 'ended') logRoundStats(room);
      if (debugServer && room.game.roundState === 'running' && debugTicks % GAMEPLAY.tickRate === 0) logDebugState(room);
    }
  }

  // Fixed steps, paced by the clock rather than by the timer's own cadence: a timer
  // asked for 34 ms fires every ~47 ms on Windows (15.6 ms granularity), which would run
  // every room at 70 % speed. The timer fires at half a step and each firing takes the
  // steps real time owes, at most MAX_CATCH_UP_STEPS, so a genuine stall still slows the
  // game instead of replaying a burst; the time beyond the cap is dropped, not owed.
  const STEP_MS = 1000 / GAMEPLAY.tickRate;
  const MAX_CATCH_UP_STEPS = 3;
  let nextStepAt = performance.now();
  const tick = setInterval(() => {
    const now = performance.now();
    for (let steps = 0; nextStepAt <= now && steps < MAX_CATCH_UP_STEPS; steps++) {
      nextStepAt += STEP_MS;
      stepRooms(now);
    }
    if (nextStepAt < now) nextStepAt = now;
  }, Math.ceil(STEP_MS / 2));

  const heartbeat = setInterval(() => {
    for (const client of clients) {
      if (!client.alive) client.socket.terminate();
      else {
        client.alive = false;
        client.socket.ping();
      }
    }
  }, 5000);

  async function close(): Promise<void> {
    closing = true;
    clearInterval(tick);
    clearInterval(heartbeat);
    rooms.clear();
    for (const socket of sockets.clients) socket.terminate();
    await new Promise<void>((resolve) => sockets.close(() => resolve()));
    await new Promise<void>((resolve) => {
      if (!server.listening) return resolve();
      server.close(() => resolve());
      server.closeAllConnections();
    });
  }

  return { server, close };
}
