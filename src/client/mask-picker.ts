// The mask picker: a modal over the room, opened from the guest's own row. Every mask is a tile
// (five animals across, the three styles down, the Classics first); the chosen one turns in the
// preview, left side round to right side, under its name in cut-out letters. A mask another guest
// wears can be looked at but not worn. Wearing sends the choice to the server (main.ts), which has
// the last word: the room message that follows is what the picker and the guest list show.
import { MASK_IDS, maskName, type MaskId } from '../shared/masks.js';
import type { RoomMessage } from '../shared/protocol.js';
import { MASK_VIEWS, TILE_VIEW, maskViewUrl } from './masks.js';
import { afterAnimations, ransom, setTiles } from './ui.js';

const element = <T extends HTMLElement = HTMLElement>(selector: string): T => document.querySelector<T>(selector)!;

// The name's letter size: the fewer its letters, the bigger they are, so every name fills about the
// same width of the 300 px column on one line (The Fox the largest, The Snow Owl the smallest).
const nameSize = (text: string): number => Math.min(36, 220 / text.replace(/ /g, '').length);

export function createMaskPicker(onWear: (mask: MaskId) => void) {
  const picker = element('#mask-picker');
  const card = element('.picker-card');
  const closeButton = element<HTMLButtonElement>('#picker-close');
  const view = element<HTMLImageElement>('#picker-view');
  const flag = element('#picker-flag');
  const dots = element('#picker-dots');
  const name = element('#picker-name');
  const wearButton = element<HTMLButtonElement>('#picker-wear');
  const tileGrid = element('#picker-tiles');

  // What the room says: the mask this guest wears, and who wears each of the others (by seat).
  let worn: MaskId = 'hare_a';
  let takenBy = new Map<MaskId, number>();
  // What the picker shows: the mask looked at and which of its views.
  let selected: MaskId = worn;
  let turn = TILE_VIEW;
  // Focus goes back here on close.
  let opener: HTMLElement | null = null;

  const dotMarks = MASK_VIEWS.map(() => dots.appendChild(document.createElement('span')));
  const tiles = new Map(MASK_IDS.map((mask) => {
    const tile = document.createElement('button');
    tile.type = 'button';
    tile.className = 'picker-tile';
    const image = document.createElement('img');
    image.src = maskViewUrl(mask, TILE_VIEW);
    image.alt = '';
    image.decoding = 'async';
    const tag = document.createElement('span');
    tag.className = 'picker-tag';
    tile.append(image, tag);
    tile.addEventListener('click', () => {
      selected = mask;
      draw();
    });
    tileGrid.append(tile);
    return [mask, { tile, tag }] as const;
  }));

  const guest = (seat: number) => `GUEST ${seat + 1}`;
  // Where in its animal's three this mask is, for screen readers (the styles have no names).
  const mark = (mask: MaskId) => `${maskName(mask)}, mask ${Math.floor(MASK_IDS.indexOf(mask) / 5) + 1} of 3`;

  function draw(): void {
    for (const [mask, { tile, tag }] of tiles) {
      const seat = takenBy.get(mask);
      tile.classList.toggle('chosen', mask === selected);
      tile.classList.toggle('yours', mask === worn);
      tile.classList.toggle('taken', seat !== undefined);
      tile.setAttribute('aria-pressed', String(mask === selected));
      tag.textContent = mask === worn ? 'YOURS' : seat !== undefined ? guest(seat) : '';
      tag.hidden = tag.textContent === '';
      tile.setAttribute('aria-label', `${mark(mask)}${mask === worn ? ', yours' : ''}${seat !== undefined ? `, worn by guest ${seat + 1}` : ''}`);
    }
    const seat = takenBy.get(selected);
    view.src = maskViewUrl(selected, turn);
    view.alt = `${mark(selected)}, view ${turn + 1} of ${MASK_VIEWS.length}`;
    flag.hidden = selected !== worn && seat === undefined;
    flag.textContent = selected === worn ? 'YOURS' : seat !== undefined ? `WORN BY ${guest(seat)}` : '';
    flag.classList.toggle('taken', seat !== undefined);
    dotMarks.forEach((dot, index) => dot.classList.toggle('on', index === turn));
    if (name.getAttribute('aria-label') !== maskName(selected)) {
      setTiles(name, [ransom(maskName(selected), nameSize(maskName(selected)))]);
      name.setAttribute('aria-label', maskName(selected));
    }
    const canWear = selected !== worn && seat === undefined;
    wearButton.disabled = !canWear;
    wearButton.textContent = canWear ? 'Select' : seat !== undefined ? `WORN BY ${guest(seat)}` : 'WEARING';
  }

  function readRoom(room: RoomMessage): void {
    worn = room.masks[room.seat] ?? worn;
    // Only real guests hold a mask: a test lobby's dummy gives its up to whoever wears it.
    takenBy = new Map(room.masks.slice(0, room.players).flatMap((mask, seat) => (seat === room.seat ? [] : [[mask, seat] as const])));
  }

  // Closing plays the card's exit (style.css) and hides it once that is over; opening again before
  // then simply takes the exit back.
  function close(): void {
    if (picker.hidden || picker.classList.contains('leaving')) return;
    picker.classList.add('leaving');
    afterAnimations(picker, () => {
      if (!picker.classList.contains('leaving')) return;
      picker.classList.remove('leaving');
      picker.hidden = true;
    });
    if (opener?.isConnected) opener.focus();
    else document.querySelector<HTMLElement>('#change-mask')?.focus();
    opener = null;
  }

  const step = (by: number) => () => {
    turn = (turn + by + MASK_VIEWS.length) % MASK_VIEWS.length;
    draw();
  };
  element('#picker-prev').addEventListener('click', step(-1));
  element('#picker-next').addEventListener('click', step(1));
  closeButton.addEventListener('click', close);
  wearButton.addEventListener('click', () => {
    if (wearButton.disabled) return;
    onWear(selected);
    close();
  });
  // A click on the dimmed room around the card closes it.
  picker.addEventListener('click', (event) => {
    if (event.target === picker) close();
  });
  // Escape closes; Tab stays inside the card while it is open.
  picker.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      close();
    } else if (event.key === 'Tab') {
      const focusable = [...card.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')];
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }
  });

  return {
    get open(): boolean {
      return !picker.hidden && !picker.classList.contains('leaving');
    },
    show(room: RoomMessage): void {
      readRoom(room);
      selected = worn;
      turn = TILE_VIEW;
      opener = document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null;
      draw();
      picker.classList.remove('leaving');
      picker.hidden = false;
      tiles.get(selected)!.tile.focus();
    },
    // Each room message while it is open: other guests may have changed masks, or the server
    // turned this guest's choice down.
    update(room: RoomMessage | null, inRound: boolean): void {
      if (!room || inRound) {
        close();
        return;
      }
      if (picker.hidden || picker.classList.contains('leaving')) return;
      readRoom(room);
      draw();
    },
    close,
  };
}
