// Guests' names: typed in the lobby (src/client/names.ts), checked again by the server, and shown in the
// guest's colour (colours.ts). Plain letters, digits and single spaces, which every font on the page
// has. Two guests may share a name, and one who gives none goes by their seat.
export const NAME_MAX_LENGTH = 12;

// The text with everything a name may not hold taken out; an accented letter loses only its accent. A
// space at the end is kept, as the name may still be being typed.
export const typedName = (text: string): string => text.normalize('NFD')
  .replace(/[^A-Za-z0-9 ]/g, '').replace(/ +/g, ' ').replace(/^ /, '').slice(0, NAME_MAX_LENGTH);

// The name in whatever a client sent or a device kept: '' for none.
export const cleanName = (value: unknown): string => (typeof value === 'string' ? typedName(value).trimEnd() : '');

export const guestName = (name: string, seat: number): string => name || `Guest ${seat + 1}`;
export const botName = (index: number): string => `Bot ${index + 1}`;
