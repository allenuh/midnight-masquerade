// The masquerade masks: five animals, each in three styles (a Classic, b Ransom Note, c Midnight
// Ball). A guest wears one through the lobby and the round; the Creature's goes unseen. Players only
// ever see the animal's name: the styles tell themselves apart. The models, icons and picker views
// are in src/client/assets/masks/ (art/build_masks.py, art/mask_ui_assets.py).
export const MASK_ANIMALS = ['hare', 'fox', 'owl', 'stag', 'lamb'] as const;
export const MASK_STYLES = ['a', 'b', 'c'] as const;
export type MaskAnimal = (typeof MASK_ANIMALS)[number];
export type MaskStyle = (typeof MASK_STYLES)[number];
export type MaskId = `${MaskAnimal}_${MaskStyle}`;

// Style by style, so every Classic comes before any other.
export const MASK_IDS: readonly MaskId[] = MASK_STYLES.flatMap((style) => MASK_ANIMALS.map((animal): MaskId => `${animal}_${style}`));

export const MASK_NAMES: Record<MaskAnimal, string> = {
  hare: 'The Hare', fox: 'The Fox', owl: 'The Snow Owl', stag: 'The Stag', lamb: 'The Lamb',
};

export const isMaskId = (value: unknown): value is MaskId => MASK_IDS.includes(value as MaskId);
export const maskAnimal = (mask: MaskId): MaskAnimal => mask.split('_')[0] as MaskAnimal;
export const maskStyle = (mask: MaskId): MaskStyle => mask.split('_')[1] as MaskStyle;
export const maskName = (mask: MaskId): string => MASK_NAMES[maskAnimal(mask)];

// Every guest arrives in the Classic of their seat: the host the Hare, then the Fox, the Snow Owl,
// the Stag and the Lamb.
export const seatMask = (seat: number): MaskId => `${MASK_ANIMALS[seat % MASK_ANIMALS.length]}_a`;

// The mask a guest gets: the one asked for if it is a mask and nobody else wears it, else the
// seat's Classic, else the first mask nobody wears (Classics first). No two guests share a mask;
// the same animal in another style is fine.
export function chooseMask(wanted: unknown, seat: number, worn: ReadonlySet<MaskId>): MaskId {
  if (isMaskId(wanted) && !worn.has(wanted)) return wanted;
  const seated = seatMask(seat);
  if (!worn.has(seated)) return seated;
  return MASK_IDS.find((mask) => !worn.has(mask)) ?? seated;
}
