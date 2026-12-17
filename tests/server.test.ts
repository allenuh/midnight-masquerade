import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import type { AddressInfo } from 'node:net';
import WebSocket from 'ws';
import { loadMapCatalog, type MapCatalog } from '../src/server/maps.js';
import { ROOM_CODE_PATTERN, createGameServer } from '../src/server/server.js';
import { MARKER, createEmptyMap } from '../src/shared/map/schema.js';
import { buildWorld } from '../src/shared/map/world.js';
import { GAMEPLAY } from '../src/shared/gameplay-config.js';
import { defaultTuning, type Tuning } from '../src/shared/tuning.js';
import type { HunterView, Position } from '../src/shared/protocol.js';
import { wallDistance } from '../src/shared/raycast.js';
import { HUNTER_PAYLOAD_KEYS, HUNTER_VIEW_KEYS, TEST_MAP, TEST_MAP_PATH, TEST_WORLD, testCatalog } from './helpers/game.js';
import { keysToward } from './helpers/navigate.js';

type Message = {
  type: string;
  reason?: string;
  code?: string;
  players?: number;
  host?: boolean;
  seat?: number;
  inRound?: boolean;
  maps?: { id: string; name: string }[];
  mapId?: string;
  masks?: string[];
  colours?: string[];
  names?: string[];
  dummies?: number;
  bots?: number;
  map?: unknown;
  role?: 'hunter' | 'creature';
  roundId?: number;
  roundState?: string;
  result?: string | null;
  hunters?: HunterView[];
  self?: string;
  proximity?: string;
  creatureHp?: number;
  creature?: Position | { position: Position; staggered: boolean; sprinting: boolean; burning: boolean };
  hp?: number;
  attackCooldown?: number;
  timeRemaining?: number;
  tuning?: Tuning;
  stats?: { caught: number; revived: number; batteries: number; lit: number; flashlight: Record<string, number>; culprit: { name: string; mask: string; colour: string } };
};

const idle = { up: false, down: false, left: false, right: false, light: false };
const PLAYER_COUNT = GAMEPLAY.players.hunters + 1;
const groundedY = GAMEPLAY.arena.floorY + GAMEPLAY.playerRadius;

class Peer {
  readonly messages: Message[] = [];
  readonly listeners = new Set<(message: Message) => void>();

  constructor(readonly socket: WebSocket) {
    socket.on('message', (data) => {
      const message = JSON.parse(data.toString()) as Message;
      this.messages.push(message);
      for (const listener of this.listeners) listener(message);
    });
  }

  static async connect(url: string) {
    const peer = new Peer(new WebSocket(url));
    await once(peer.socket, 'open');
    return peer;
  }

  send(message: unknown) {
    this.socket.send(JSON.stringify(message));
  }

  waitFor(predicate: (message: Message) => boolean, after = 0, timeoutMs = 5_000): Promise<Message> {
    const existing = this.messages.slice(after).find(predicate);
    if (existing) return Promise.resolve(existing);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.listeners.delete(listener);
        reject(new Error(`Timed out waiting for a server message; last: ${JSON.stringify(this.messages.at(-1))}`));
      }, timeoutMs);
      const listener = (message: Message) => {
        if (!predicate(message)) return;
        clearTimeout(timer);
        this.listeners.delete(listener);
        resolve(message);
      };
      this.listeners.add(listener);
    });
  }

  latest(): Message | undefined {
    return this.messages.at(-1);
  }

  async close() {
    if (this.socket.readyState === WebSocket.CLOSED) return;
    const closed = once(this.socket, 'close');
    this.socket.close();
    const timer = setTimeout(() => this.socket.terminate(), 500);
    await closed;
    clearTimeout(timer);
  }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// `catchReveal`: this message is inside a catch cutscene or the reveal linger after one.
function assertHunterMessage(message: Message, catchReveal = false) {
  // `creature` may appear only while revealed. These tests never use the light or the sprint,
  // so the only reveal is a catch: the cutscene shows the Creature to everyone, then it lingers.
  if (!catchReveal) assert.equal('creature' in message, false, 'hidden Creature never appears on the wire');
  // A finished round adds its tallies, the same for everyone.
  assert.equal('stats' in message, message.roundState === 'ended');
  assert.deepEqual(Object.keys(message).filter((key) => !['creature', 'catch', 'exorcism', 'stats'].includes(key)).sort(), HUNTER_PAYLOAD_KEYS);
  assert.equal(message.type, 'snapshot');
  assert.equal(message.role, 'hunter');
  assert.equal(typeof message.roundId, 'number');
  assert.ok(['reveal', 'running', 'ended'].includes(message.roundState!));
  assert.ok(message.result === null || ['caught', 'defeated', 'expired'].includes(message.result!));
  assert.ok(['H1', 'H2', 'H3', 'H4'].includes(message.self!));
  assert.ok(['SAFE', 'UNEASY', 'DANGER', 'IMMEDIATE'].includes(message.proximity!));
  assert.equal(message.creatureHp, GAMEPLAY.creature.maxHp);
  assert.equal(message.hunters!.length, GAMEPLAY.players.hunters);
  for (const hunter of message.hunters!) {
    assert.deepEqual(Object.keys(hunter).sort(), HUNTER_VIEW_KEYS);
    assert.deepEqual(Object.keys(hunter.position).sort(), ['x', 'y', 'z']);
    assert.equal(hunter.position.y, groundedY);
    assert.equal(typeof hunter.facing, 'number');
    assert.equal(hunter.light, false);
  }
}

const own = (message: Message): HunterView => message.hunters!.find((hunter) => hunter.id === message.self)!;

