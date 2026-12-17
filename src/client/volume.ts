// The sound control in the top right corner of every screen: a wax seal that opens two volumes, the
// music's and the sounds', each a smaller seal slid along a ribbon. An icon silences its volume, and
// brings it back to where it was. The seal goes cold when both are silent.
import { PLAIN_STAMP, sealArt } from './seals.js';
import { tiles, type Tile } from './ui.js';

const KINDS = ['music', 'sounds'] as const;
export type VolumeKind = (typeof KINDS)[number];
// From 0 to 100, and what the icon brings back after silencing it.
type Volume = { level: number; kept: number };

const STORAGE_KEY = 'game-audio';
const DEFAULT_LEVEL = 50;

const LETTERS: Record<VolumeKind, Tile[]> = {
  music: [['M', 'ink', 'abril', 16, -3], ['u', 'wine', 'playfair', 15, 3], ['S', 'gold', 'alfa', 13, -2], ['i', 'teal', 'bodoni', 15, 4], ['C', 'pink', 'rye', 14, -3]],
  sounds: [['S', 'teal', 'bodoni', 15, 3], ['o', 'ink', 'alfa', 13, -3], ['U', 'powder', 'bungee', 13, 2], ['n', 'orange', 'abril', 16, -2], ['D', 'wine', 'rye', 14, 3], ['s', 'gold', 'playfair', 15, -4]],
};
const SPEAKER = '<path fill="currentColor" d="M31 45h7l10-8v28l-10-8h-7z"/><path class="waves" d="M56 44q5 7 0 14M63 38q10 13 0 26"/><path class="cross" d="M57 45l12 12M69 45l-12 12"/>';

const isLevel = (value: unknown): value is number => typeof value === 'number' && value >= 0 && value <= 100;

function savedVolume(kind: VolumeKind): Volume {
  try {
    const { level, kept } = JSON.parse(localStorage.getItem(STORAGE_KEY)!)[kind];
    if (isLevel(level) && isLevel(kept) && kept > 0) return { level, kept };
  } catch { /* Nothing saved, or private browsing. */ }
  return { level: DEFAULT_LEVEL, kept: DEFAULT_LEVEL };
}

export type VolumeControl = ReturnType<typeof createVolumeControl>;

export function createVolumeControl(root: HTMLElement) {
  const find = <T extends Element>(selector: string) => root.querySelector<T>(selector)!;
  const toggle = find<HTMLButtonElement>('#audio-toggle');
  const panel = find<HTMLElement>('#audio-panel');
  const volumes = { music: savedVolume('music'), sounds: savedVolume('sounds') };
  const control = {
    level: (kind: VolumeKind): number => volumes[kind].level,
    autoplayBlocked(blocked: boolean) {
      find<HTMLElement>('#audio-hint').hidden = !blocked || toggle.disabled;
    },
    // Set by the mixer: a level moved, and a level was settled on.
    onChange: (): void => {},
    onSet: (_kind: VolumeKind): void => {},
    unavailable(): void {
      open(false);
      toggle.disabled = true;
      control.autoplayBlocked(false);
      toggle.title = 'Sound unavailable';
      root.classList.add('silent');
    },
  };

  toggle.innerHTML = sealArt(0, SPEAKER);
  const rows = KINDS.map((kind, index) => {
    const row = find<HTMLElement>(`.volume[data-kind='${kind}']`);
    const slider = row.querySelector('input')!;
    const icon = row.querySelector('button')!;
    row.querySelector('.volume-title')!.replaceChildren(tiles(LETTERS[kind]));
    row.querySelector('.volume-seal')!.innerHTML = sealArt(index + 1, PLAIN_STAMP);
    slider.addEventListener('input', () => {
      volumes[kind].level = Number(slider.value);
      changed();
    });
    slider.addEventListener('change', () => {
      if (volumes[kind].level > 0) volumes[kind].kept = volumes[kind].level;
      save();
      control.onSet(kind);
    });
    // A drag takes the focus. Afterwards it goes back to where it was, and the keys to the game.
    let before: EventTarget | null = null;
    slider.addEventListener('focus', (event) => { before = event.relatedTarget; });
    slider.addEventListener('pointerup', () => {
      slider.blur();
      if (before instanceof HTMLElement) before.focus();
    });
    icon.addEventListener('click', () => {
      volumes[kind].level = volumes[kind].level > 0 ? 0 : volumes[kind].kept;
      changed();
      save();
      control.onSet(kind);
    });
    return { kind, row, slider, icon, number: row.querySelector('output')! };
  });

  function draw(): void {
    for (const { kind, row, slider, icon, number } of rows) {
      const { level } = volumes[kind];
      slider.value = String(level);
      number.textContent = String(level);
      row.style.setProperty('--level', String(level / 100));
      row.classList.toggle('silent', level === 0);
      icon.setAttribute('aria-pressed', String(level === 0));
    }
    root.classList.toggle('silent', KINDS.every((kind) => volumes[kind].level === 0));
  }
  function changed(): void {
    draw();
    control.onChange();
  }
  function save(): void {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(volumes)); } catch { /* Private browsing. */ }
  }
  function open(wanted: boolean): void {
    panel.hidden = !wanted;
    toggle.setAttribute('aria-expanded', String(wanted));
  }

  toggle.addEventListener('click', () => open(Boolean(panel.hidden)));
  // Clicking a button here never takes the focus from the game, or from the mask picker.
  root.addEventListener('mousedown', (event) => {
    if ((event.target as Element).closest('button')) event.preventDefault();
  });
  document.addEventListener('pointerdown', (event) => {
    if (!panel.hidden && !root.contains(event.target as Node)) open(false);
  }, true);
  // Ahead of the mask picker, which also closes on Escape.
  window.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || panel.hidden) return;
    event.stopPropagation();
    if (panel.contains(document.activeElement)) toggle.focus();
    open(false);
  }, true);

  draw();
  return control;
}
