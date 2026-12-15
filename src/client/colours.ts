// The guests' colours (src/shared/colours.ts) in every shade the page draws them in, and this device's
// choice. `base` is the colour itself: the Hunter's rim, the wax of its seal and the ground of the
// mask's icon. Around it, darkest first: `edge`, `shade` and `light`; `line` is the drawing on it.
// `onInk` and `onCream` are the base made just light or dark enough to read as a name on those papers.
// `taken` greys the seal of a colour another guest has.
import { isColourId, type ColourId } from '../shared/colours.js';

type Wax = { base: string; edge: string; shade: string; light: string; line: string };
export const COLOURS: Record<ColourId, Wax & { onInk: string; onCream: string; taken: Wax }> = {
  yellow: {
    base: '#e8be2a', edge: '#8b6c00', shade: '#c39b0f', light: '#f0d472', line: '#574813', onInk: '#e8be2a', onCream: '#6f5b14',
    taken: { base: '#d1c7a4', edge: '#80785e', shade: '#b3a987', light: '#dcd5bb', line: '#544e3c' },
  },
  orange: {
    base: '#e46421', edge: '#892f00', shade: '#c04607', light: '#ed996c', line: '#572810', onInk: '#e56725', onCream: '#a04617',
    taken: { base: '#cdafa0', edge: '#7d675b', shade: '#b09283', light: '#dac3b8', line: '#52423a' },
  },
  red: {
    base: '#d1263f', edge: '#7d0012', shade: '#b00d25', light: '#e17080', line: '#f6d4d9', onInk: '#df6779', onCream: '#b82137',
    taken: { base: '#bc949a', edge: '#735559', shade: '#a1797f', light: '#cdafb3', line: '#4b3639' },
  },
  pink: {
    base: '#e7669a', edge: '#8b244d', shade: '#c24578', light: '#ef9abc', line: '#57293b', onInk: '#e7669a', onCream: '#984366',
    taken: { base: '#d0b2be', edge: '#7f6871', shade: '#b294a0', light: '#dcc5ce', line: '#534349' },
  },
  purple: {
    base: '#9460c8', edge: '#4e2478', shade: '#7543a8', light: '#b896db', line: '#eadff4', onInk: '#a77dd2', onCream: '#764da0',
    taken: { base: '#a89cb4', edge: '#655c6e', shade: '#8e829a', light: '#beb5c7', line: '#413b48' },
  },
  powder: {
    base: '#9bc0e0', edge: '#496a86', shade: '#769cbc', light: '#bdd5eb', line: '#3d4b57', onInk: '#9bc0e0', onCream: '#4d6070',
    taken: { base: '#b9c2ca', edge: '#6f767b', shade: '#9da5ac', light: '#cad1d7', line: '#484d51' },
  },
  teal: {
    base: '#198186', edge: '#004d50', shade: '#096c71', light: '#67acaf', line: '#d1e6e7', onInk: '#479a9e', onCream: '#146a6e',
    taken: { base: '#5f7779', edge: '#37494a', shade: '#4e6667', light: '#87999a', line: '#233030' },
  },
  green: {
    base: '#5aa845', edge: '#276516', shade: '#428d2e', light: '#92c684', line: '#305726', onInk: '#5aa845', onCream: '#3a6c2c',
    taken: { base: '#859780', edge: '#4f5c4b', shade: '#6f816a', light: '#a4b1a0', line: '#333c30' },
  },
};

// Sets the colour on an element, for style.css to draw whatever is inside it with: `--guest`,
// `--guest-on-ink` and `--guest-on-cream`.
export function dress(target: HTMLElement, colour: ColourId): void {
  target.style.setProperty('--guest', COLOURS[colour].base);
  target.style.setProperty('--guest-on-ink', COLOURS[colour].onInk);
  target.style.setProperty('--guest-on-cream', COLOURS[colour].onCream);
}

// The colour this device last chose, asked for again on every create and join, like its mask (masks.ts).
const STORAGE_KEY = 'colour';

export function savedColour(): ColourId | undefined {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    return isColourId(saved) ? saved : undefined;
  } catch {
    return undefined;
  }
}

export function saveColour(colour: ColourId): void {
  try {
    localStorage.setItem(STORAGE_KEY, colour);
  } catch {
    // Private browsing or storage turned off: the choice lasts as long as the room.
  }
}
