// The masks' files (src/client/assets/masks/) and this device's choice. The icons and the picker's
// views are made by art/mask_ui_assets.py, the models by art/build_masks.py; see src/shared/masks.ts
// for the masks themselves.
import { isMaskId, type MaskId } from '../shared/masks.js';

const ICONS = import.meta.glob<string>('./assets/masks/*.svg', { query: '?url', import: 'default', eager: true });
const VIEWS = import.meta.glob<string>('./assets/masks/*.webp', { query: '?url', import: 'default', eager: true });
const MODELS = import.meta.glob<string>('./assets/masks/mask_*.glb', { query: '?url', import: 'default', eager: true });

// Left side round to right side, as the picker's arrows turn it.
export const MASK_VIEWS = ['left_profile', 'left_34', 'front', 'right_34', 'right_profile'] as const;
// The view the tiles show, and the one the preview opens on.
export const TILE_VIEW = 1;

const url = (files: Record<string, string>, name: string): string => {
  const found = files[`./assets/masks/${name}`];
  if (!found) throw new Error(`missing mask asset ${name}`);
  return found;
};
export const maskIconUrl = (mask: MaskId): string => url(ICONS, `${mask}.svg`);
export const maskViewUrl = (mask: MaskId, view: number): string => url(VIEWS, `${mask}_${MASK_VIEWS[view]}.webp`);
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