async function startServer(t: test.TestContext, catalog: MapCatalog = testCatalog(), log = false) {
  const { server, close } = createGameServer(catalog, { log });
  const peers: Peer[] = [];
  t.after(async () => {
    await Promise.all(peers.map((peer) => peer.close()));
    await close();
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const url = `ws://127.0.0.1:${(server.address() as AddressInfo).port}/ws`;
  const connect = async () => {
    const peer = await Peer.connect(url);
    peers.push(peer);
    return peer;
  };
  return { connect };
}

// The host ends the running round (the debug menu's clock button) and takes everyone left to the lobby.
async function endRound(host: Peer) {
  const start = host.messages.length;
  host.send({ type: 'setClock', seconds: 0 });
  await host.waitFor((message) => message.roundState === 'ended', start);
  host.send({ type: 'lobby' });
  return host.waitFor((message) => message.type === 'room' && !message.inRound, start);
}

// Creates a room with the first peer and joins the rest; returns the full room.
async function fillRoom(connect: () => Promise<Peer>) {
  const host = await connect();
  host.send({ type: 'create' });
  const created = await host.waitFor((message) => message.type === 'room');
  const code = created.code!;
  const guests: Peer[] = [];
  for (let index = 1; index < PLAYER_COUNT; index++) {
    const guest = await connect();
    guest.send({ type: 'join', code });
    await guest.waitFor((message) => message.type === 'room' && message.players === index + 1);
    guests.push(guest);
  }
  await host.waitFor((message) => message.type === 'room' && message.players === PLAYER_COUNT);
  return { host, guests, code, players: [host, ...guests] };
}

test('two players are enough to start, one is not, and nobody joins once it has started', { timeout: 30_000 }, async (t) => {
  const { connect } = await startServer(t);
  const host = await connect();
  host.send({ type: 'create' });
  const { code } = await host.waitFor((message) => message.type === 'room');
  const alone = host.messages.length;
  host.send({ type: 'start' });
  await sleep(300);
  assert.equal(host.messages.length, alone, 'a host alone cannot start');

  const guest = await connect();
  guest.send({ type: 'join', code });
  await host.waitFor((message) => message.type === 'room' && message.players === 2);
  host.send({ type: 'start' });
  const reveals = await Promise.all([host, guest].map((peer) => peer.waitFor((message) => message.type === 'snapshot')));
  assert.deepEqual(reveals.map((message) => message.role).sort(), ['creature', 'hunter']);
  for (const reveal of reveals) assert.equal(reveal.hunters!.length, 1);

  // There are free seats, but a latecomer waits for the lobby, and the round goes on without them.
  const late = await connect();
  late.send({ type: 'join', code });
  assert.deepEqual(await late.waitFor((message) => message.type === 'error'), { type: 'error', reason: 'started' });
  await Promise.all([host, guest].map((peer) => peer.waitFor((message) => message.roundState === 'running')));

  // The guest leaves and the round goes on, so the latecomer still waits. Alone, the host cannot start
  // another once it has ended; back in the lobby, the latecomer can take the seat and play.
  guest.send({ type: 'leave' });
  await host.waitFor((message) => message.type === 'room' && message.inRound === true && message.players === 1);
  const refused = late.messages.length;
  late.send({ type: 'join', code });
  assert.deepEqual(await late.waitFor((message) => message.type === 'error', refused), { type: 'error', reason: 'started' });
  await endRound(host);
  late.send({ type: 'join', code });
  await host.waitFor((message) => message.type === 'room' && message.players === 2 && message.masks!.length === 2, host.messages.length - 1);
  host.send({ type: 'start' });
  await late.waitFor((message) => message.roundState === 'running', 0, 10_000);
});

test('real sockets run the room flow: codes, joins, private roles, hidden payloads, downing, and disconnects', { timeout: 60_000 }, async (t) => {
  const { connect } = await startServer(t);

  const host = await connect();
  host.send({ type: 'create' });
  const created = await host.waitFor((message) => message.type === 'room');
  assert.match(created.code!, ROOM_CODE_PATTERN);
  // The room message also carries the map catalogue and the room's choice. The test
  // catalogue holds only the test arena.
  const roomOf = (message: Message) => {
    assert.ok(Array.isArray(message.maps) && message.maps.some((map) => map.id === 'test-arena' && map.name === 'Test Arena'));
    // A fresh room plays on the defaults; the tuning flow has its own test below.
    assert.deepEqual(message.tuning, defaultTuning());
    // Only a test lobby has dummies, and nobody has added a bot.
    assert.equal(message.dummies, 0);
    assert.equal(message.bots, 0);
    const { maps: _maps, tuning: _tuning, dummies: _dummies, bots: _bots, ...rest } = message;
    return rest;
  };
  // Every guest arrives in the Classic and the colour of their seat: the host the Hare, yellow.
  assert.deepEqual(roomOf(created), { type: 'room', code: created.code, players: 1, host: true, seat: 0, inRound: false, mapId: 'test-arena', masks: ['hare_a'], colours: ['yellow'], names: [''] });
  // The full map arrived before the room message: the client builds its scene from it.
  const mapMessage = host.messages.find((message) => message.type === 'map');
  assert.ok(mapMessage && typeof mapMessage.map === 'object', 'the room map is sent on create');
  assert.ok(host.messages.indexOf(mapMessage) < host.messages.indexOf(created));
  const code = created.code!;

  // A code that cannot exist is rejected without side effects; the real code joins even
  // in lower case, and every member learns the new count.
  const second = await connect();
  second.send({ type: 'join', code: '0000' });
  assert.deepEqual(await second.waitFor((message) => message.type === 'error'), { type: 'error', reason: 'not-found' });
  second.send({ type: 'join', code: code.toLowerCase() });
  // `seat` is each member's own place in the join order.
  assert.deepEqual(roomOf(await second.waitFor((message) => message.type === 'room')), { type: 'room', code, players: 2, host: false, seat: 1, inRound: false, mapId: 'test-arena', masks: ['hare_a', 'fox_a'], colours: ['yellow', 'orange'], names: ['', ''] });
  assert.deepEqual(roomOf(await host.waitFor((message) => message.type === 'room' && message.players === 2)), { type: 'room', code, players: 2, host: true, seat: 0, inRound: false, mapId: 'test-arena', masks: ['hare_a', 'fox_a'], colours: ['yellow', 'orange'], names: ['', ''] });

  const guests = [second];
  for (let count = 3; count <= PLAYER_COUNT; count++) {
    const guest = await connect();
    guest.send({ type: 'join', code });
    await guest.waitFor((message) => message.type === 'room' && message.players === count);
    guests.push(guest);
  }
  await host.waitFor((message) => message.type === 'room' && message.players === PLAYER_COUNT);
  const players = [host, ...guests];

  const sixth = await connect();
  sixth.send({ type: 'join', code });
  assert.deepEqual(await sixth.waitFor((message) => message.type === 'error'), { type: 'error', reason: 'full' });
  await sixth.close();

  // Only the host can start.
  const before = players.map((peer) => peer.messages.length);
  second.send({ type: 'start' });
  await sleep(300);
  assert.deepEqual(players.map((peer) => peer.messages.length), before);

  host.send({ type: 'start' });
  const reveals = await Promise.all(players.map((peer) => peer.waitFor((message) => message.type === 'snapshot')));
  assert.equal(reveals.filter((message) => message.role === 'creature').length, 1);
  assert.deepEqual(reveals.filter((message) => message.role === 'hunter').map((message) => message.self).sort(), ['H1', 'H2', 'H3', 'H4']);
  for (const message of reveals) assert.equal(message.roundState, 'reveal');
  const creature = players[reveals.findIndex((message) => message.role === 'creature')];
  const hunters = players.filter((peer) => peer !== creature);
  const roundId = reveals[0].roundId!;
  const initial = reveals.find((message) => message.role === 'creature')!;
  assert.ok(initial.creature && initial.hunters);
  assert.deepEqual(Object.keys(initial.creature).sort(), ['x', 'y', 'z']);
  assert.equal((initial.creature as Position).y, groundedY);
  assert.equal(initial.hp, GAMEPLAY.creature.maxHp);
  assert.equal(initial.hunters.length, GAMEPLAY.players.hunters);

  // Nobody moves during the reveal, then the round runs for everyone.
  const revealHunter = reveals.find((message) => message.role === 'hunter')!;
  await Promise.all(players.map((peer) => peer.waitFor((message) => message.roundState === 'running')));
  const runningHunter = hunters[0].latest()!;
  assert.equal(runningHunter.proximity, 'SAFE');
  assert.deepEqual(runningHunter.hunters!.map((hunter) => hunter.position), revealHunter.hunters!.map((hunter) => hunter.position));

  // Spoofed positions, foreign fields, and a non-host start are ignored outright.
  const spoofed = hunters.find((peer) => peer !== host)!;
  const stationaryPosition = { ...own(spoofed.latest()!).position };
  const spoofStart = spoofed.messages.length;
  spoofed.send({ type: 'position', x: 1, y: 1, z: 1 });
  spoofed.send({
    type: 'input', roundId,
    ...idle, right: true,
    role: 'creature', self: 'H1', x: 1, y: 1, z: 1, speed: 99_999,
  });
  spoofed.send({ type: 'start' });
  const afterSpoof = await spoofed.waitFor(() => spoofed.messages.length >= spoofStart + 3, spoofStart);
  assert.deepEqual(own(afterSpoof).position, stationaryPosition);

  // This test controls only the Creature using coordinates that role may receive,
  // steering around the interior walls toward the nearest active Hunter.
  const chase = (message: Message) => {
    if (message.role !== 'creature' || message.roundState !== 'running' || !message.hunters || !message.creature) return;
    const position = message.creature as Position;
    assert.equal(position.y, groundedY);
    const targets = message.hunters.filter((hunter) => !hunter.down);
    const nearest = targets.reduce((best, hunter) =>
      Math.hypot(hunter.position.x - position.x, hunter.position.z - position.z) <
      Math.hypot(best.position.x - position.x, best.position.z - position.z) ? hunter : best);
    creature.send({ type: 'input', roundId: message.roundId, ...keysToward(position, nearest.position), light: false });
  };
  creature.listeners.add(chase);
  chase(creature.latest()!);
  const tagged = await creature.waitFor((message) => !!message.hunters?.some((hunter) => hunter.down), 0, 25_000);
  creature.listeners.delete(chase);
  creature.send({ type: 'input', roundId, ...idle });
  assert.equal(tagged.roundState, 'running', 'one Hunter down does not end the round');
  assert.equal(tagged.result, null);
  assert.equal(tagged.hunters!.filter((hunter) => hunter.down).length, 1);
  assert.ok(tagged.attackCooldown! > 0);
  const downedId = tagged.hunters!.find((hunter) => hunter.down)!.id;
  const downed = hunters.find((peer) => peer.latest()!.self === downedId)!;
  const downedView = await downed.waitFor((message) => !!message.hunters && own(message).down);
  assert.equal(downedView.roundState, 'running');
  assert.equal(own(downedView).revive, 0);
  // Its own warning climbed as the Creature closed in; the others still know nothing.
  assert.ok(downed.messages.some((message) => message.proximity === 'IMMEDIATE' || message.proximity === 'DANGER'));
  // Its input is now refused: the body stays where it fell.
  const fell = { ...own(downedView).position };
  const downedStart = downed.messages.length;
  downed.send({ type: 'input', roundId, ...idle, up: true, light: true });
  const later = await downed.waitFor(() => downed.messages.length >= downedStart + 5, downedStart);
  assert.deepEqual(own(later).position, fell);
  assert.equal(own(later).light, false);
  // Every teammate and the Creature see the same downed slot.
  for (const peer of players) assert.equal(peer.latest()!.hunters!.find((hunter) => hunter.id === downedId)!.down, true);

  // Disconnect policy: a guest leaving mid-round stays in it as a character that stands still,
  // and the rest play on. Everyone is told the seats have closed up.
  const leaver = guests.find((peer) => peer !== downed && peer !== creature) ?? guests[0];
  const remaining = players.filter((peer) => peer !== leaver);
  const leaveStart = remaining.map((peer) => peer.messages.length);
  await leaver.close();
  const notices = await Promise.all(remaining.map((peer, index) => peer.waitFor((message) => message.type === 'room', leaveStart[index])));
  // Everyone keeps the mask and colour they had.
  const leftMasks = ['hare_a', 'fox_a', 'owl_a', 'stag_a', 'lamb_a'].filter((_, seat) => players[seat] !== leaver);
  const leftColours = ['yellow', 'orange', 'powder', 'teal', 'pink'].filter((_, seat) => players[seat] !== leaver);
  for (const [seat, peer] of remaining.entries()) {
    assert.deepEqual(roomOf(notices[seat]), { type: 'room', code, players: PLAYER_COUNT - 1, host: peer === host, seat, inRound: true, mapId: 'test-arena', masks: leftMasks, colours: leftColours, names: ['', '', '', ''] });
  }
  const goesOn = await host.waitFor((message) => message.type === 'snapshot', host.messages.length);
  assert.deepEqual([goesOn.roundId, goesOn.roundState, goesOn.hunters!.length], [roundId, 'running', PLAYER_COUNT - 1]);

  // Back in the lobby, snapshots stop.
  await endRound(host);
  await sleep(200);
  for (const peer of remaining) assert.equal(peer.latest()!.type, 'room', 'no snapshots without a round');

  // A replacement fills the room and the host starts a fresh round with new roles.
  const replacement = await connect();
  replacement.send({ type: 'join', code });
  await Promise.all([...remaining, replacement].map((peer, index) =>
    peer.waitFor((message) => message.type === 'room' && message.players === PLAYER_COUNT, leaveStart[index] ?? 0)));
  const restartStart = [...remaining, replacement].map((peer) => peer.messages.length);
  host.send({ type: 'start' });
  const restarted = await Promise.all([...remaining, replacement].map((peer, index) =>
    peer.waitFor((message) => message.type === 'snapshot', restartStart[index])));
  for (const message of restarted) {
    assert.equal(message.roundId, roundId + 1);
    assert.equal(message.roundState, 'reveal');
    assert.equal(message.result, null);
  }
  assert.equal(restarted.filter((message) => message.role === 'creature').length, 1);
  assert.equal(restarted.every((message) => message.hunters!.every((hunter) => !hunter.down)), true);

  // Every Hunter payload seen so far, in every round state, matched the allowlist. The Creature
  // appears only during the catch cutscene and for the reveal linger after it (a few spare
  // snapshots for timing).
  const lingerSnapshots = Math.ceil(GAMEPLAY.creature.visibilityLingerSeconds * GAMEPLAY.tickRate) + 3;
  for (const peer of [...hunters, replacement]) {
    let sinceCatch = Infinity;
    for (const message of peer.messages) {
      if (message.type !== 'snapshot' || message.role !== 'hunter') continue;
      sinceCatch = 'catch' in message ? 0 : sinceCatch + 1;
      assertHunterMessage(message, sinceCatch <= lingerSnapshots);
    }
  }

  // Host disconnect outside a round: the room closes and everyone else is told, then dropped.
  await host.waitFor((message) => message.roundState === 'running', restartStart[0]);
  await endRound(host);
  const others = [...remaining, replacement].filter((peer) => peer !== host);
  const hostLeaveStart = others.map((peer) => peer.messages.length);
  await host.close();
  await Promise.all(others.map((peer, index) => peer.waitFor((message) => message.type === 'error', hostLeaveStart[index])));
  for (const peer of others) {
    assert.deepEqual(peer.latest(), { type: 'error', reason: 'host-left' });
    if (peer.socket.readyState !== WebSocket.CLOSED) await once(peer.socket, 'close');
  }
  const late = await connect();
  late.send({ type: 'join', code });
  assert.deepEqual(await late.waitFor((message) => message.type === 'error'), { type: 'error', reason: 'not-found' });
});

test('server stops movement when input messages expire', { timeout: 20_000 }, async (t) => {
  const { connect } = await startServer(t);
  const { host, players } = await fillRoom(connect);
  host.send({ type: 'start' });
  const running = await Promise.all(players.map((peer) => peer.waitFor((message) => message.roundState === 'running', 0, 10_000)));
  const hunter = players[running.findIndex((message) => message.role === 'hunter')];
  const initial = hunter.latest()!;
  const start = hunter.messages.length;
  // Random spawns may face a wall: move along X toward the side with more open floor.
  const origin = own(initial).position;
  const clearance = (sign: number) => wallDistance(origin, { x: sign, y: 0, z: 0 }, Infinity, TEST_WORLD.wallBoxes);
  const goRight = clearance(1) >= clearance(-1);
  hunter.send({ type: 'input', roundId: initial.roundId, ...idle, left: !goRight, right: goRight });
  const expired = await hunter.waitFor(() => hunter.messages.length >= start + 20, start);
  const moved = own(expired).position;
  const distance = Math.hypot(moved.x - origin.x, moved.y - origin.y, moved.z - origin.z);
  assert.ok(distance > 0, 'one valid input moves the player');
  assert.ok(distance <= GAMEPLAY.speed.hunter * (GAMEPLAY.inputTimeoutMs / 1000 + 1 / GAMEPLAY.tickRate) + 1e-8);
  const stoppedStart = hunter.messages.length;
  const stopped = await hunter.waitFor(() => hunter.messages.length >= stoppedStart + 10, stoppedStart);
  assert.deepEqual(own(stopped).position, moved, 'expired input stays stopped');
  assert.equal(stopped.roundState, 'running');
  // Teammates and the Creature saw the same movement.
  for (const peer of players) {
    if (peer === hunter) continue;
    assert.deepEqual(peer.latest()!.hunters!.find((view) => view.id === initial.self)!.position, moved);
  }
});

test('the host picks the room map between rounds, and every client is sent the map it will play', { timeout: 30_000 }, async (t) => {
  // A private catalogue with two playable maps, so the test does not depend on what the
  // developer keeps in maps/. `spare` is a tiny all-Open map with its own spawn markers.
  const spare = createEmptyMap('Spare', 8, 6);
  spare.markers = [
    { type: MARKER.creatureSpawn, x: 7, y: 5 },
    { type: MARKER.hunterSpawn, x: 0, y: 0 }, { type: MARKER.hunterSpawn, x: 2, y: 0 },
    { type: MARKER.hunterSpawn, x: 0, y: 2 }, { type: MARKER.hunterSpawn, x: 2, y: 2 },
  ];
  const directory = mkdtempSync(join(tmpdir(), 'ccc-select-'));
  writeFileSync(join(directory, 'test-arena.json'), readFileSync(TEST_MAP_PATH));
  writeFileSync(join(directory, 'spare.json'), JSON.stringify(spare));
  const { connect } = await startServer(t, loadMapCatalog(directory, 'test-arena'));
  const { host, players, code } = await fillRoom(connect);
  const guest = players.find((peer) => peer !== host)!;

  // Everyone was sent the default map on join, before the room message.
  for (const peer of players) {
    const mapMessage = peer.messages.find((message) => message.type === 'map');
    assert.ok(mapMessage, 'the map arrives on join');
    assert.equal((mapMessage.map as { name: string }).name, 'Test Arena');
    assert.equal(peer.latest()!.mapId, 'test-arena');
    assert.deepEqual(peer.latest()!.maps, [{ id: 'spare', name: 'Spare' }, { id: 'test-arena', name: 'Test Arena' }]);
  }

  // A guest cannot choose; an unknown id is ignored; the host can. Every peer has seen
  // the full room first, so the counts below are stable.
  await Promise.all(players.map((peer) => peer.waitFor((message) => message.type === 'room' && message.players === PLAYER_COUNT)));
  const before = players.map((peer) => peer.messages.length);
  guest.send({ type: 'selectMap', id: 'spare' });
  host.send({ type: 'selectMap', id: 'missing' });
  await sleep(300);
  players.forEach((peer, index) => assert.equal(peer.messages.length, before[index], 'nothing was sent'));

  host.send({ type: 'selectMap', id: 'spare' });
  for (const peer of players) {
    const switched = await peer.waitFor((message) => message.type === 'room' && message.mapId === 'spare');
    assert.equal(switched.players, PLAYER_COUNT);
    const mapMessage = peer.messages.slice(before[players.indexOf(peer)]).find((message) => message.type === 'map');
    assert.ok(mapMessage && (mapMessage.map as { name: string }).name === 'Spare', 'the new map is sent to everyone');
  }

  // The round then plays on the chosen map: spawns come from its markers, and the arena
  // is its size, so every position sits inside the 8 x 6 tile floor.
  host.send({ type: 'start' });
  const reveals = await Promise.all(players.map((peer) => peer.waitFor((message) => message.type === 'snapshot')));
  const spareWorld = buildWorld(spare);
  const creature = reveals.find((message) => message.role === 'creature')!;
  assert.ok(spareWorld.creatureSpawns.some((spawn) => spawn.x === (creature.creature as Position).x && spawn.z === (creature.creature as Position).z));
  for (const view of creature.hunters!) {
    assert.ok(spareWorld.hunterSpawns.some((spawn) => spawn.x === view.position.x && spawn.z === view.position.z), `${view.id} on a Spare marker`);
    assert.ok(view.position.x < spareWorld.width && view.position.z < spareWorld.depth);
  }
  const roundId = creature.roundId!;

  // Mid-round the choice is refused, so a round is never cut short by a map change.
  const during = host.messages.length;
  host.send({ type: 'selectMap', id: 'test-arena' });
  await sleep(300);
  assert.ok(!host.messages.slice(during).some((message) => message.type === 'room' || message.type === 'map'));
  assert.equal(host.latest()!.type, 'snapshot');

  // Between rounds the host may switch back. A guest leaves, the round ends, then the room
  // switches, a replacement joins and is sent the arena, and the next start is a
  // new round id with spawns from the arena's markers.
  await Promise.all(players.map((peer) => peer.waitFor((message) => message.roundState === 'running')));
  await guest.close();
  await host.waitFor((message) => message.type === 'room' && message.inRound === true);
  await endRound(host);
  host.send({ type: 'selectMap', id: 'test-arena' });
  await host.waitFor((message) => message.type === 'room' && message.mapId === 'test-arena');
  const replacement = await connect();
  replacement.send({ type: 'join', code });
  const joined = await replacement.waitFor((message) => message.type === 'room');
  assert.equal(joined.mapId, 'test-arena');
  assert.equal((replacement.messages.find((message) => message.type === 'map')!.map as { name: string }).name, 'Test Arena');
  await host.waitFor((message) => message.type === 'room' && message.players === PLAYER_COUNT);
  host.send({ type: 'start' });
  const next = await host.waitFor((message) => message.type === 'snapshot' && message.roundId !== roundId);
  assert.equal(next.roundId, roundId + 1);
  const arena = buildWorld(TEST_MAP);
  for (const view of next.hunters!) {
    assert.ok(arena.hunterSpawns.some((spawn) => spawn.x === view.position.x && spawn.z === view.position.z), `${view.id} back on the arena`);
  }
});

test('the simulation advances at the configured tick rate in wall-clock time, whatever the timer granularity', { timeout: 30_000 }, async (t) => {
  // A timer set to one step per firing is not one step per step on every platform (a
  // 34 ms interval fires every ~47 ms on Windows). The clock the players see must
  // still lose one second per second, and each step must be its own snapshot.
  const { connect } = await startServer(t);
  const { host, players } = await fillRoom(connect);
  host.send({ type: 'start' });
  const running = await Promise.all(players.map((peer) => peer.waitFor((message) => message.roundState === 'running', 0, 10_000)));
  const hunter = players[running.findIndex((message) => message.role === 'hunter')];
  await sleep(200);
  const from = hunter.latest()!;
  const fromCount = hunter.messages.length;
  const startedAt = performance.now();
  await sleep(2_000);
  const to = hunter.latest()!;
  const elapsed = (performance.now() - startedAt) / 1000;
  const simulated = from.timeRemaining! - to.timeRemaining!;
  assert.ok(Math.abs(simulated - elapsed) < 0.15 * elapsed, `simulated ${simulated.toFixed(2)}s over ${elapsed.toFixed(2)}s of real time`);
  const snapshots = hunter.messages.length - fromCount;
  assert.ok(Math.abs(snapshots - elapsed * GAMEPLAY.tickRate) < 0.15 * elapsed * GAMEPLAY.tickRate, `${snapshots} snapshots in ${elapsed.toFixed(2)}s`);
});

test('the host tunes the room between rounds: broadcast to all, refused from guests, out of bounds, and mid-round', { timeout: 30_000 }, async (t) => {
  const { connect } = await startServer(t);
  const { host, guests, players } = await fillRoom(connect);
  const tuned = { ...defaultTuning(), creatureSpeed: 300, matchSeconds: 20, flashlightRange: 250 };

  // A guest's tuning is ignored: no room message follows it.
  guests[0].send({ type: 'tune', tuning: tuned });
  await sleep(300);
  for (const peer of players) assert.deepEqual(peer.latest()!.tuning, defaultTuning());

  // An out-of-bounds value, an extra key and a missing key are each refused whole.
  for (const bad of [
    { ...tuned, creatureSpeed: 10_000 },
    { ...tuned, hunterSpeed: -5 },
    { ...tuned, matchSeconds: Number.NaN },
    { ...tuned, extra: 1 },
    (({ burnSeconds: _b, ...rest }) => rest)(tuned),
    { ...tuned, creatureSpeed: '300' },
  ]) {
    host.send({ type: 'tune', tuning: bad });
  }
  await sleep(300);
  for (const peer of players) assert.deepEqual(peer.latest()!.tuning, defaultTuning());

  // The host's valid table reaches every player in a room message.
  host.send({ type: 'tune', tuning: tuned });
  const echoed = await Promise.all(players.map((peer) => peer.waitFor((message) => message.type === 'room' && message.tuning?.creatureSpeed === 300)));
  for (const message of echoed) assert.deepEqual(message.tuning, tuned);

  // The next round plays on it: the clock starts at the tuned length.
  host.send({ type: 'start' });
  const running = await Promise.all(players.map((peer) => peer.waitFor((message) => message.roundState === 'running', 0, 10_000)));
  for (const message of running) assert.ok(Math.abs(message.timeRemaining! - 20) < 0.5, `clock ${message.timeRemaining}`);

  // Mid-round the host cannot change anything: the round keeps running untouched.
  const before = players.map((peer) => peer.messages.length);
  host.send({ type: 'tune', tuning: { ...tuned, creatureSpeed: 50 } });
  await sleep(300);
  for (const [index, peer] of players.entries()) {
    assert.ok(peer.messages.slice(before[index]).every((message) => message.type === 'snapshot' && message.roundState === 'running'),
      'no room message and no abandoned round while running');
  }

  // Once the round is over, resetting is a tune too: everyone is back on the defaults
  // and in the lobby, exactly as after a map switch.
  const hunter = players[running.findIndex((message) => message.role === 'hunter')];
  await hunter.waitFor((message) => message.roundState === 'ended', 0, 25_000);
  host.send({ type: 'tune', tuning: defaultTuning() });
  const reset = await Promise.all(players.map((peer) => peer.waitFor((message) => message.type === 'room' && message.tuning?.creatureSpeed === GAMEPLAY.speed.creature)));
  for (const message of reset) assert.deepEqual(message.tuning, defaultTuning());
});

test('the host takes the room back to the lobby once a round has ended, and only then', { timeout: 30_000 }, async (t) => {
  const { connect } = await startServer(t);
  const { host, guests, players } = await fillRoom(connect);
  host.send({ type: 'tune', tuning: { ...defaultTuning(), matchSeconds: 10 } });
  await Promise.all(players.map((peer) => peer.waitFor((message) => message.type === 'room' && message.tuning?.matchSeconds === 10)));
  host.send({ type: 'start' });
  await Promise.all(players.map((peer) => peer.waitFor((message) => message.roundState === 'running', 0, 10_000)));

  // Mid-round it does nothing: the round keeps running.
  const before = players.map((peer) => peer.messages.length);
  host.send({ type: 'lobby' });
  await sleep(300);
  for (const [index, peer] of players.entries()) {
    assert.ok(peer.messages.slice(before[index]).every((message) => message.type === 'snapshot' && message.roundState === 'running'));
  }

  // Once the clock runs out every player gets the result with its tallies.
  const ended = await Promise.all(players.map((peer) => peer.waitFor((message) => message.roundState === 'ended', 0, 15_000)));
  for (const message of ended) {
    assert.equal(message.result, 'expired');
    const { culprit, ...tallies } = message.stats!;
    assert.deepEqual(tallies, { caught: 0, revived: 0, batteries: 0, lit: 0, flashlight: { H1: 0, H2: 0, H3: 0, H4: 0 } });
    // The Creature is the guest the Hunters' names leave out.
    assert.deepEqual([...message.hunters!.map((hunter) => hunter.name), culprit.name].sort(), ['Guest 1', 'Guest 2', 'Guest 3', 'Guest 4', 'Guest 5']);
  }

  // A guest cannot end it; the host can.
  const afterGuest = host.messages.length;
  guests[0].send({ type: 'lobby' });
  await sleep(300);
  assert.ok(host.messages.slice(afterGuest).every((message) => message.type === 'snapshot'));
  const backStart = players.map((peer) => peer.messages.length);
  host.send({ type: 'lobby' });
  const back = await Promise.all(players.map((peer, index) => peer.waitFor((message) => message.type === 'room', backStart[index])));
  for (const [seat, message] of back.entries()) {
    assert.equal(message.inRound, false);
    assert.equal(message.seat, seat);
    assert.equal(message.players, PLAYER_COUNT);
  }
  await sleep(200);
  for (const peer of players) assert.equal(peer.latest()!.type, 'room', 'no snapshots in the lobby');
});

// Starts a full room's round, then closes the connection of the player `leaves` picks while they are
// walking and holding their action. Returns the rest, and the room message each was sent.
async function leaveWhileMoving(connect: () => Promise<Peer>, leaves: (players: { peer: Peer; role: string }[], host: Peer) => Peer) {
  const { host, code, players } = await fillRoom(connect);
  host.send({ type: 'start' });
  const running = await Promise.all(players.map((peer) => peer.waitFor((message) => message.roundState === 'running', 0, 10_000)));
  const leaver = leaves(players.map((peer, index) => ({ peer, role: running[index].role! })), host);
  const creature = players[running.findIndex((message) => message.role === 'creature')];
  const watcher = players.find((peer) => peer !== leaver && peer !== creature)!;
  // The action is the light, or the sprint, which gives the Creature away to the watcher.
  const start = watcher.messages.length;
  leaver.send({ type: 'input', roundId: running[0].roundId, ...idle, up: true, light: true });
  await sleep(150);
  await leaver.close();
  const rest = players.filter((peer) => peer !== leaver);
  const rooms = await Promise.all(rest.map((peer) => peer.waitFor((message) => message.type === 'room' && message.inRound === true)));
  return { rest, rooms, creature, watcher, start, self: running[players.indexOf(leaver)].self, roundId: running[0].roundId };
}

test('a Hunter who disconnects mid-round stands still with the light off, and the round goes on', { timeout: 30_000 }, async (t) => {
  const { connect } = await startServer(t);
  const { creature, rest, self, roundId } = await leaveWhileMoving(connect, (players, host) =>
    players.find(({ peer, role }) => role === 'hunter' && peer !== host)!.peer);
  const body = (message: Message) => message.hunters!.find((hunter) => hunter.id === self)!;
  const left = await creature.waitFor((message) => message.type === 'snapshot', creature.messages.length);
  await sleep(500);
  const later = creature.latest()!;
  assert.deepEqual(body(later).position, body(left).position);
  assert.deepEqual([body(later).light, body(later).down], [false, false]);
  for (const peer of rest) assert.deepEqual([peer.latest()!.type, peer.latest()!.roundId, peer.latest()!.roundState], ['snapshot', roundId, 'running']);
});

test('a Creature who disconnects mid-round stops sprinting where it is, and the round goes on', { timeout: 30_000 }, async (t) => {
  const { connect } = await startServer(t);
  const { rest, watcher, start, roundId } = await leaveWhileMoving(connect, (players) => players.find(({ role }) => role === 'creature')!.peer);
  assert.ok(watcher.messages.slice(start).some((message) => 'creature' in message), 'it was seen sprinting');
  // Letting go of the sprint hides it again after the linger.
  await sleep((GAMEPLAY.creature.visibilityLingerSeconds + 0.5) * 1000);
  for (const peer of rest) {
    const { type, roundId: round, roundState } = peer.latest()!;
    assert.deepEqual([type, round, roundState, 'creature' in peer.latest()!], ['snapshot', roundId, 'running', false]);
  }
});

test('a host who disconnects mid-round hands the room to the next guest, who can end and restart it', { timeout: 30_000 }, async (t) => {
  const { connect } = await startServer(t);
  const { rest, rooms, roundId } = await leaveWhileMoving(connect, (_, host) => host);
  assert.deepEqual(rooms.map((message) => message.host), [true, false, false, false]);
  const [next] = rest;
  const lobby = await endRound(next);
  assert.deepEqual([lobby.host, lobby.players], [true, PLAYER_COUNT - 1]);
  const start = next.messages.length;
  next.send({ type: 'start' });
  assert.equal((await next.waitFor((message) => message.type === 'snapshot', start)).roundId, roundId! + 1);
});

test('leave takes a player out of the room on the same connection; the host leaving closes it', { timeout: 30_000 }, async (t) => {
  const { connect } = await startServer(t);
  const { host, guests, code, players } = await fillRoom(connect);
  const [leaver, ...stayers] = guests;

  // A guest leaves: the seats close up behind it, it hears nothing more, and it can join again.
  await Promise.all(players.map((peer) => peer.waitFor((message) => message.type === 'room' && message.players === PLAYER_COUNT)));
  const leaveStart = [host, ...stayers].map((peer) => peer.messages.length);
  const leaverStart = leaver.messages.length;
  leaver.send({ type: 'leave' });
  const after = await Promise.all([host, ...stayers].map((peer, index) => peer.waitFor((message) => message.type === 'room' && message.players === PLAYER_COUNT - 1, leaveStart[index])));
  for (const [seat, message] of after.entries()) {
    assert.deepEqual([message.players, message.host, message.seat, message.inRound], [PLAYER_COUNT - 1, seat === 0, seat, false]);
  }
  await sleep(200);
  assert.equal(leaver.messages.length, leaverStart, 'nothing is sent back to the one who left');
  assert.equal(leaver.socket.readyState, WebSocket.OPEN);
  leaver.send({ type: 'join', code });
  const rejoined = await leaver.waitFor((message) => message.type === 'room', leaverStart);
  assert.equal(rejoined.seat, PLAYER_COUNT - 1);
  assert.equal(rejoined.players, PLAYER_COUNT);

  // The host leaves: everyone else is told the room closed, and the host can create a new one.
  const others = players.filter((peer) => peer !== host);
  const closeStart = others.map((peer) => peer.messages.length);
  host.send({ type: 'leave' });
  await Promise.all(others.map((peer, index) => peer.waitFor((message) => message.type === 'error', closeStart[index])));
  for (const peer of others) assert.deepEqual(peer.latest(), { type: 'error', reason: 'host-left' });
  assert.equal(host.socket.readyState, WebSocket.OPEN);
  const createStart = host.messages.length;
  host.send({ type: 'create' });
  const created = await host.waitFor((message) => message.type === 'room', createStart);
  assert.notEqual(created.code, code);
  assert.equal(created.players, 1);
});

test('guests choose masks in the lobby: the device\'s last choice if free, else the seat\'s; never one another guest wears', { timeout: 30_000 }, async (t) => {
  const { connect } = await startServer(t);
  const host = await connect();
  host.send({ type: 'create', mask: 'stag_c' });
  const created = await host.waitFor((message) => message.type === 'room');
  assert.deepEqual(created.masks, ['stag_c']);
  const code = created.code!;

  // A guest asking for a mask the host wears gets their seat's Classic; one asking for nothing
  // or for something that is no mask gets it too.
  const second = await connect();
  second.send({ type: 'join', code, mask: 'stag_c' });
  assert.deepEqual((await second.waitFor((message) => message.type === 'room')).masks, ['stag_c', 'fox_a']);
  const third = await connect();
  third.send({ type: 'join', code, mask: 'dragon_a' });
  assert.deepEqual((await third.waitFor((message) => message.type === 'room')).masks, ['stag_c', 'fox_a', 'owl_a']);

  // Changing: everyone hears it, and the same animal in another style is fine.
  second.send({ type: 'look', mask: 'stag_b', colour: 'orange' });
  await Promise.all([host, second, third].map((peer) => peer.waitFor((message) => message.type === 'room' && message.masks?.join() === 'stag_c,stag_b,owl_a')));

  // A mask another guest wears, or no mask at all, changes nothing.
  await sleep(100);
  const refusedStart = [host, second, third].map((peer) => peer.messages.length);
  third.send({ type: 'look', mask: 'stag_b', colour: 'powder' });
  third.send({ type: 'look', mask: 'nope', colour: 'powder' });
  third.send({ type: 'look', mask: 'owl_b' });
  third.send({ type: 'look', mask: 'owl_b', colour: 'powder', extra: 1 });
  await sleep(300);
  for (const [index, peer] of [host, second, third].entries()) assert.equal(peer.messages.length, refusedStart[index]);

  // A guest who leaves frees their mask; a seat's Classic taken by another goes to the first free Classic.
  const fourth = await connect();
  host.send({ type: 'look', mask: 'stag_a', colour: 'yellow' });
  await host.waitFor((message) => message.type === 'room' && message.masks?.[0] === 'stag_a');
  fourth.send({ type: 'join', code });
  assert.deepEqual((await fourth.waitFor((message) => message.type === 'room')).masks, ['stag_a', 'stag_b', 'owl_a', 'hare_a']);
});

test('guests choose colours in the lobby with their masks: never one another guest has', { timeout: 30_000 }, async (t) => {
  const { connect } = await startServer(t);
  const host = await connect();
  host.send({ type: 'create', colour: 'purple' });
  const created = await host.waitFor((message) => message.type === 'room');
  assert.deepEqual(created.colours, ['purple']);
  const code = created.code!;

  // A colour the host has, or no colour at all, gets the seat's.
  const second = await connect();
  second.send({ type: 'join', code, colour: 'purple' });
  assert.deepEqual((await second.waitFor((message) => message.type === 'room')).colours, ['purple', 'orange']);
  const third = await connect();
  third.send({ type: 'join', code, colour: 'beige' });
  assert.deepEqual((await third.waitFor((message) => message.type === 'room')).colours, ['purple', 'orange', 'powder']);

  // The colour alone may change, and everyone hears it.
  second.send({ type: 'look', mask: 'fox_a', colour: 'green' });
  await Promise.all([host, second, third].map((peer) => peer.waitFor((message) => message.type === 'room' && message.colours?.join() === 'purple,green,powder')));

  // A taken colour refuses the whole look, its free mask too; so does anything that is no colour.
  await sleep(100);
  const refusedStart = [host, second, third].map((peer) => peer.messages.length);
  third.send({ type: 'look', mask: 'lamb_c', colour: 'green' });
  third.send({ type: 'look', mask: 'lamb_c', colour: 'beige' });
  await sleep(300);
  for (const [index, peer] of [host, second, third].entries()) assert.equal(peer.messages.length, refusedStart[index]);

  // The colour given up is free again.
  third.send({ type: 'look', mask: 'lamb_c', colour: 'orange' });
  const changed = await host.waitFor((message) => message.type === 'room' && message.colours?.[2] === 'orange');
  assert.deepEqual(changed.masks, ['hare_a', 'fox_a', 'lamb_c']);
});

test('the masks and colours chosen in the lobby are worn through the round, and cannot change during it', { timeout: 30_000 }, async (t) => {
  const { connect } = await startServer(t);
  const { host, guests, players } = await fillRoom(connect);
  guests[0].send({ type: 'look', mask: 'lamb_c', colour: 'purple' });
  await host.waitFor((message) => message.type === 'room' && message.masks?.[1] === 'lamb_c');
  host.send({ type: 'start' });
  const running = await Promise.all(players.map((peer) => peer.waitFor((message) => message.roundState === 'running', 0, 10_000)));
  const worn = running[0].hunters!.map((hunter) => hunter.mask);
  assert.equal(worn.length, 4);
  assert.equal(new Set(worn).size, 4, 'no two Hunters share a mask');
  for (const mask of worn) assert.ok(['hare_a', 'lamb_c', 'owl_a', 'stag_a', 'lamb_a'].includes(mask));
  for (const message of running) assert.deepEqual(message.hunters!.map((hunter) => hunter.mask), worn, 'everyone sees the same masks');
  const colourOf: Record<string, string> = { hare_a: 'yellow', lamb_c: 'purple', owl_a: 'powder', stag_a: 'teal', lamb_a: 'pink' };
  for (const message of running) assert.deepEqual(message.hunters!.map((hunter) => hunter.colour), worn.map((mask) => colourOf[mask]), 'each in its guest\'s colour');

  const before = host.messages.length;
  host.send({ type: 'look', mask: 'fox_b', colour: 'red' });
  await sleep(300);
  assert.ok(host.messages.slice(before).every((message) => message.type === 'snapshot'), 'no change of look mid-round');
});

test('guests name themselves in the lobby, the server cleans every name, and the round keeps them', { timeout: 30_000 }, async (t) => {
  const { connect } = await startServer(t);
  const host = await connect();
  host.send({ type: 'create', name: '  Sam<3  ' });
  const created = await host.waitFor((message) => message.type === 'room');
  assert.deepEqual(created.names, ['Sam3']);
  const code = created.code!;

  // No name, or something that is none, is blank. Two guests may have the same.
  const guests: Peer[] = [];
  for (const name of [undefined, 42, 'Sam3', 'Lee']) {
    const guest = await connect();
    guest.send({ type: 'join', code, ...(name === undefined ? {} : { name }) });
    await guest.waitFor((message) => message.type === 'room');
    guests.push(guest);
  }
  assert.deepEqual(guests[3].latest()!.names, ['Sam3', '', '', 'Sam3', 'Lee']);

  // Everyone hears a new name, cleaned; an empty one goes back to none.
  guests[0].send({ type: 'name', name: 'Jos\u00e9 \u0000 the Great' });
  await Promise.all([host, ...guests].map((peer) => peer.waitFor((message) => message.type === 'room' && message.names?.[1] === 'Jose the Gre')));
  guests[3].send({ type: 'name', name: '  ' });
  await host.waitFor((message) => message.type === 'room' && message.names?.[4] === '');

  // Anything else is ignored.
  const refused = host.messages.length;
  host.send({ type: 'name' });
  host.send({ type: 'name', name: 7 });
  host.send({ type: 'name', name: 'Max', extra: 1 });
  await sleep(200);
  assert.equal(host.messages.length, refused);

  // Every Hunter goes by their name, or their seat's. Who the Creature is comes only with the result.
  const players = [host, ...guests];
  host.send({ type: 'start' });
  const running = await Promise.all(players.map((peer) => peer.waitFor((message) => message.roundState === 'running', 0, 10_000)));
  const wanted = ['Sam3', 'Jose the Gre', 'Guest 3', 'Sam3', 'Guest 5'];
  const creatureSeat = running.findIndex((message) => message.role === 'creature');
  for (const message of running) {
    assert.deepEqual(message.hunters!.map((hunter) => hunter.name), wanted.filter((_, seat) => seat !== creatureSeat));
    assert.equal('stats' in message, false);
  }

  const before = host.messages.length;
  host.send({ type: 'name', name: 'Max' });
  await sleep(300);
  assert.ok(host.messages.slice(before).every((message) => message.type === 'snapshot'), 'no change of name mid-round');

  host.send({ type: 'setClock', seconds: 0 });
  const ended = await Promise.all(players.map((peer) => peer.waitFor((message) => message.roundState === 'ended')));
  for (const message of ended) assert.equal(message.stats!.culprit.name, wanted[creatureSeat]);
});

test('the server\'s console never says a name', { timeout: 30_000 }, async (t) => {
  const lines: string[] = [];
  t.mock.method(console, 'log', (...parts: unknown[]) => lines.push(parts.join(' ')));
  const { connect } = await startServer(t, undefined, true);
  const host = await connect();
  host.send({ type: 'debugCreate', name: 'Zebedee' });
  await host.waitFor((message) => message.type === 'room');
  host.send({ type: 'name', name: 'Zebedee 2' });
  await host.waitFor((message) => message.type === 'room' && message.names?.[0] === 'Zebedee 2');
  host.send({ type: 'debugStart', role: 'hunter' });
  await host.waitFor((message) => message.roundState === 'running', 0, 10_000);
  host.send({ type: 'setClock', seconds: 0 });
  await host.waitFor((message) => message.roundState === 'ended');
  await sleep(50);
  assert.ok(lines.some((line) => line.startsWith('[round]')), 'the round was logged');
  assert.ok(lines.every((line) => !line.includes('Zebedee')));
});

test('the host alone adds and takes out bots, in the lobby only, and no more than there are seats', { timeout: 30_000 }, async (t) => {
  const { connect } = await startServer(t);
  const host = await connect();
  host.send({ type: 'create' });
  const { code } = await host.waitFor((message) => message.type === 'room');
  const guest = await connect();
  guest.send({ type: 'join', code });
  await host.waitFor((message) => message.type === 'room' && message.players === 2);

  const before = host.messages.length;
  guest.send({ type: 'bots', count: 1 });
  for (const count of [4, -1, 1.5, '2', null]) host.send({ type: 'bots', count });
  await sleep(200);
  assert.equal(host.messages.length, before, 'none of those changes anything');

  host.send({ type: 'bots', count: 3 });
  const full = await guest.waitFor((message) => message.type === 'room' && message.bots === 3);
  assert.equal(full.players, 2);
  // They look like nobody else, and have no name to send: a client calls them Bot 1, 2, 3.
  assert.equal(new Set(full.masks).size, 5);
  assert.equal(new Set(full.colours).size, 5);
  assert.equal(full.names!.length, 2);
  host.send({ type: 'bots', count: 1 });
  await guest.waitFor((message) => message.type === 'room' && message.bots === 1);

  host.send({ type: 'start' });
  await host.waitFor((message) => message.type === 'snapshot');
  const started = host.messages.length;
  host.send({ type: 'bots', count: 0 });
  await sleep(200);
  assert.ok(host.messages.slice(started).every((message) => message.type === 'snapshot'), 'not during a round');
});

test('a guest who joins a room filled up with bots takes a bot\'s seat', { timeout: 30_000 }, async (t) => {
  const { connect } = await startServer(t);
  const host = await connect();
  host.send({ type: 'create' });
  const { code } = await host.waitFor((message) => message.type === 'room');
  host.send({ type: 'bots', count: 4 });
  const filled = await host.waitFor((message) => message.type === 'room' && message.bots === 4);
  // Like a dummy, a bot gives up its mask and colour to a guest who asks for them.
  const guest = await connect();
  guest.send({ type: 'join', code, mask: filled.masks![2], colour: filled.colours![2] });
  const joined = await guest.waitFor((message) => message.type === 'room');
  assert.deepEqual([joined.players, joined.bots, joined.seat], [2, 3, 1]);
  assert.deepEqual([joined.masks![1], joined.colours![1]], [filled.masks![2], filled.colours![2]]);
  assert.equal(new Set(joined.masks).size, 5);
  assert.equal(new Set(joined.colours).size, 5);
});

test('one player and bots make a round: the player is the Creature, and the bots move by themselves', { timeout: 30_000 }, async (t) => {
  const { connect } = await startServer(t);
  const host = await connect();
  host.send({ type: 'create' });
  await host.waitFor((message) => message.type === 'room');
  host.send({ type: 'bots', count: 2 });
  const lobby = await host.waitFor((message) => message.type === 'room' && message.bots === 2);
  host.send({ type: 'start' });
  const running = await host.waitFor((message) => message.roundState === 'running', 0, 10_000);
  assert.equal(running.role, 'creature');
  assert.equal(running.hunters!.length, 2);
  // They go by their seats, and wear what the lobby showed.
  assert.deepEqual(running.hunters!.map((hunter) => [hunter.name, hunter.mask, hunter.colour]),
    [['Bot 1', lobby.masks![1], lobby.colours![1]], ['Bot 2', lobby.masks![2], lobby.colours![2]]]);
  await host.waitFor((message) => message.type === 'snapshot' && message.hunters!.every((hunter, index) =>
    Math.hypot(hunter.position.x - running.hunters![index].position.x, hunter.position.z - running.hunters![index].position.z) > 20));
});

// DEBUG-ROOM
test('a test lobby takes no bots: dummies sit in its seats', { timeout: 30_000 }, async (t) => {
  const { connect } = await startServer(t);
  const host = await connect();
  host.send({ type: 'debugCreate' });
  const created = await host.waitFor((message) => message.type === 'room');
  const before = host.messages.length;
  host.send({ type: 'bots', count: 1 });
  await sleep(200);
  assert.equal(created.bots, 0);
  assert.equal(host.messages.length, before);
});

// DEBUG-ROOM
test('a test lobby seats dummies in its empty seats, and a guest who joins takes one\'s place', { timeout: 30_000 }, async (t) => {
  const { connect } = await startServer(t);
  const host = await connect();
  host.send({ type: 'debugCreate', mask: 'stag_c' });
  const created = await host.waitFor((message) => message.type === 'room');
  assert.equal(created.players, 1);
  assert.equal(created.dummies, 4);
  assert.deepEqual(created.masks, ['stag_c', 'fox_a', 'owl_a', 'stag_a', 'lamb_a']);
  assert.deepEqual(created.colours, ['yellow', 'orange', 'powder', 'teal', 'pink']);

  // The guest asks for a dummy's mask and colour and gets them; the dummies move along.
  const guest = await connect();
  guest.send({ type: 'join', code: created.code, mask: 'owl_a', colour: 'teal' });
  const joined = await guest.waitFor((message) => message.type === 'room');
  assert.deepEqual([joined.players, joined.dummies, joined.seat], [2, 3, 1]);
  assert.deepEqual(joined.masks, ['stag_c', 'owl_a', 'hare_a', 'stag_a', 'lamb_a']);
  assert.deepEqual(joined.colours, ['yellow', 'teal', 'powder', 'orange', 'pink']);
});
