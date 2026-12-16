// Guests' names on the page (src/shared/names.ts): the size a name is written in, the guest's own in
// the lobby, which they click to change, and this device's choice.
import { NAME_MAX_LENGTH, cleanName, guestName, typedName } from '../shared/names.js';

// Writes the text on one line, smaller than `size` pixels if it would be wider than `width`. The
// element must be in the page, for its font, but may be hidden.
const pen = document.createElement('canvas').getContext('2d')!;
export function fitText(target: HTMLElement, text: string, size: number, width: number): void {
  if (target.textContent === text) return;
  target.textContent = text;
  target.style.fontSize = `${size}px`;
  const style = getComputedStyle(target);
  const font = `${style.fontWeight} ${size}px ${style.fontFamily}`;
  const spacing = (parseFloat(style.letterSpacing) || 0) * text.length;
  const fit = (): void => {
    pen.font = font;
    const scale = width / (pen.measureText(text).width + spacing);
    if (scale < 1) target.style.fontSize = `${Math.floor(size * scale * 10) / 10}px`;
  };
  fit();
  // Measured in a stand-in face until the real one is here.
  if (!document.fonts.check(font)) {
    void document.fonts.load(font).then(() => {
      if (target.textContent !== text) return;
      target.style.fontSize = `${size}px`;
      fit();
    }, () => {});
  }
}

// The guest's own name in the guest list, as wide as the host's row has room for: a button with a pencil, and a text box in its place while it
// is clicked. Enter, or leaving the box, gives the name to `onName`; Escape leaves it as it was. One for
// the page: the list puts `element` in the guest's row (ui.ts).
const OWN_NAME_WIDTH = 142;
export function createNameField(onName: (name: string) => void) {
  const element = document.createElement('span');
  element.className = 'name-field';
  const button = document.createElement('button');
  button.type = 'button';
  button.id = 'edit-name';
  const shown = document.createElement('span');
  shown.className = 'guest-name';
  button.append(shown);
  button.insertAdjacentHTML('beforeend', '<svg class="icon" viewBox="0 0 20 20" aria-hidden="true"><path d="M3 17l1-4.5L14 2.5l3.5 3.5L7.5 16zM11.5 5l3.5 3.5"/></svg>');
  const input = document.createElement('input');
  input.type = 'text';
  input.id = 'name-input';
  input.className = 'guest-name';
  input.maxLength = NAME_MAX_LENGTH;
  input.autocomplete = 'off';
  input.spellcheck = false;
  input.setAttribute('aria-label', 'Name');
  input.hidden = true;
  element.append(button, input);

  let name = '';
  let editing = false;

  function finish(save: boolean): void {
    if (!editing) return;
    editing = false;
    element.classList.remove('editing');
    button.hidden = false;
    input.hidden = true;
    const typed = cleanName(input.value);
    if (save && typed !== name) onName(typed);
  }

  // Whatever a name may not hold never appears in the box. Accents composed of two keys are left alone
  // until they are whole.
  function tidy(): void {
    const tidied = typedName(input.value);
    if (tidied === input.value) return;
    const caret = typedName(input.value.slice(0, input.selectionStart ?? undefined)).length;
    input.value = tidied;
    input.setSelectionRange(caret, caret);
  }

  button.addEventListener('click', () => {
    editing = true;
    element.classList.add('editing');
    input.value = name;
    button.hidden = true;
    input.hidden = false;
    input.focus();
    input.select();
  });
  input.addEventListener('input', (event) => {
    if (!(event as InputEvent).isComposing) tidy();
  });
  input.addEventListener('compositionend', tidy);
  input.addEventListener('blur', () => finish(true));
  input.addEventListener('keydown', (event) => {
    if (event.isComposing || (event.key !== 'Enter' && event.key !== 'Escape')) return;
    event.preventDefault();
    finish(event.key === 'Enter');
    button.focus();
  });

  return {
    element,
    get editing(): boolean {
      return editing;
    },
    // The name the room has for this guest, and the seat that stands in for none.
    show(current: string, seat: number): void {
      name = current;
      const text = guestName(name, seat);
      input.placeholder = guestName('', seat);
      if (shown.textContent === text) return;
      fitText(shown, text, 20, OWN_NAME_WIDTH);
      button.setAttribute('aria-label', `${text}, change name`);
    },
    // Leaves the box without keeping what was typed.
    cancel: (): void => finish(false),
  };
}
export type NameField = ReturnType<typeof createNameField>;

// The name this device last chose, asked for again on every create and join, like its mask (masks.ts).
const STORAGE_KEY = 'name';

export function savedName(): string {
  try {
    return cleanName(localStorage.getItem(STORAGE_KEY));
  } catch {
    return '';
  }
}

export function saveName(name: string): void {
  try {
    localStorage.setItem(STORAGE_KEY, name);
  } catch {
    // Private browsing or storage turned off: the name lasts as long as the room.
  }
}
