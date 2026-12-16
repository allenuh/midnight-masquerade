import { AnimationMixer, LoopOnce, type AnimationClip, type Object3D } from 'three';
import type { Position } from '../shared/protocol.js';

export const HOST_CLIPS = ['Idle', 'Walk', 'Sprint', 'Catch', 'Stagger', 'Exorcism'] as const;
type Clip = typeof HOST_CLIPS[number];
export type HostClips = Record<Clip, AnimationClip>;

type State = {
  moving: boolean; sprinting: boolean; staggered: boolean; staggerSeconds: number;
  catchProgress: number | null; exorcismProgress: number | null;
};

// Locomotion keeps its phase through quick changes of direction. The three
// gestures are sampled explicitly so a late snapshot can enter mid-gesture.
export function hostMotion(model: Object3D, clips: HostClips) {
  const mixer = new AnimationMixer(model);
  const tracks = HOST_CLIPS.map(name => {
    const action = mixer.clipAction(clips[name]).play();
    if (name === 'Catch' || name === 'Stagger' || name === 'Exorcism') {
      action.setLoop(LoopOnce, 1);
      action.clampWhenFinished = true;
      action.paused = true;
    }
    return { name, action, weight: 0, from: 0 };
  });
  let current: Clip | undefined;
  let elapsed = 0;
  return (state: State, dt: number, blendSeconds: number, exorcismBlend: number) => {
    const next: Clip = state.catchProgress !== null ? 'Catch'
      : state.exorcismProgress !== null ? 'Exorcism'
      : state.staggered ? 'Stagger' : state.sprinting ? 'Sprint' : state.moving ? 'Walk' : 'Idle';
    if (next !== current) {
      for (const track of tracks) track.from = current ? track.weight : Number(track.name === next);
      elapsed = 0;
      current = next;
    }
    const duration = next === 'Exorcism' ? exorcismBlend : next === 'Catch' || next === 'Stagger' ? .075 : blendSeconds;
    const mix = smooth((elapsed + dt) / Math.max(.001, duration));
    for (const track of tracks) {
      const { name, action, from } = track;
      track.weight = from + (Number(name === next) - from) * mix;
      action.setEffectiveWeight(track.weight);
      if (name === next && action.paused) {
        const progress = state.catchProgress ?? state.exorcismProgress ?? elapsed / Math.max(.001, state.staggerSeconds);
        action.time = Math.min(1, progress) * clips[name].duration;
      }
    }
    mixer.update(dt);
    elapsed += dt;
  };
}

function smooth(x: number): number {
  const u = Math.min(1, Math.max(0, x));
  return u * u * (3 - 2 * u);
}

// The 60-frame Catch action was solved in Host model space (gestures.py).
// Rotate its offset onto the tag direction and split the spacing correction
// between both actors. The server positions never move during the cutscene.
export function catchFrame(progress: number, host: Position, hunter: Position, facing: number, scale: number) {
  const frame = progress * 60;
  const ramp = (a: number, b: number) => smooth((frame - a) / (b - a));
  const align = ramp(0, 9) * (1 - ramp(49, 60));
  const distance = Math.hypot(.34, 1.105) * scale;
  const shift = (distance - Math.hypot(hunter.x - host.x, hunter.z - host.z)) * .5 * align;
  const dx = Math.cos(facing) * shift;
  const dz = Math.sin(facing) * shift;
  const turn = Math.atan2(.34, 1.105);
  const fall = ramp(49, 59.5);
  const struggle = ramp(13, 20) * (1 - ramp(40, 49));
  const drop = Math.max(0, (frame - 49) / 11);
  return {
    hostX: host.x - dx, hostZ: host.z - dz, hostTurn: turn * align,
    hunterX: hunter.x + dx, hunterZ: hunter.z + dz,
    // Both models face +Z. The Hunter starts facing the Host and turns
    // its temple toward the incoming hand, returning to lie on its back.
    hunterTurn: (Math.PI - 1.10 + turn) * align,
    lift: .62 * scale * ramp(14, 31) * (1 - drop * drop),
    tilt: .07 * struggle * Math.sin(frame * .64),
    kick: .54 * struggle,
    fall, frame, smoke: ramp(19, 27) * (1 - ramp(45, 54)),
  };
}
