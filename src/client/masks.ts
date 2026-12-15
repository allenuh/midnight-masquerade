// The masks' files (src/client/assets/masks/) and this device's choice. The icons and the picker's
// stills are made by art/mask_ui_assets.py, the models by art/build_masks.py; see src/shared/masks.ts
// for the masks themselves.
import type { ColourId } from '../shared/colours.js';
import { isMaskId, type MaskId } from '../shared/masks.js';
import { COLOURS } from './colours.js';

const ICONS = import.meta.glob<string>('./assets/masks/*.svg', { query: '?raw', import: 'default', eager: true });
const STILLS = import.meta.glob<string>('./assets/masks/*.webp', { query: '?url', import: 'default', eager: true });
const MODELS = import.meta.glob<string>('./assets/masks/mask_*.glb', { query: '?url', import: 'default', eager: true });

const asset = (files: Record<string, string>, name: string): string => {
  const found = files[`./assets/masks/${name}`];
  if (!found) throw new Error(`missing mask asset ${name}`);
  return found;
};

// A mask's icon in a guest's colour: the drawing with its named colours filled in, as a picture's
// address. Each is made once.
const icons = new Map<string, string>();
const lighter = (colour: string, amount: number): string => `#${[1, 3, 5].map((at) => {
  const channel = parseInt(colour.slice(at, at + 2), 16);
  return Math.round(channel + (255 - channel) * amount).toString(16).padStart(2, '0');
}).join('')}`;
export function maskIconUrl(mask: MaskId, colour: ColourId): string {
  const key = `${mask}:${colour}`;
  let icon = icons.get(key);
  if (!icon) {
    const { base, line } = COLOURS[colour];
    // On yellow the gilt is paler, so it still shows.
    const paints: Record<string, string> = {
      ground: base, line, dot: lighter(base, 0.21), corner: lighter(base, 0.12), gilt: colour === 'yellow' ? '#fff0c2' : '#e5b84a',
    };
    const drawing = asset(ICONS, `${mask}.svg`).replace(/\{(\w+)\}/g, (_, name: string) => paints[name]);
    icon = `data:image/svg+xml,${encodeURIComponent(drawing)}`;
    icons.set(key, icon);
  }
  return icon;
}
// The animal's line drawing alone, as SVG markup in a 48-unit box, drawn in the current colour: the
// stamp in a wax seal.
export function maskStamp(mask: MaskId): string {
  const classic = asset(ICONS, `${mask.replace(/_.$/, '_a')}.svg`);
  return classic.slice(classic.indexOf('<g '), classic.lastIndexOf('</svg>')).replaceAll('{line}', 'currentColor');
}

// The mask from the left, three quarters on: the picker's tiles, and its portrait until the model is ready.
export const maskStillUrl = (mask: MaskId): string => asset(STILLS, `${mask}_left_34.webp`);
export const maskModelUrl = (mask: MaskId): string => asset(MODELS, `mask_${mask}.glb`);

// The mask this device last chose to wear, asked for again on every create and join. In
// localStorage: it is only a wish, and the server gives the seat's Classic if someone has it.
const STORAGE_KEY = 'mask';

export function savedMask(): MaskId | undefined {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    return isMaskId(saved) ? saved : undefined;
  } catch {
    return undefined;
  }
}

export function saveMask(mask: MaskId): void {
  try {
    localStorage.setItem(STORAGE_KEY, mask);
  } catch {
    // Private browsing or storage turned off: the choice lasts as long as the room.
  }
}
