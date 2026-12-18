import type { Object3D, WebGLRenderer } from 'three';
import { flashlightStage } from '../shared/flashlight.js';
import { createMixer } from './audio.js';
import { bindMenuButtons, createMenuSounds } from './menu-sounds.js';
import { createSoundEvents } from './sound-events.js';
import { FEAR_TIMING } from './fear.js';
import { GAMEPLAY } from '../shared/gameplay-config.js';
import { validateMap } from '../shared/map/validate.js';
import { buildWorld } from '../shared/map/world.js';
import type { ClientMessage, InputState, RoomMessage, ServerMessage } from '../shared/protocol.js';
import { DEFAULT_TUNING, TUNABLES, defaultTuning, type Tunable, type Tuning } from '../shared/tuning.js';
import {
  CHARACTERS, NIGHT, createScene, loadBatteryModel, loadCreatureModel, loadHunterModel, loadMaskModel, type BatteryModel, type CreatureModel,
  type HunterModel,
} from './scene.js';
import { VFX, type VfxKey } from './vfx.js';
import { loadPropModels, type PropModels } from './props.js';
import { loadSurfaceTextures, type SurfaceTextures } from './surface-meshes.js';
import {
  GUEST_LIST, TITLE, clockText, createHud, createResult, createRoleReveal, renderGuests, setRoomCode, setTiles,
} from './ui.js';
import { createTransition } from './transition.js';
import { createVolumeControl } from './volume.js';
import { createMaskPicker } from './mask-picker.js';
import { createMaskPreview } from './mask-preview.js';
import { dress, saveColour, savedColour } from './colours.js';
import { OWN } from './own-character.js';
import { createAutoResolution } from './auto-resolution.js';
import { saveMask, savedMask } from './masks.js';
import { createNameField, saveName, savedName } from './names.js';
import { MASK_IDS, seatMask, type MaskId } from '../shared/masks.js';
import { warmUpMap } from './warm-up-map.js';
import { openDiscord } from './discord.js';
import { debugRoom } from './debug-room.js'; // DEBUG-ROOM
import { mountDebugMenu } from './debug-menu.js'; // DEBUG-MENU

const element = <T extends HTMLElement = HTMLElement>(selector: string): T => document.querySelector<T>(selector)!;
const audio = createMixer(createVolumeControl(element('#audio-controls')));
const sounds = createSoundEvents(audio.mix);
const menuSounds = createMenuSounds(audio);
const invitation = new URLSearchParams(location.search).get('room')?.trim().toUpperCase();
// Set only when the page is open inside Discord, where the server picks the room.
const discord = openDiscord();
bindMenuButtons(audio.mix);
const canvas = element<HTMLCanvasElement>('#arena');
const container = element('#arena-container');
const arenaView = element('#arena-view');
const lobby = element('#lobby');
const titleScreen = element('#title-screen');
const roomScreen = element('#room-screen');
const guestList = element('#guest-list');
const copyLinkButton = element<HTMLButtonElement>('#copy-link');
const leaveButton = element<HTMLButtonElement>('#leave-room');
const inviteLink = element<HTMLInputElement>('#invite-link');
const hudLayer = element('#hud-layer');
const ownArrow = element('#own-arrow');
const menu = element('#menu');
const createButton = element<HTMLButtonElement>('#create');
const joinForm = element<HTMLFormElement>('#join-form');
const codeInput = element<HTMLInputElement>('#code');
const joinButton = element<HTMLButtonElement>('#join');
const roomText = element('#room');
const timerText = element('#timer');
const playersText = element('#players');
const waitingText = element('#waiting');
const roleText = element('#role');
const batteryText = element('#battery');
const proximityText = element('#proximity');
const creatureHpText = element('#creature-hp');
const creatureStateText = element('#creature-state');
const teamText = element('#team');
const statusText = element('#status');
const startButton = element<HTMLButtonElement>('#start');
const playAgainButtons = document.querySelectorAll<HTMLButtonElement>('.play-again');
const debugPanel = element('#debug');
const startControls = element('#start-controls');
const menuRoom = element('#menu-room');
const mapSelect = element<HTMLSelectElement>('#map');
const vfxToggles = document.querySelectorAll<HTMLInputElement>('#vfx input');
const mapText = element('#map-name');
const tuningPanel = element<HTMLDetailsElement>('#tuning');
const tuningSummary = element('#tuning-summary');
const tuningNote = element('#tuning-note');
const tuningBody = element<HTMLTableSectionElement>('#tuning-table tbody');
const tuningReset = element<HTMLButtonElement>('#tuning-reset');

const PLAYER_COUNT = GAMEPLAY.players.hunters + 1;
const MIN_PLAYERS = GAMEPLAY.players.minimum;
// The designed sizes the screens and the HUD are laid out at (style.css), before scaling.
const STAGE = { width: 1440, height: 900 };
const HUD_WIDTH = 1440;
const DEBUG = new URLSearchParams(location.search).get('debug') === '1';
// ?debug=1&fear=x opens a page with the debug menu's fear preview on at x: a Hunter's fear effects
// without a Creature, x from 0 (SAFE) to 3 (as close as IMMEDIATE gets), e.g. 1.5 for halfway
// through DANGER (see fear.ts).
const fearParameter = new URLSearchParams(location.search).get('fear');
const FEAR_PREVIEW = DEBUG && fearParameter !== null && Number.isFinite(Number(fearParameter)) ? Number(fearParameter) : null;

// The full screens (title, room, Gazette) are a 1440 × 900 stage fitted to the window.
function fitStage(): void {
  const scale = Math.min(window.innerWidth / STAGE.width, window.innerHeight / STAGE.height);
  document.documentElement.style.setProperty('--stage-scale', String(scale));
}
window.addEventListener('resize', fitStage);
fitStage();
// Drawn now, not with the rest of the page: the opening reveal below can start before the models
// have loaded, and it waits on the fonts this asks for.
setTiles(element('#game-title'), TITLE);

