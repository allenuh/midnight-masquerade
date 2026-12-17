// The mask picker: a modal over the room, opened from the guest's own row. Every mask is a tile
// (five animals across, the three styles down, the Classics first); the chosen one is on the Hunter in
// the portrait, turned by dragging (mask-preview.ts), over its name in cut-out letters. Under the tiles is
// a wax seal for every colour (seals.ts); the chosen one is the rim round the portrait. A mask another
// guest wears can be looked at but not worn, and a colour another guest has cannot be chosen. Select
// sends the mask and the colour together to the server (main.ts), which has the last word: the room
// message that follows is what the picker and the guest list show.
import type { ColourId, Look } from '../shared/colours.js';
import { MASK_IDS, maskAnimal, maskName, type MaskId } from '../shared/masks.js';
import { guestName } from '../shared/names.js';
import type { RoomMessage } from '../shared/protocol.js';
import { COLOURS, dress } from './colours.js';
import type { MaskPreview } from './mask-preview.js';
import { maskStillUrl } from './masks.js';
import { fitText } from './names.js';
import { createSeals } from './seals.js';
import { afterAnimations, ransom, setTiles } from './ui.js';

const element = <T extends HTMLElement = HTMLElement>(selector: string): T => document.querySelector<T>(selector)!;

// The name's letter size: the fewer its letters, the bigger they are, so every name fills about the
// same width of the 350 px column on one line (The Fox the largest, The Snow Owl the smallest).
const nameSize = (text: string): number => Math.min(40, 250 / text.replace(/ /g, '').length);

// The room for a guest's name in a tile's tag.
const TAG_WIDTH = 110;

// Each tile's colours: its ground, the drifting pattern's shape and its border, then the same three
// greyed for a mask another guest wears (still tinted, so the animal's column reads). An animal's
// three styles share a hue and value and grow more saturated down the card. The shape is the
// animal's own (style.css).
const TILE_COLOURS: Record<MaskId, readonly [string, string, string, string, string, string]> = {
  hare_a: ['#e8c650', '#cca931', '#8b6e09', '#d5ccab', '#bcb18c', '#80754f'],
  hare_b: ['#e8be2a', '#cca10c', '#8b6c00', '#d5caa1', '#bcaf82', '#807347'],
  hare_c: ['#e8b504', '#cc9e00', '#8b6c00', '#d5c797', '#bcad77', '#807240'],
  fox_a: ['#e47e48', '#c9612a', '#893204', '#d2b6a7', '#b99988', '#7e5d4c'],
  fox_b: ['#e46421', '#c94804', '#892f00', '#d2af9c', '#b9927d', '#7e5844'],
  fox_c: ['#e44f00', '#c94500', '#892f00', '#d2a891', '#b98b73', '#7e533c'],
  owl_a: ['#a9c6e0', '#88a8c5', '#4b6a86', '#bfc7ce', '#9fabb5', '#5e6e7c'],
  owl_b: ['#9bc0e0', '#7ba2c5', '#416586', '#bbc5ce', '#9ca9b5', '#5b6c7c'],
  owl_c: ['#8eb9e0', '#6d9cc5', '#376186', '#b7c3ce', '#98a8b5', '#596b7c'],
  stag_a: ['#2f8286', '#1d7276', '#064d50', '#637a7b', '#516b6c', '#2e494a'],
  stag_b: ['#198186', '#087176', '#004d50', '#5d7a7b', '#4b6b6c', '#29484a'],
  stag_c: ['#048086', '#007076', '#004d50', '#577a7b', '#456b6c', '#25484a'],
  lamb_a: ['#e780a9', '#cb5f8a', '#8b2c51', '#d5b8c3', '#bb98a6', '#805868'],
  lamb_b: ['#e7669a', '#cb477b', '#8b1946', '#d5b1bf', '#bb91a2', '#805365'],
  lamb_c: ['#e74d8a', '#cb2e6c', '#8b073b', '#d5aabb', '#bb8a9e', '#804e62'],
};
const TILE_COLOUR_NAMES = ['--tile', '--tile-shape', '--tile-edge', '--taken-tile', '--taken-shape', '--taken-edge'];

