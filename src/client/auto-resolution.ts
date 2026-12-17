// Draws the game at fewer pixels on a machine that cannot keep up, and only there. The pixels are what a
// weak graphics chip runs out of first, and a slightly softer picture plays far better than a slow one. The
// HUD is ordinary page text and always stays sharp. Pure, so it can be checked without a browser; main.ts
// feeds it the frames and scene.ts sizes the canvas by `scale`.

// - Below LOW_FPS over WINDOW_SECONDS of play, the next step down aims for TARGET_FPS, never shrinking by
//   more than MAX_STEP at once or past MIN_SCALE in all.
// - A step that does not raise the frame rate by GAIN is taken back, and no more are tried: something other
//   than pixels is the limit (a slow processor, or a browser saving battery at 30 frames a second).
// - SETTLE_SECONDS after a step are not counted, as resizing is itself a hitch.
export const AUTO_RESOLUTION = {
  LOW_FPS: 50,
  TARGET_FPS: 65,
  WINDOW_SECONDS: 1.5,
  SETTLE_SECONDS: 0.4,
  MAX_STEP: 0.6,
  MIN_SCALE: 0.55,
  GAIN: 1.1,
};
// A gap this long is a hidden tab or a hitch, not a slow frame.
const PAUSE_SECONDS = 0.5;

export function createAutoResolution() {
  let scale = 1;
  let frames = 0;
  let seconds = 0;
  let settling = 0;
  // The step being judged: the scale and frame rate before it.
  let trial: { scale: number; fps: number } | null = null;
  let finished = false;

  function restart(): void {
    frames = 0;
    seconds = 0;
  }

  return {
    get scale() {
      return scale;
    },
    // Once a frame. `playing` is whether a round is running on screen.
    frame(deltaSeconds: number, playing: boolean): void {
      if (finished) return;
      if (!playing || deltaSeconds > PAUSE_SECONDS) {
        restart();
        return;
      }
      if (settling > 0) {
        settling -= deltaSeconds;
        return;
      }
      frames++;
      seconds += deltaSeconds;
      const { LOW_FPS, TARGET_FPS, WINDOW_SECONDS, SETTLE_SECONDS, MAX_STEP, MIN_SCALE, GAIN } = AUTO_RESOLUTION;
      if (seconds < WINDOW_SECONDS) return;
      const fps = frames / seconds;
      restart();
      if (trial && fps < trial.fps * GAIN) {
        scale = trial.scale;
        finished = true;
        return;
      }
      trial = null;
      if (fps >= LOW_FPS || scale <= MIN_SCALE) return;
      trial = { scale, fps };
      scale = Math.max(MIN_SCALE, scale * Math.max(MAX_STEP, Math.sqrt(fps / TARGET_FPS)));
      settling = SETTLE_SECONDS;
    },
  };
}
