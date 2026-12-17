// How a player finds their own character, on their own screen only. The round opens close on it and
// the camera pulls back to the whole map as play starts; an arrow hangs over its head until a few
// seconds in, and again whenever the eye may have lost it; and, for a Hunter, a faint ring in the
// guest's colour stays at its feet all round. scene.ts draws the camera and the ring, main.ts the arrow.
import { GAMEPLAY } from '../shared/gameplay-config.js';

// Read every frame, so the debug menu can edit them live.
// - The opening camera is at ZOOM times its usual distance, on a point FOCUS_HEIGHT above the floor,
//   and pulls back over the last PULL_BACK_SECONDS of the role reveal (roleRevealSeconds).
// - The arrow comes with the pull-back and stays ARROW_SECONDS into play. After a cutscene's close-up,
//   or when its Hunter is revived, it is back for ARROW_AGAIN_SECONDS. It comes and goes over
//   ARROW_FADE_SECONDS, is ARROW_SIZE wide (the screen being 1440) and hangs ARROW_GAP world units
//   over the head.
// - The ring: its middle's radius and its width in world units, and how solid it is.
export const OWN = {
  ZOOM: 0.3,
  FOCUS_HEIGHT: 20,
  PULL_BACK_SECONDS: 1,
  ARROW_SECONDS: 3.5,
  ARROW_AGAIN_SECONDS: 2.5,
  ARROW_FADE_SECONDS: 0.25,
  ARROW_SIZE: 38,
  ARROW_GAP: 8,
  RING_RADIUS: 21,
  RING_WIDTH: 2.2,
  RING_OPACITY: 0.55,
};

// How close the opening camera is, `elapsed` seconds into the round: 1 fully in, 0 at its usual place.
export function openingZoom(elapsed: number): number {
  const left = (GAMEPLAY.roleRevealSeconds - elapsed) / Math.max(OWN.PULL_BACK_SECONDS, 1e-3);
  const t = Math.min(1, Math.max(0, left));
  return t * t * (3 - 2 * t);
}

export type OwnState = {
  // Seconds since the round opened.
  elapsed: number;
  // Whether a catch or the exorcism is playing, and whether this player's Hunter is down.
  cutscene: boolean;
  down: boolean;
  // Whether the round is over.
  over: boolean;
};

// Follows one player through their rounds. `update` returns how much of the arrow shows, 0 to 1.
export function createOwnArrow() {
  let level = 0;
  let again = 0;
  let was = { cutscene: false, down: false };

  return {
    // `own` is null while there is no character to point at.
    update(own: OwnState | null, deltaSeconds: number): number {
      if (!own || own.over) {
        level = again = 0;
        was = { cutscene: false, down: false };
        return 0;
      }
      again = Math.max(0, again - deltaSeconds);
      if ((was.cutscene && !own.cutscene) || (was.down && !own.down)) again = OWN.ARROW_AGAIN_SECONDS;
      was = { cutscene: own.cutscene, down: own.down };
      const opening = own.elapsed >= GAMEPLAY.roleRevealSeconds - OWN.PULL_BACK_SECONDS
        && own.elapsed < GAMEPLAY.roleRevealSeconds + OWN.ARROW_SECONDS;
      const step = deltaSeconds / Math.max(OWN.ARROW_FADE_SECONDS, 1e-3);
      // Nobody steers a Hunter who is down, so there is nothing to find until the revival.
      level += (opening || again > 0) && !own.cutscene && !own.down ? step : -step;
      level = Math.min(1, Math.max(0, level));
      return level;
    },
  };
}
