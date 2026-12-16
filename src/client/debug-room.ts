// DEBUG-ROOM: a temporary, developer-only room (the test lobby) the host can start alone or with any
// number of players; dummies sit in the empty seats, in the lobby and as players that stand still in
// the round (src/server/debug-room.ts), and a guest who joins takes a dummy's seat. Offered only
// under `npm run dev` or with ?debug=1, and only from the debug menu's Room section. Its controls
// are made here and put next to the page's own, so index.html knows nothing of them. To remove: delete this file,
// src/server/debug-room.ts and tests/debug-room.test.ts, then every line marked DEBUG-ROOM.
import type { ClientMessage, DebugRole } from '../shared/protocol.js';
import { savedColour } from './colours.js';
import { savedMask } from './masks.js';
import { savedName } from './names.js';

const AVAILABLE = import.meta.env.DEV || new URLSearchParams(location.search).get('debug') === '1';

const TITLE = 'Developer only: a room whose empty seats are idle dummies, startable any time.';
// In the debug menu's Room section, while this page is in no room.
const menuButton = document.createElement('button');
menuButton.type = 'button';
menuButton.textContent = 'Create test lobby';
menuButton.title = TITLE;

const roleSelect = document.createElement('select');
roleSelect.setAttribute('aria-label', 'Debug role');
roleSelect.append(new Option('as Hunter', 'hunter'), new Option('as Creature', 'creature'), new Option('as random', 'random'));

export const debugRoom = {
  // True once this client has created a debug room (it is then the host). Joiners never need it.
  active: false,

  // `send` reaches the server; `refresh` redraws the page after a choice.
  mount(send: (message: ClientMessage) => void, refresh: () => void): void {
    if (!AVAILABLE) return;
    document.querySelector('#start')!.after(roleSelect);
    document.querySelector('#menu-room')!.prepend(menuButton);
    menuButton.addEventListener('click', () => {
      // Drop focus so Space goes back to working the action button.
      menuButton.blur();
      debugRoom.active = true;
      send({ type: 'debugCreate', mask: savedMask(), colour: savedColour(), name: savedName() });
      refresh();
    });
    // Drop focus so Space goes back to working the action button.
    roleSelect.addEventListener('change', () => roleSelect.blur());
  },

  // Called from the page's updateUi: Create test lobby is enabled when Host a game is and shows only
  // outside a room, and the role picker shows wherever the host's Start button does.
  update(createDisabled: boolean, startHidden: boolean, inRoom: boolean): void {
    menuButton.disabled = createDisabled;
    menuButton.hidden = inRoom;
    roleSelect.hidden = !debugRoom.active || startHidden;
  },

  startMessage(): ClientMessage {
    return { type: 'debugStart', role: roleSelect.value as DebugRole };
  },
};