// The screen wipe. The page opens covered and is revealed once the ransom faces have loaded (or
// after 1.5 s without them), so the title never shows in fallback fonts, and the game is ready: its
// models loaded and its shaders compiled (start), so nothing freezes in front of the player later. A
// slow connection never leaves anyone on a dark screen: after COVER_LIMIT_MS the title shows anyway,
// and the game catches up behind it. Each wipe ends by redrawing the page (`settle`, set once the page
// is running), in case it changed screens again.
const COVER_LIMIT_MS = 6000;
let settle = () => {};
const transition = createTransition(element<HTMLCanvasElement>('#transition'), () => settle());
const wait = (milliseconds: number) => new Promise((resolve) => window.setTimeout(resolve, milliseconds));
let gameReady = () => {};
const gameIsReady = new Promise<void>((resolve) => { gameReady = resolve; });
Promise.race([
  Promise.all([Promise.race([document.fonts.ready, wait(1500)]), gameIsReady]),
  wait(COVER_LIMIT_MS),
]).then(() => {
  transition.reveal();
  audio.reveal();
});

function start(
  hunterModel: HunterModel, creatureModel: CreatureModel, batteryModel: BatteryModel, surfaceTextures: SurfaceTextures,
  propModels: PropModels, firstMask: { id: MaskId; model: Object3D },
): void {
  // The client bundles no map. The scene exists only once the server has sent the room's
  // map, and is rebuilt (reusing the WebGL renderer) whenever the host switches map.
  let scene: ReturnType<typeof createScene> | null = null;
  let world: ReturnType<typeof buildWorld> | null = null;
  // A new scene's first frame compiles its shaders, which freezes the page, even if only briefly once
  // the browser has them cached. So it waits while a wipe's diamonds are moving (draw).
  let sceneIsNew = false;
  // The latest round, and when it opened, for the camera's opening close-up (own-character.ts).
  let opening: { round: number | null; at: number } = { round: null, at: 0 };

  // Compiles the game's shaders while the opening cover hides the freeze, by building a scene on a map
  // nobody sees (warm-up-map.ts) and drawing it once. It is never disposed: that would delete its
  // shaders, and the real map's first frame would compile them all again (over 400 ms in Firefox, whose
  // own cache hardly helps). The renderer keeps them for every scene after it. If the cover has already
  // lifted, or WebGL is missing, this does nothing: the real scene then compiles for itself, or reports
  // the problem.
  let renderer: WebGLRenderer | undefined;
  if (transition.opening()) {
    try {
      const warm = createScene(
        canvas, buildWorld(warmUpMap()), hunterModel, creatureModel, batteryModel, surfaceTextures, propModels,
      );
      warm.render(null, DEFAULT_TUNING);
      renderer = warm.renderer;
    } catch {
      // No WebGL 2: loadMap says so, once there is a map to show.
    }
  }
  // The mask picker's portrait has a canvas, and so shaders, of its own: compiled here too.
  const maskPreview = createMaskPreview(
    element('#picker-preview'), element<HTMLCanvasElement>('#picker-model'), hunterModel.scene, loadMaskModel,
  );
  if (transition.opening()) maskPreview.prepare(firstMask.id, firstMask.model);
  gameReady();

  function loadMap(value: unknown): void {
    const result = validateMap(value);
    if (!result.ok) {
      statusText.textContent = `The server sent an invalid map: ${result.errors.join(' | ')}`;
      return;
    }
    renderer = scene?.renderer ?? renderer;
    scene?.dispose(true);
    sounds.reset();
    try {
      world = buildWorld(result.map);
      scene = createScene(
        canvas, world, hunterModel, creatureModel, batteryModel, surfaceTextures, propModels, renderer,
      );
    } catch {
      scene = null;
      statusText.textContent = 'This prototype requires WebGL 2. Enable browser hardware acceleration or try another desktop browser, then reload.';
      return;
    }
    sceneIsNew = true;
    resizeArena();
  }

  type Snapshot = Extract<ServerMessage, { type: 'snapshot' }>;
  // The last room message (membership, host flag) and the last round snapshot, if a
  // round exists. A room message replaces the snapshot: it means there is no round.
  let room: RoomMessage | null = null;
  let joiningByLink = Boolean(invitation || discord);
  let snapshot: Snapshot | null = null;
  let menuNotice: string | null = null;
  let closedReason: string | null = null;
  // Set by Leave until the next create or join: room messages the server sent before it saw the
  // leave are still on their way and must not put this page back in the room.
  let left = false;
  const input: InputState = { up: false, down: false, left: false, right: false, light: false };
  // What the mouse holds over the game, apart from the keys so that letting go of one never lets go of the
  // other: the left button walks toward the cursor (x and y, in the window), the right one is Space.
  const mouse = { walk: false, act: false, x: 0, y: 0, moved: false };
  let inputSentAt = 0;
  // Movement keys also steer the Hunter's facing. Space (or the right mouse button
  // on the arena) is the held action button: the Hunter's flashlight, the Creature's sprint.
  type HeldKey = Exclude<keyof InputState, 'target'>;
  const keyBindings: Record<string, HeldKey> = {
    KeyW: 'up',
    KeyS: 'down',
    KeyA: 'left',
    KeyD: 'right',
    Space: 'light',
  };

  const socket = new WebSocket(`${location.protocol === 'https:' ? 'wss:' : 'ws:'}//${location.host}/ws`);

  function send(message: ClientMessage): void {
    if (message.type === 'create' || message.type === 'join' || message.type === 'debugCreate') left = false;
    if (socket.readyState !== WebSocket.OPEN) return;
    socket.send(JSON.stringify(message));
    // A new room is never refused, so the wipe answers the click and waits at full cover for the server.
    // A join may be (a wrong code, a full room), so its wipe waits for the server's answer.
    if (message.type === 'create' || message.type === 'debugCreate') transition.cover();
  }

  const debugMenu = mountDebugMenu(send, FEAR_PREVIEW); // DEBUG-MENU
  const hud = createHud();
  const roleReveal = createRoleReveal();
  const result = createResult();
  // A new mask or colour: remembered on this device for the next room, and asked of the server now.
  const maskPicker = createMaskPicker(maskPreview, (mask) => void loadMaskModel(mask).catch(() => {}), ({ mask, colour }) => {
    saveMask(mask);
    saveColour(colour);
    send({ type: 'look', mask, colour });
  }, sound => audio.mix.play(sound, .81));
  // A new name, likewise. It shows at once; the room message that answers says the same. One still being
  // typed when the round starts is dropped.
  const nameField = createNameField((name) => {
    if (!room || snapshot) return;
    audio.mix.play('paper/name', .74);
    saveName(name);
    send({ type: 'name', name });
    nameField.show(name, room.seat);
  });
  // The result overlay comes first; the Gazette only once a player asks for it.
  let gazetteOpen = false;
  // The screen on show and the snapshot it is drawn from. When the state calls for another screen
  // these hold still while the wipe covers the window, and change behind it.
  let shownScreen: string | null = null;
  let shownSnapshot: Snapshot | null = null;
  setTiles(element('#guests-title'), [GUEST_LIST]);

  // In the lobby the host's start sits under the guest list; during a round the page shows only
  // the game, so it moves into the debug menu's Room section, keeping its id and listeners.
  const startHome = { parent: startControls.parentElement!, next: startControls.nextSibling };
  function placeRoomControls(inRound: boolean): void {
    const home = inRound ? menuRoom : startHome.parent;
    if (startControls.parentElement === home) return;
    if (inRound) home.append(startControls);
    else startHome.parent.insertBefore(startControls, startHome.next);
  }

  function sendInput(): void {
    if (snapshot?.roundState !== 'running') return;
    const message: InputState = { ...input, light: input.light || mouse.act };
    if (mouse.walk && scene) {
      const { left, top, width, height } = canvas.getBoundingClientRect();
      message.target = scene.groundAt(((mouse.x - left) / width) * 2 - 1, 1 - ((mouse.y - top) / height) * 2);
    }
    mouse.moved = false;
    inputSentAt = performance.now();
    send({ type: 'input', roundId: snapshot.roundId, ...message });
  }

  function clearInput(): void {
    input.up = false;
    input.down = false;
    input.left = false;
    input.right = false;
    input.light = false;
  }

  function releaseInput(): void {
    clearInput();
    mouse.walk = mouse.act = false;
    sendInput();
  }

  function setHeld(key: HeldKey, pressed: boolean): void {
    if (snapshot?.roundState !== 'running' || socket.readyState !== WebSocket.OPEN) return;
    if (input[key] === pressed) return;
    input[key] = pressed;
    sendInput();
  }

  function joinRoom(code: string): void {
    const normalized = code.trim().toUpperCase();
    if (normalized) send({ type: 'join', code: normalized, mask: savedMask(), colour: savedColour(), name: savedName() });
  }

  // The between-round tuning table, one row per tunable from the shared table: the
  // host edits a number input, everyone else reads the same number as text. The room
  // message is the source of truth; an edit sends the whole table and the values shown
  // are whatever the server echoed back. Nothing here changes gameplay locally.
  type TuningRow = { tunable: Tunable; input: HTMLInputElement; text: HTMLElement; row: HTMLTableRowElement; defaultText: HTMLElement };
  const tuningRows: TuningRow[] = [];
  const formatValue = (tunable: Tunable, value: number): string =>
    tunable.step < 1 ? value.toFixed(2).replace(/\.?0+$/, '') : String(value);
  let lastGroup = '';
  for (const tunable of TUNABLES) {
    if (tunable.group !== lastGroup) {
      lastGroup = tunable.group;
      const heading = document.createElement('tr');
      const cell = document.createElement('th');
      cell.colSpan = 3;
      cell.textContent = tunable.group;
      heading.append(cell);
      tuningBody.append(heading);
    }
    const row = document.createElement('tr');
    const label = document.createElement('td');
    label.textContent = tunable.label;
    const value = document.createElement('td');
    const input = document.createElement('input');
    input.type = 'number';
    input.min = String(tunable.min);
    input.max = String(tunable.max);
    input.step = String(tunable.step);
    input.setAttribute('aria-label', tunable.label);
    const text = document.createElement('span');
    value.append(input, text);
    const defaultText = document.createElement('td');
    defaultText.className = 'default';
    row.append(label, value, defaultText);
    tuningBody.append(row);
    tuningRows.push({ tunable, input, text, row, defaultText });
  }

  // The host's edit: every input clamped to its bounds, sent as one table. A typo that
  // leaves the bounds is corrected in place rather than silently dropped by the server.
  function sendTuning(): void {
    const tuning = defaultTuning();
    for (const { tunable, input } of tuningRows) {
      const raw = input.value.trim() === '' ? NaN : Number(input.value);
      const value = Number.isFinite(raw) ? Math.min(tunable.max, Math.max(tunable.min, raw)) : tunable.default;
      input.value = formatValue(tunable, value);
      tuning[tunable.key] = value;
    }
    send({ type: 'tune', tuning });
  }

  function renderTuning(tuning: Tuning, editable: boolean): void {
    let changed = 0;
    for (const { tunable, input, text, row, defaultText } of tuningRows) {
      const value = tuning[tunable.key];
      const isChanged = value !== tunable.default;
      if (isChanged) changed += 1;
      row.toggleAttribute('data-changed', isChanged);
      input.hidden = !editable;
      text.hidden = editable;
      // Never overwrite the number the host is in the middle of typing.
      if (document.activeElement !== input) input.value = formatValue(tunable, value);
      text.textContent = formatValue(tunable, value);
      defaultText.textContent = isChanged ? `default ${formatValue(tunable, tunable.default)}` : '';
    }
    tuningSummary.textContent = changed === 0 ? '(defaults)' : `(${changed} changed)`;
    tuningNote.textContent = editable
      ? 'Values apply to the next round. Everyone in the room sees them; the server checks and bounds every change.'
      : 'Set by the host between rounds. Changed values are marked *.';
    tuningReset.hidden = !editable;
  }

  function resultText(result: Snapshot['result']): string {
    if (result === 'defeated') return 'Creature defeated. Hunters win.';
    if (result === 'expired') return 'Time expired. Creature wins.';
    return 'Every Hunter is down. Creature wins.';
  }

  // One compact line per player, built from that client's own snapshot.
  function debugText(snapshot: Snapshot): string {
    const lines = [
      `time     ${snapshot.timeRemaining.toFixed(1)} s`,
      // The spawn countdown is deliberately not on the wire: knowing when the next battery
      // is due would let Hunters camp a point, so only the server log has it.
      `battery  ${snapshot.pickups.length === 0 ? 'none on the map' : `at point ${snapshot.pickups[0]}`}`,
      `hunters  ${snapshot.hunters.filter((hunter) => !hunter.down).length} active,` +
      ` ${snapshot.hunters.filter((hunter) => hunter.down).length} down`,
    ];
    for (const hunter of snapshot.hunters) {
      lines.push(
        `  ${hunter.id}     battery ${hunter.battery.toFixed(1)} ${flashlightStage(hunter.battery, room?.tuning ?? DEFAULT_TUNING)}` +
        `${hunter.light ? ' LIT' : ''} ${hunter.down ? `DOWN ${Math.floor(hunter.revive * 100)}%` : 'ACTIVE'}`,
      );
    }
    if (snapshot.role === 'hunter') {
      lines.push(`creature hp ${snapshot.creatureHp.toFixed(1)}, ${snapshot.creature ? 'revealed' : 'hidden'}`);
      lines.push(`proximity ${snapshot.proximity}, dread ${snapshot.dread}/${GAMEPLAY.proximity.dreadSteps} (own only)`);
    } else {
      lines.push(`creature hp ${snapshot.hp.toFixed(1)} ${snapshot.staggered ? 'STAGGERED' : ''} ${snapshot.burning ? 'BURNING' : ''}`);
      lines.push(
        `cooldowns sprint ${snapshot.sprintCooldown.toFixed(1)}` +
        ` stagger ${snapshot.staggerCooldown.toFixed(1)} attack ${snapshot.attackCooldown.toFixed(1)}` +
        ` burn ${snapshot.burnRemaining.toFixed(1)}`,
      );
    }
    return lines.join('\n');
  }

  // Which screen the state calls for. A new round is a new screen, so Play again wipes too.
  function screenOf(): string {
    if (snapshot) return `${gazetteOpen ? 'gazette' : 'game'}:${snapshot.roundId}`;
    return room ? 'room' : 'title';
  }

  // The whole page is derived from the connection, the room, and the latest snapshot.
  function updateUi(): void {
    if (!snapshot) sounds.reset();
    // An invitation briefly draws the title while the server assigns a seat.
    // Wait for the answer so we never start the title song on the way into a lobby.
    if (!joiningByLink || closedReason) menuSounds(room, snapshot?.roundId ?? null);
    if (snapshot?.roundState !== 'ended') gazetteOpen = false;
    const screen = screenOf();
    shownScreen ??= screen;
    if (screen !== shownScreen) {
      transition.run(() => {
        shownScreen = screenOf();
        updateUi();
      });
      return;
    }
    shownSnapshot = snapshot;
    const connected = socket.readyState === WebSocket.OPEN;
    const inRound = snapshot !== null;
    // Guests and bots: both play, so both count.
    const seated = room ? room.players + room.bots : 0;
    // During a round (the reveal, the play and the result) the page is only the game, filling
    // the window; the host's start and the round's numbers are in the debug menu.
    document.body.classList.toggle('in-round', inRound);
    placeRoomControls(inRound);
    lobby.hidden = inRound;
    container.hidden = !inRound;
    // Outside a room: the title screen. In one: the invitation and the guest list.
    titleScreen.hidden = room !== null;
    roomScreen.hidden = room === null;
    menu.hidden = discord !== null || !connected || room !== null || closedReason !== null;
    createButton.disabled = joinButton.disabled = !connected;
    if (!room || inRound) nameField.cancel();
    if (room) {
      setRoomCode(roomText, room.code);
      inviteLink.value = `${location.origin}${location.pathname}?room=${room.code}`;
      // This guest's own name is left out: the name field shows it, below. A new one must not redraw the
      // list, as leaving the field by clicking Change look sends it, and would replace the button mid-click.
      const others = room.names.filter((_, seat) => seat !== room!.seat);
      const guests = `${room.players}:${room.bots}:${room.dummies}:${room.seat}:${room.masks.join()}:${room.colours.join()}:${others.join()}`;
      if (guestList.dataset.guests !== guests) {
        // Redrawing replaces the row with the focused button: put focus back on the new one.
        const focused = guestList.contains(document.activeElement) ? document.activeElement!.id : '';
        guestList.dataset.guests = guests;
        renderGuests(guestList, room, PLAYER_COUNT, nameField, () => room && maskPicker.show(room), (count) => send({ type: 'bots', count }));
        // A bot button goes once it has done its work: the next of its kind takes the focus, or any.
        if (focused) (guestList.querySelector<HTMLElement>(`#${focused}`)
          ?? guestList.querySelector<HTMLElement>(`[id^="${focused.replace(/\d+$/, '')}"]`)
          ?? guestList.querySelector<HTMLElement>('.bot-button'))?.focus();
      }
      nameField.show(room.names[room.seat], room.seat);
      // The masks the round will need, fetched while the guests gather.
      for (const mask of room.masks) void loadMaskModel(mask).catch(() => {});
    }
    maskPicker.update(room, inRound);
    playersText.hidden = waitingText.hidden = room === null || inRound;
    if (room && !inRound) {
      // The count and the empty rows say who is still to come; the guests who cannot start wait.
      playersText.textContent = `${seated} / ${PLAYER_COUNT}`;
      waitingText.textContent = seated >= MIN_PLAYERS && !room.host ? 'WAITING FOR THE HOST' : '';
      // DEBUG-ROOM
      if (debugRoom.active) waitingText.textContent = 'TEST LOBBY';
    }
    startButton.hidden = !room?.host;
    startButton.disabled = !connected || !room || (seated < MIN_PLAYERS && !debugRoom.active); // DEBUG-ROOM: the debugRoom check
    // Those who left during the round may have left too few for another.
    for (const button of playAgainButtons) button.disabled = startButton.disabled;
    debugRoom.update(createButton.disabled, startButton.hidden, room !== null); // DEBUG-ROOM
    startButton.textContent = !snapshot ? 'Begin the evening' : snapshot.roundState === 'ended' ? 'Play again' : 'Restart match';

    // Map choice: a picker for the host between rounds, a label for everyone else. The
    // list and the current choice come from the room message; the map itself arrives
    // separately and is what the scene is built from.
    const betweenRounds = !snapshot || snapshot.roundState === 'ended';
    mapSelect.hidden = !room?.host || !betweenRounds;
    mapText.hidden = room === null || (room.host && betweenRounds);
    if (room) {
      if (mapSelect.options.length !== room.maps.length || [...mapSelect.options].some((option, index) => option.value !== room!.maps[index].id)) {
        mapSelect.replaceChildren(...room.maps.map((map) => new Option(map.name, map.id)));
      }
      mapSelect.value = room.mapId;
      mapText.textContent = room.maps.find((map) => map.id === room!.mapId)?.name ?? room.mapId;
    }
    // The tuning table (in the debug menu) follows the map picker's rule: between rounds only
    // (the lobby and the result), editable by the host, readable by everyone.
    tuningPanel.hidden = room === null || !betweenRounds;
    if (room) renderTuning(room.tuning, room.host);

    roleText.hidden = creatureHpText.hidden = creatureStateText.hidden = teamText.hidden = !inRound;
    timerText.hidden = !inRound;
    proximityText.hidden = batteryText.hidden = snapshot?.role !== 'hunter';
    debugPanel.hidden = !inRound;
    debugMenu.update({ host: room?.host ?? false, running: snapshot?.roundState === 'running' }); // DEBUG-MENU
    roleReveal.update(snapshot);
    result.update(snapshot, room, gazetteOpen);

    // The status line carries only what the screens do not already say.
    if (closedReason) {
      statusText.textContent = closedReason;
    } else if (!snapshot) {
      statusText.textContent = !connected
        ? 'Connecting…'
        : room ? '' : menuNotice ?? '';
    }
    if (!snapshot) return;
    hud.update(snapshot, room?.tuning ?? DEFAULT_TUNING);

    // Compact team state, shared by both roles; the Hunter's own slot is marked.
    const self = snapshot.role === 'hunter' ? snapshot.self : null;
    teamText.textContent = snapshot.hunters
      .map((hunter) => `${hunter.id}${hunter.id === self ? '*' : ''} ${hunter.down ? `DOWN ${Math.floor(hunter.revive * 100)}%` : 'ACTIVE'}`)
      .join(' · ');

    // The authoritative clock, shown to both roles. The final stretch only changes colour.
    timerText.textContent = `Time: ${clockText(snapshot.timeRemaining)}`;
    timerText.dataset.state = snapshot.roundState === 'running' && snapshot.timeRemaining <= GAMEPLAY.round.finalWarningSeconds
      ? 'final' : 'normal';
    debugPanel.textContent = debugText(snapshot);

    if (snapshot.role === 'hunter') {
      roleText.textContent = `Role: Hunter ${snapshot.self} (white)`;
      // `self` rather than `snapshot.self`: the snapshot is reassigned on every message,
      // so it does not stay narrowed inside a callback.
      const battery = snapshot.hunters.find((hunter) => hunter.id === self)?.battery ?? 0;
      const stage = flashlightStage(battery, room?.tuning ?? DEFAULT_TUNING);
      batteryText.textContent = `Battery: ${Math.ceil(battery)} ${stage}`;
      batteryText.dataset.state = stage;
      proximityText.textContent = `Proximity: ${snapshot.proximity}`;
      creatureHpText.textContent = `Creature HP: ${Math.ceil(snapshot.creatureHp)}`;
      const seen = snapshot.creature;
      const state = !seen ? 'HIDDEN'
        : seen.staggered ? 'STAGGERED'
          : seen.burning ? 'BURNING'
            : seen.sprinting ? 'SPRINTING' : 'REVEALED';
      creatureStateText.dataset.state = state;
      creatureStateText.textContent = `Creature: ${state === 'HIDDEN' ? 'hidden' : state}`;
    } else {
      roleText.textContent = 'Role: Creature (hooded wraith)';
      creatureHpText.textContent = `HP: ${Math.ceil(snapshot.hp)}`;
      const state = snapshot.staggered ? 'STAGGERED'
        : snapshot.lit ? 'LIT'
          : snapshot.burning ? 'BURNING'
            : snapshot.sprinting ? 'SPRINTING'
              : snapshot.revealed ? 'REVEALED' : 'HIDDEN';
      creatureStateText.dataset.state = state;
      const cooldowns = [
        snapshot.burnRemaining > 0 ? ` · burning ${snapshot.burnRemaining.toFixed(1)} s` : '',
        snapshot.staggerCooldown > 0 ? ` · stagger cooldown ${snapshot.staggerCooldown.toFixed(1)} s` : '',
        snapshot.sprintCooldown > 0 ? ` · sprint cooldown ${snapshot.sprintCooldown.toFixed(1)} s` : '',
        snapshot.attackCooldown > 0 ? ` · attack cooldown ${snapshot.attackCooldown.toFixed(1)} s` : '',
      ].join('');
      creatureStateText.textContent = `State: ${state === 'HIDDEN' ? 'hidden' : state}${cooldowns}`;
    }

    const own = self === null ? undefined : snapshot.hunters.find((hunter) => hunter.id === self);
    switch (snapshot.roundState) {
      case 'reveal':
        statusText.textContent = 'Roles are assigned. The round starts in a moment.';
        break;
      case 'running':
        if (snapshot.catch || snapshot.exorcism) {
          statusText.textContent = '';
        } else if (own?.down) {
          // Nothing covers the game: a downed Hunter watches on, and its card in the HUD shows the revive.
          statusText.textContent = 'You are down. A teammate revives you by holding a flashlight on you.';
        } else if (snapshot.role === 'hunter') {
          // An empty flashlight is the one thing a Hunter has to be told in words: the
          // cone simply stops appearing, and only a pickup brings it back.
          statusText.textContent = (own?.battery ?? 0) > 0
            ? 'Find the Creature. Move with WASD or hold the left mouse button. Hold Space or the right mouse button for the flashlight: it drains battery, reveals and damages the Creature, and revives a downed teammate.'
            : 'Battery empty. Your flashlight does nothing until you walk over a green battery block.';
        } else {
          statusText.textContent = 'Touch Hunters to incapacitate them; down all four to win, or outlast the timer. Move with WASD or hold the left mouse button. Hold Space or the right mouse button to sprint: faster, but visible. Being lit staggers you, drains HP, and leaves you burning: you cannot incapacitate anyone while burning.';
        }
        break;
      case 'ended': {
        // The result view (ui.ts) is over the game; the status line keeps the same words.
        const next = room?.host ? 'Play again to start the next round.' : 'Waiting for the host to start the next round.';
        statusText.textContent = `${resultText(snapshot.result)} ${next}`;
        break;
      }
    }
  }

  socket.addEventListener('open', () => {
    if (discord) {
      send({ type: 'enter', instance: discord.instance, mask: savedMask(), colour: savedColour(), name: savedName() });
    // A code in the URL is just a typed code: prefill it and join.
    } else if (invitation) {
      codeInput.value = invitation;
      joinRoom(invitation);
    }
    updateUi();
  });

  socket.addEventListener('message', (event: MessageEvent<string>) => {
    const message = JSON.parse(event.data) as ServerMessage;
    if (message.type !== 'map') joiningByLink = false;
    if (message.type === 'error') {
      if (message.reason === 'host-left') {
        closedReason = 'The host left, so the room was closed. Reload this page to create or join a room.';
        room = null;
        snapshot = null;
        clearInput();
      } else {
        audio.mix.play('invite/error', .83);
        menuNotice = message.reason === 'full' ? 'That room is full.'
          : message.reason === 'started' ? 'That game has already started.' : 'No room has that code.';
      }
      transition.uncover();
      updateUi();
      return;
    }
    if (message.type === 'waiting') {
      menuNotice = message.reason === 'full' ? 'Waiting for a seat' : 'Waiting for the round to end';
      updateUi();
      return;
    }
    if (left) return;
    if (message.type === 'map') {
      // The first sign that a join was accepted. The wipe starts before the new scene's first frame
      // is drawn, so that waits for full cover (draw).
      if (!room) transition.cover();
      loadMap(message.map);
      updateUi();
      return;
    }
    if (message.type === 'room') {
      room = message;
      menuNotice = null;
      // Someone left a round that goes on: stay in it, keys held and all.
      if (!message.inRound) {
        snapshot = null;
        clearInput();
      }
      updateUi();
      return;
    }
    const roundChanged = snapshot?.roundId !== message.roundId;
    if (roundChanged) opening = { round: message.roundId, at: performance.now() };
    snapshot = message;
    if (world && audio.ready()) sounds.update(message, room?.tuning ?? DEFAULT_TUNING, world, CHARACTERS.WALK_RATE_SPEED);
    else sounds.reset();
    if (roundChanged || snapshot.roundState !== 'running') clearInput();
    updateUi();
  });

  socket.addEventListener('close', () => {
    clearInput();
    snapshot = null;
    closedReason ??= discord ? 'Disconnected. Reopen the game to reconnect.' : 'Disconnected. Reload this page to reconnect.';
    transition.uncover();
    updateUi();
  });

  socket.addEventListener('error', () => {
    clearInput();
    snapshot = null;
    closedReason ??= discord ? 'Connection failed. Reopen the game to try again.' : 'Connection failed. Check that the server is running, then reload.';
    transition.uncover();
    updateUi();
  });

  function handleKey(event: KeyboardEvent, pressed: boolean): void {
    if (event.target instanceof Element && event.target.closest('#audio-controls') && pressed) return;
    // Typing a room code, or working a debug menu control, must never be read as movement.
    if (event.target instanceof HTMLInputElement || event.target instanceof HTMLSelectElement
      || event.target instanceof HTMLTextAreaElement) return;
    // Nor working the mask picker, where Space presses its buttons.
    if (maskPicker.open) return;
    const key = keyBindings[event.code];
    if (!key) return;
    event.preventDefault();
    setHeld(key, pressed);
  }

  window.addEventListener('keydown', (event) => handleKey(event, true));
  window.addEventListener('keyup', (event) => handleKey(event, false));

  // Mouse events rather than pointer events, which report only the first of two buttons going down. A press
  // counts anywhere over the game but on a button, and lasts until it is let go, wherever that is.
  function holdMouse(event: MouseEvent, walk: boolean, act: boolean): void {
    Object.assign(mouse, { x: event.clientX, y: event.clientY, moved: true });
    if (walk === mouse.walk && act === mouse.act) return;
    Object.assign(mouse, { walk, act });
    sendInput();
  }
  container.addEventListener('mousedown', (event) => {
    if ((event.target as Element).closest('button')) return;
    event.preventDefault();
    // Which also keeps the focus where it was: a debug menu field would go on taking the keys.
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    holdMouse(event, mouse.walk || event.button === 0, mouse.act || event.button === 2);
  });
  // `buttons` is what is down now, so a release the page never heard of is caught by the next move.
  for (const type of ['mousemove', 'mouseup'] as const) {
    window.addEventListener(type, (event) => holdMouse(event, mouse.walk && (event.buttons & 1) !== 0, mouse.act && (event.buttons & 2) !== 0));
  }
  // The right button belongs to the game while it is on screen, even if let go beside it.
  window.addEventListener('contextmenu', (event) => {
    if (!container.hidden && !(event.target instanceof HTMLInputElement) && !(event.target instanceof HTMLTextAreaElement)) event.preventDefault();
  });
  // Nor does a press ever pick up an icon and drag it about. (Text cannot be selected: style.css.)
  window.addEventListener('dragstart', (event) => {
    if (!(event.target instanceof HTMLInputElement) && !(event.target instanceof HTMLTextAreaElement)) event.preventDefault();
  });
  window.addEventListener('blur', releaseInput);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) releaseInput();
  });

  createButton.addEventListener('click', () => send({ type: 'create', mask: savedMask(), colour: savedColour(), name: savedName() }));
  codeInput.addEventListener('input', () => audio.mix.play('invite/type', .84));
  joinForm.addEventListener('submit', (event) => {
    event.preventDefault();
    joinRoom(codeInput.value);
  });
  tuningBody.addEventListener('change', (event) => {
    if (event.target instanceof HTMLInputElement && room?.host) sendTuning();
  });
  tuningReset.addEventListener('click', () => {
    tuningReset.blur();
    if (room?.host) send({ type: 'tune', tuning: defaultTuning() });
  });
  // VFX toggles, remembered in this browser only. Each one is blurred after a click so
  // Space goes back to working the action button.
  try {
    const saved = JSON.parse(localStorage.getItem('vfx') ?? '{}') as Record<string, unknown>;
    for (const key of Object.keys(VFX) as VfxKey[]) {
      if (typeof saved[key] === 'boolean') VFX[key] = saved[key];
    }
  } catch {
    // No storage or a bad value: keep the defaults.
  }
  for (const toggle of vfxToggles) {
    const key = toggle.dataset.vfx as VfxKey;
    toggle.checked = VFX[key];
    toggle.addEventListener('change', () => {
      VFX[key] = toggle.checked;
      toggle.blur();
      try {
        localStorage.setItem('vfx', JSON.stringify(VFX));
      } catch {
        // Storage unavailable: the toggle still applies for this page.
      }
    });
  }
  mapSelect.addEventListener('change', () => {
    mapSelect.blur();
    send({ type: 'selectMap', id: mapSelect.value });
  });

  // The host's start: Begin the evening in the room, Play again on the result, and the debug
  // menu's restart. Each drops focus so a later Space press works the action button instead.
  function startRound(button: HTMLButtonElement): void {
    button.blur();
    if (startButton.disabled) return;
    releaseInput();
    send(debugRoom.active ? debugRoom.startMessage() : { type: 'start' }); // DEBUG-ROOM: was send({ type: 'start' })
  }
  startButton.addEventListener('click', () => startRound(startButton));
  for (const button of playAgainButtons) {
    button.addEventListener('click', () => startRound(button));
  }
  for (const button of document.querySelectorAll<HTMLButtonElement>('.to-lobby')) {
    button.addEventListener('click', () => {
      button.blur();
      if (room?.host) send({ type: 'lobby' });
    });
  }
  for (const [selector, open] of [['#read-gazette', true], ['#close-gazette', false]] as const) {
    element<HTMLButtonElement>(selector).addEventListener('click', (event) => {
      (event.currentTarget as HTMLButtonElement).blur();
      audio.mix.play('paper/page', .69);
      gazetteOpen = open;
      updateUi();
    });
  }
  // The clipboard needs a secure page (https, or this machine's own address); elsewhere the link
  // is shown to copy by hand.
  copyLinkButton.addEventListener('click', () => {
    copyLinkButton.blur();
    if (discord) {
      void discord.invite().then((allowed) => { copyLinkButton.hidden = !allowed; }, () => {});
      return;
    }
    const shown = () => {
      inviteLink.hidden = false;
      inviteLink.select();
    };
    if (!navigator.clipboard) return shown();
    navigator.clipboard.writeText(inviteLink.value).then(() => {
      audio.mix.play('invite/copy', .81);
      copyLinkButton.textContent = 'Copied';
      window.setTimeout(() => { copyLinkButton.textContent = 'Copy invitation link'; }, 1500);
    }, shown);
  });
  // Inside Discord, closing the game is how to leave, and a link to this page would open nothing.
  if (discord) {
    leaveButton.hidden = true;
    copyLinkButton.textContent = 'Send an invitation';
    copyLinkButton.hidden = !discord.canInvite;
  }
  // Leave: back to the title screen on the same connection. The room code comes off the URL so a
  // reload doesn't join again.
  leaveButton.addEventListener('click', () => {
    leaveButton.blur();
    if (!room) return;
    send({ type: 'leave' });
    left = true;
    room = null;
    snapshot = null;
    debugRoom.active = false; // DEBUG-ROOM
    inviteLink.hidden = true;
    clearInput();
    const url = new URL(location.href);
    url.searchParams.delete('room');
    history.replaceState(null, '', url);
    updateUi();
  });
  debugRoom.mount(send, updateUi); // DEBUG-ROOM

  // What is held is refreshed so the server can stop a stalled client's input.
  const inputTimer = window.setInterval(sendInput, 100);

  function resizeArena(): void {
    if (!scene) return;
    const width = Math.max(1, Math.min(container.clientWidth, container.clientHeight * scene.aspect));
    const height = width / scene.aspect;
    arenaView.style.width = `${width}px`;
    arenaView.style.height = `${height}px`;
    // The HUD is laid out 1440 wide, as tall as the arena's shape, and scaled onto it.
    hudLayer.style.setProperty('--hud-scale', String(width / HUD_WIDTH));
    hudLayer.style.setProperty('--hud-height', `${HUD_WIDTH / scene.aspect}px`);
    scene.resize(width, height);
  }

  // The arrow over this player's own character, in its guest's colour (the Creature's is paper).
  function placeArrow(): void {
    const { x, y, level } = scene?.arrow ?? { x: 0, y: 0, level: 0 };
    ownArrow.hidden = level === 0 || !scene || !shownSnapshot;
    if (ownArrow.hidden || !scene) return;
    const snapshot = shownSnapshot;
    const own = snapshot?.role === 'hunter' ? snapshot.hunters.find((hunter) => hunter.id === snapshot.self) : undefined;
    if (own) dress(ownArrow, own.colour);
    else ownArrow.style.removeProperty('--guest');
    ownArrow.style.setProperty('--arrow-size', `${OWN.ARROW_SIZE}px`);
    ownArrow.style.opacity = String(level);
    ownArrow.style.transform = `translate(${x * HUD_WIDTH}px, ${(y * HUD_WIDTH) / scene.aspect}px)`;
  }

  // Render the latest authoritative state; the client does not simulate movement or hits.
  let animationFrame = 0;
  let letterbox = '';
  // Fewer pixels for a machine that cannot keep up. Kept for the visit, whatever the map.
  const autoResolution = createAutoResolution();
  let drawnAt = performance.now();
  function draw(): void {
    const now = performance.now();
    autoResolution.frame((now - drawnAt) / 1000, snapshot?.roundState === 'running' && !container.hidden && !transition.animating());
    drawnAt = now;
    // A moving cursor is sent on at the server's own pace.
    if (mouse.walk && mouse.moved && performance.now() - inputSentAt >= 1000 / GAMEPLAY.tickRate) sendInput();
    const sparklePreview = debugMenu.takeSparklePreview(); // DEBUG-MENU
    if (sparklePreview) scene?.previewSparkle(sparklePreview); // DEBUG-MENU
    if (debugMenu.takeExorcismPreview()) scene?.previewExorcism(); // DEBUG-MENU
    if (debugMenu.takeOpeningPreview()) opening.at = performance.now(); // DEBUG-MENU
    // Behind the lobby nobody sees the arena, so only its first frame is drawn, to compile its shaders.
    if (sceneIsNew ? !transition.animating() : !container.hidden) {
      const frame = scene?.render(shownSnapshot, room?.tuning ?? DEFAULT_TUNING, debugMenu.fearPreview, debugMenu.firePreview, // DEBUG-MENU: was FEAR_PREVIEW
        shownSnapshot?.roundId === opening.round ? (performance.now() - opening.at) / 1000 : Infinity, autoResolution.scale);
      placeArrow();
      if (frame?.heartbeat && shownSnapshot === snapshot && snapshot?.roundState === 'running') {
        const strength = .19 + frame.heartStrength * .46;
        audio.mix.play(`heartbeat/${frame.heartbeat}`, strength * (frame.heartbeat === 'dub' ? FEAR_TIMING.DUB_STRENGTH : 1));
      }
      sceneIsNew = false;
    }
    if (scene) debugMenu.frame(scene.renderer); // DEBUG-MENU
    // The letterbox round the game matches the night beyond the map.
    const backdrop = scene?.backdrop ?? NIGHT.BACKGROUND_COLOR;
    if (letterbox !== backdrop) container.style.background = letterbox = backdrop;
    animationFrame = window.requestAnimationFrame(draw);
  }

  // The masks, one by one once the page is up, so the picker never waits for one and neither does a
  // round: fetched, then built and drawn unseen in the picker's portrait (firstMask and the rest). Only
  // while nothing on the page is moving, never during a round.
  async function prepareMasks(): Promise<void> {
    const quiet = async (): Promise<void> => {
      while (transition.opening() || transition.animating() || snapshot !== null || maskPreview.moving) await wait(200);
      if ('requestIdleCallback' in window) await new Promise((resolve) => window.requestIdleCallback(resolve, { timeout: 1000 }));
    };
    for (const mask of new Set([firstMask.id, ...MASK_IDS])) {
      await quiet();
      try {
        const model = await loadMaskModel(mask);
        await quiet();
        maskPreview.prepare(mask, model);
      } catch {
        // Fetched again when it is chosen or worn.
      }
    }
  }
  void prepareMasks();

  settle = updateUi;
  const resizeObserver = new ResizeObserver(resizeArena);
  resizeObserver.observe(container);
  resizeArena();
  draw();
  updateUi();

  window.addEventListener('pagehide', (event) => {
    if (event.persisted) return;
    window.clearInterval(inputTimer);
    window.cancelAnimationFrame(animationFrame);
    resizeObserver.disconnect();
    audio.dispose();
    scene?.dispose();
    socket.close();
  });
}

// Every model and surface texture is needed by every scene, so they are loaded before
// anything connects. So is one mask, the one this device last wore, so the opening warm-up compiles the
// shader they all share; the rest follow once the page is up (prepareMasks), or as a room needs them.
const firstMask = savedMask() ?? seatMask(0);
Promise.all([
  loadHunterModel(), loadCreatureModel(), loadBatteryModel(), loadSurfaceTextures(), loadPropModels(), loadMaskModel(firstMask),
]).then(
  ([hunterModel, creatureModel, batteryModel, surfaceTextures, propModels, maskModel]) =>
    start(hunterModel, creatureModel, batteryModel, surfaceTextures, propModels, { id: firstMask, model: maskModel }), () => {
  statusText.textContent = 'Could not load the game models. Reload the page to try again.';
  gameReady();
});
