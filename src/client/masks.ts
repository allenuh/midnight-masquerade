// The masks' files (src/client/assets/masks/) and this device's choice. The icons and the picker's
// stills are made by art/mask_ui_assets.py, the models by art/build_masks.py; see src/shared/masks.ts
// for the masks themselves.
import { isMaskId, type MaskId } from '../shared/masks.js';

const ICONS = import.meta.glob<string>('./assets/masks/*.svg', { query: '?url', import: 'default', eager: true });
const STILLS = import.meta.glob<string>('./assets/masks/*.webp', { query: '?url', import: 'default', eager: true });
const MODELS = import.meta.glob<string>('./assets/masks/mask_*.glb', { query: '?url', import: 'default', eager: true });

const url = (files: Record<string, string>, name: string): string => {
  const found = files[`./assets/masks/${name}`];
  if (!found) throw new Error(`missing mask asset ${name}`);
  return found;
};
export const maskIconUrl = (mask: MaskId): string => url(ICONS, `${mask}.svg`);
// The mask from the left, three quarters on: the picker's tiles, and its portrait until the model is ready.
export const maskStillUrl = (mask: MaskId): string => url(STILLS, `${mask}_left_34.webp`);
export const maskModelUrl = (mask: MaskId): string => url(MODELS, `mask_${mask}.glb`);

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
