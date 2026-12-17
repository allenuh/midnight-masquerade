import { GAMEPLAY } from '../shared/gameplay-config.js';
import type { RoomMessage } from '../shared/protocol.js';
import type { MusicScreen } from './music.js';
import type { Mixer } from './sound-events.js';

type MenuAudio = { mix: Pick<Mixer, 'play'>; showMusic(screen: MusicScreen | null): void };

// The lobby is redrawn for many reasons (including a name edit). Only an actual
// screen change, changed map or change in guest count needs a sound.
export function createMenuSounds({ mix, showMusic }: MenuAudio) {
  let room: RoomMessage | null = null;
  let round: number | null = null;
  let screen: MusicScreen | null | undefined;
  const capacity = GAMEPLAY.players.hunters + 1;

  return function update(next: RoomMessage | null, id: number | null) {
    if (screen !== undefined && room === next && round === id) return;
    const destination = id !== null ? null : next ? 'lobby' : 'title';
    if (destination !== screen) showMusic(destination);
    if (id !== null) {
      if (id !== round) mix.play('doors/begin', .42);
    } else if (next && room && screen === 'lobby' && next.code === room.code) {
      if (next.players > room.players) {
        mix.play(next.players === capacity ? 'guests/full' : 'guests/join', .87);
      } else if (next.players < room.players) {
        mix.play('guests/leave', .75);
      }
      if (room.mapId !== next.mapId) mix.play('paper/map', .68);
    } else if (next) {
      mix.play('doors/enter', .64);
      if (!room && next.players === capacity) mix.play('guests/full', .78, 0, .54);
    } else if (screen === 'lobby') {
      mix.play('doors/return', .6);
    }
    screen = destination;
    round = id;
    room = next;
  };
}

// Delegate to the real menu buttons, including the guest rows replaced by renderGuests.
// The picker has its own material sounds for mask tiles, wax seals and closing the card.
export function bindMenuButtons(mix: MenuAudio['mix']) {
  function target(event: Event) {
    if (!(event.target instanceof Element)) return;
    const button = event.target.closest('button:enabled');
    if (button?.closest('#lobby, #result, #gazette')) return button;
  }
  document.addEventListener('pointerover', event => {
    const button = target(event);
    if (!button || event.pointerType === 'touch' ||
        (event.relatedTarget instanceof Node && button.contains(event.relatedTarget))) return;
    mix.play('button/hover', .62);
  });
  document.addEventListener('focusin', event => {
    if (target(event)?.matches(':focus-visible')) mix.play('button/hover', .62);
  });
  document.addEventListener('click', event => {
    const button = target(event);
    if (!button || button.closest('#mask-picker') || button.id === 'change-look') return;
    if (button.matches('#leave-room, .to-lobby, #close-gazette')) mix.play('button/back', .83);
    else mix.play('button/press', .86);
  }, true);
}
