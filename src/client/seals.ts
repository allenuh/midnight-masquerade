// The picker's colours (mask-picker.ts): a wax seal each, along a ribbon. A free one is pressed with a
// plain masquerade mask, a guest's with their animal. style.css colours the wax from the properties
// set here.
import { COLOUR_IDS, type ColourId } from '../shared/colours.js';
import type { MaskId } from '../shared/masks.js';
import { COLOURS } from './colours.js';
import { maskStamp } from './masks.js';

// Four uneven puddles of wax in a 100-unit box, and how far each seal's is turned, so no two match.
const PUDDLES = [
  'M91.6 37.8Q96.1 47.5 93.0 60.8Q89.8 74.1 78.4 81.9Q66.9 89.6 57.4 93.8Q47.9 98.1 35.4 91.4Q22.8 84.8 13.9 71.6Q5.1 58.3 6.1 46.2Q7.1 34.1 14.8 25.2Q22.4 16.3 33.4 9.1Q44.5 2.0 57.2 4.4Q69.9 6.9 78.5 17.5Q87.0 28.0 91.6 37.8Z',
  'M92.4 36.5Q98.9 47.3 95.2 59.8Q91.6 72.4 81.7 80.5Q71.7 88.5 55.5 90.6Q39.3 92.7 29.2 88.1Q19.1 83.6 12.6 73.5Q6.1 63.3 4.6 51.4Q3.1 39.4 10.7 29.3Q18.4 19.2 28.9 13.1Q39.4 6.9 54.4 6.2Q69.3 5.5 77.6 15.6Q85.9 25.7 92.4 36.5Z',
  'M93.4 35.6Q97.1 46.2 93.6 61.9Q90.2 77.7 80.2 83.5Q70.3 89.4 55.7 92.7Q41.1 96.1 30.9 91.5Q20.6 86.8 12.6 75.6Q4.5 64.4 5.7 52.7Q6.9 40.9 15.2 27.3Q23.5 13.7 32.2 8.3Q40.9 3.0 55.0 6.9Q69.2 10.9 79.5 17.9Q89.8 25.0 93.4 35.6Z',
  'M94.1 37.3Q97.0 46.8 92.4 61.3Q87.8 75.8 80.1 84.0Q72.4 92.3 56.5 93.6Q40.6 95.0 30.8 89.2Q21.0 83.3 14.7 75.2Q8.3 67.0 8.6 52.1Q8.9 37.1 16.0 26.1Q23.2 15.0 32.4 11.5Q41.6 8.0 57.8 8.5Q74.0 9.1 82.6 18.5Q91.1 27.9 94.1 37.3Z',
];
const TURNS = [0, 70, 200, 130, 300, 30, 250, 160];
export const PLAIN_STAMP = '<path class="seal-plain" fill-rule="evenodd" transform="translate(18 20) scale(2)" d="M6.5 13.5Q10 10.5 16 12.6 22 10.5 25.5 13.5 25.8 19.4 20.6 19.9 17.6 20 16 17.4 14.4 20 11.4 19.9 6.2 19.4 6.5 13.5ZM9.5 15.4a2.3 1.5 0 1 0 4.6 0a2.3 1.5 0 1 0 -4.6 0ZM17.9 15.4a2.3 1.5 0 1 0 4.6 0a2.3 1.5 0 1 0 -4.6 0Z"/>';

// A seal pressed with `stamp`, also the sound control's (volume.ts).
export function sealArt(index: number, stamp = ''): string {
  const puddle = `<path d="${PUDDLES[index % PUDDLES.length]}" transform="rotate(${TURNS[index % TURNS.length]} 50 50)"/>`;
  return '<svg viewBox="0 0 100 100" aria-hidden="true">'
    + `<g class="seal-ring" transform="translate(-9 -9) scale(1.18)">${puddle}</g><g class="seal-gap" transform="translate(-5 -5) scale(1.1)">${puddle}</g>`
    + `<g class="seal-edge">${puddle}</g><g class="seal-wax" transform="translate(3.6 1.6) scale(0.93)">${puddle}</g>`
    + '<path class="seal-shine" d="M17 41A35.5 35.5 0 0 1 41 15.5"/>'
    + '<circle class="seal-edge" cx="50" cy="50" r="32.5"/><circle class="seal-light" cx="50" cy="52" r="31"/><circle class="seal-wax" cx="50" cy="51" r="30.5"/>'
    + `<g class="seal-stamp">${stamp}</g></svg>`;
}

// How a seal stands: the mask of the guest whose it is or would be, if any; whether another guest has
// it, whether it is the one looked at, and its tag.
export type Seal = { mask: MaskId | null; taken: boolean; chosen: boolean; tag: string; label: string };

export function createSeals(row: HTMLElement, onPick: (colour: ColourId) => void) {
  const seals = new Map(COLOUR_IDS.map((colour, index) => {
    const holder = document.createElement('div');
    holder.className = 'seal';
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.colour = colour;
    button.innerHTML = sealArt(index);
    button.addEventListener('click', () => onPick(colour));
    const tag = document.createElement('span');
    tag.className = 'picker-tag';
    holder.append(button, tag);
    row.append(holder);
    const stamped: { mask?: MaskId | null } = {};
    return [colour, { holder, button, tag, stamp: button.querySelector('.seal-stamp')!, stamped }] as const;
  }));

  return {
    button: (colour: ColourId): HTMLButtonElement => seals.get(colour)!.button,
    draw(look: (colour: ColourId) => Seal): void {
      for (const [colour, seal] of seals) {
        const { mask, taken, chosen, tag, label } = look(colour);
        const wax = taken ? COLOURS[colour].taken : COLOURS[colour];
        for (const shade of ['base', 'edge', 'shade', 'light', 'line'] as const) seal.holder.style.setProperty(`--wax-${shade}`, wax[shade]);
        seal.holder.classList.toggle('taken', taken);
        seal.holder.classList.toggle('chosen', chosen);
        seal.button.disabled = taken;
        seal.button.setAttribute('aria-pressed', String(chosen));
        seal.button.setAttribute('aria-label', label);
        seal.tag.textContent = tag;
        seal.tag.hidden = tag === '';
        if (seal.stamped.mask !== mask) {
          seal.stamped.mask = mask;
          seal.stamp.innerHTML = mask ? `<g transform="translate(21.2 21.6) scale(1.2)">${maskStamp(mask)}</g>` : PLAIN_STAMP;
        }
      }
    },
  };
}
