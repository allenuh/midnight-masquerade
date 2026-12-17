// The guests' colours: the rim round a guest's Hunter, their name and the ground of their mask's icon
// (src/client/colours.ts has the shades). Each is one guest's alone while they are in the room, as
// masks are (masks.ts), and the two are chosen together.
import { chooseMask, type MaskId } from './masks.js';

// In the picker's order.
export const COLOUR_IDS = ['yellow', 'orange', 'red', 'pink', 'purple', 'powder', 'teal', 'green'] as const;
export type ColourId = (typeof COLOUR_IDS)[number];

export const isColourId = (value: unknown): value is ColourId => COLOUR_IDS.includes(value as ColourId);

// Every guest arrives in the colour of their seat's animal (seatMask): hare, fox, snow owl, stag, lamb.
const SEAT_COLOURS: readonly ColourId[] = ['yellow', 'orange', 'powder', 'teal', 'pink'];
export const seatColour = (seat: number): ColourId => SEAT_COLOURS[seat % SEAT_COLOURS.length];

// The colour a guest gets: the one asked for if it is a colour and nobody else has it, else the
// seat's, else the first free one.
export function chooseColour(wanted: unknown, seat: number, taken: ReadonlySet<ColourId>): ColourId {
  if (isColourId(wanted) && !taken.has(wanted)) return wanted;
  const seated = seatColour(seat);
  if (!taken.has(seated)) return seated;
  return COLOUR_IDS.find((colour) => !taken.has(colour)) ?? seated;
}

// What a guest wears through the lobby and the round.
export type Look = { mask: MaskId; colour: ColourId };

// The look a guest gets in `seat` beside the `others`, as near what they asked for as is free.
export function chooseLook(wanted: { mask?: unknown; colour?: unknown }, seat: number, others: readonly Look[]): Look {
  return {
    mask: chooseMask(wanted.mask, seat, new Set(others.map((look) => look.mask))),
    colour: chooseColour(wanted.colour, seat, new Set(others.map((look) => look.colour))),
  };
}

// The looks of `count` players nobody chose for (bots, and a test lobby's dummies) in the seats after the
// guests wearing `worn`: each the mask and colour a guest asking for none would get there. Worked out again
// whenever the room changes, so a guest may take one of these and its wearer moves on to another.
export function spareLooks(worn: readonly Look[], count: number): Look[] {
  const looks = [...worn];
  for (let seat = worn.length; seat < worn.length + count; seat++) looks.push(chooseLook({}, seat, looks));
  return looks.slice(worn.length);
}