// `fetchMask` starts loading a mask's model, ahead of it being chosen.
export function createMaskPicker(
  preview: MaskPreview, fetchMask: (mask: MaskId) => void, onWear: (look: Look) => void,
  play: (sound: 'wardrobe/open' | 'wardrobe/mask' | 'wardrobe/colour' | 'wardrobe/wear' | 'button/back') => void,
) {
  const picker = element('#mask-picker');
  const card = element('.picker-card');
  const closeButton = element<HTMLButtonElement>('#picker-close');
  const stage = element('#picker-preview');
  const still = element<HTMLImageElement>('#picker-view');
  const name = element('#picker-name');
  const wearButton = element<HTMLButtonElement>('#picker-wear');
  const tileGrid = element('#picker-tiles');
  const sealRow = element('#picker-seals');

  // What the room says: this guest's mask and colour, and who has each of the others (by seat).
  let worn: MaskId = 'hare_a';
  let mine: ColourId = 'yellow';
  let takenBy = new Map<MaskId, number>();
  let colourTakenBy = new Map<ColourId, number>();
  let masks: readonly MaskId[] = [];
  let colours: readonly ColourId[] = [];
  let names: readonly string[] = [];
  // The mask and the colour looked at.
  let selected: MaskId = worn;
  let colour: ColourId = mine;
  // Focus goes back here on close.
  let opener: HTMLElement | null = null;

  const tiles = new Map(MASK_IDS.map((mask) => {
    const tile = document.createElement('button');
    tile.type = 'button';
    tile.className = 'picker-tile';
    tile.dataset.animal = maskAnimal(mask);
    TILE_COLOURS[mask].forEach((colour, index) => tile.style.setProperty(TILE_COLOUR_NAMES[index], colour));
    // The drifting pattern, clipped to the tile (the tag hangs over its edge).
    const pattern = document.createElement('span');
    pattern.className = 'picker-pattern';
    pattern.setAttribute('aria-hidden', 'true');
    const image = document.createElement('img');
    image.src = maskStillUrl(mask);
    image.alt = '';
    image.decoding = 'async';
    const tag = document.createElement('span');
    tag.className = 'picker-tag';
    tile.append(pattern, image, tag);
    tile.addEventListener('click', () => {
      if (selected !== mask) play('wardrobe/mask');
      selected = mask;
      draw();
    });
    tile.addEventListener('pointerenter', () => fetchMask(mask));
    tileGrid.append(tile);
    return [mask, { tile, tag }] as const;
  }));

  const seals = createSeals(sealRow, (chosen) => {
    if (colour !== chosen) play('wardrobe/colour');
    colour = chosen;
    draw();
  });

  const guest = (seat: number) => guestName(names[seat], seat);
  // Where in its animal's three this mask is, for screen readers (the styles have no names).
  const mark = (mask: MaskId) => `${maskName(mask)}, mask ${Math.floor(MASK_IDS.indexOf(mask) / 5) + 1} of 3`;

  function draw(): void {
    for (const [mask, { tile, tag }] of tiles) {
      const seat = takenBy.get(mask);
      tile.classList.toggle('chosen', mask === selected);
      tile.classList.toggle('yours', mask === worn);
      tile.classList.toggle('taken', seat !== undefined);
      tile.setAttribute('aria-pressed', String(mask === selected));
      fitText(tag, mask === worn ? 'YOURS' : seat !== undefined ? guest(seat).toUpperCase() : '', 15, TAG_WIDTH);
      tag.hidden = tag.textContent === '';
      if (seat !== undefined) dress(tag, colours[seat]);
      tile.setAttribute('aria-label', `${mark(mask)}${mask === worn ? ', yours' : ''}${seat !== undefined ? `, worn by ${guest(seat)}` : ''}`);
    }
    const seat = takenBy.get(selected);
    still.src = maskStillUrl(selected);
    stage.setAttribute('aria-label', mark(selected));
    const rim = COLOURS[colour];
    stage.style.setProperty('--rim', rim.base);
    preview.show(selected, rim.base);
    sealRow.style.setProperty('--ribbon', rim.base);
    sealRow.style.setProperty('--ribbon-edge', rim.shade);
    seals.draw((id) => {
      const holder = colourTakenBy.get(id);
      const yours = id === mine;
      return {
        mask: holder !== undefined ? masks[holder] : id === colour ? selected : yours ? worn : null,
        taken: holder !== undefined,
        chosen: id === colour,
        // Another guest's has only their animal's stamp: a name is wider than a seal.
        tag: yours ? 'YOURS' : '',
        label: `${id[0].toUpperCase()}${id.slice(1)}${yours ? ', yours' : holder !== undefined ? `, taken by ${guest(holder)}` : ''}`,
      };
    });
    if (name.getAttribute('aria-label') !== maskName(selected)) {
      setTiles(name, [ransom(maskName(selected), nameSize(maskName(selected)))]);
      name.setAttribute('aria-label', maskName(selected));
    }
    const canWear = (selected !== worn || colour !== mine) && seat === undefined;
    wearButton.disabled = !canWear;
    wearButton.textContent = canWear ? 'Select' : seat !== undefined ? `WORN BY ${guest(seat).toUpperCase()}` : 'SELECTED';
  }

  function readRoom(room: RoomMessage): void {
    worn = room.masks[room.seat] ?? worn;
    mine = room.colours[room.seat] ?? mine;
    ({ masks, colours, names } = room);
    // Only real guests hold theirs: a test lobby's dummy gives its mask or colour up to whoever picks it.
    const heldBy = <T>(all: readonly T[]) => new Map(all.slice(0, room.players).flatMap((one, seat) => (seat === room.seat ? [] : [[one, seat] as const])));
    takenBy = heldBy(room.masks);
    colourTakenBy = heldBy(room.colours);
    // Another guest got there first: back to this guest's own.
    if (colourTakenBy.has(colour)) colour = mine;
  }

  // Closing plays the card's exit (style.css) and hides it once that is over; opening again before
  // then simply takes the exit back.
  function close(): void {
    if (picker.hidden || picker.classList.contains('leaving')) return;
    picker.classList.add('leaving');
    afterAnimations(picker, () => {
      if (!picker.classList.contains('leaving')) return;
      preview.close();
      picker.classList.remove('leaving');
      picker.hidden = true;
    });
    if (opener?.isConnected) opener.focus();
    else document.querySelector<HTMLElement>('#change-look')?.focus();
    opener = null;
  }

  function cancel(): void {
    if (!picker.hidden && !picker.classList.contains('leaving')) play('button/back');
    close();
  }
  closeButton.addEventListener('click', cancel);
  wearButton.addEventListener('click', () => {
    if (wearButton.disabled) return;
    play('wardrobe/wear');
    onWear({ mask: selected, colour });
    // The picker stays open: the room message that answers turns the button to SELECTED and disables
    // it, so focus moves to the mask's tile first (Escape and Tab need it inside the card).
    tiles.get(selected)!.tile.focus();
  });
  // A click on the dimmed room around the card closes it, but not a drag of the portrait let go there.
  let pressedRoom = false;
  picker.addEventListener('pointerdown', (event) => {
    pressedRoom = event.target === picker;
  });
  picker.addEventListener('click', (event) => {
    if (event.target === picker && pressedRoom) cancel();
  });
  // Escape closes; Tab stays inside the card while it is open.
  picker.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      cancel();
    } else if (event.key === 'Tab') {
      const focusable = [...card.querySelectorAll<HTMLElement>('button:not(:disabled), [tabindex="0"]')];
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
      play('wardrobe/open');
      readRoom(room);
      selected = worn;
      colour = mine;
      opener = document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null;
      picker.classList.remove('leaving');
      picker.hidden = false;
      preview.open();
      draw();
      tiles.get(selected)!.tile.focus();
    },
    // Each room message while it is open: other guests may have changed looks, or the server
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
