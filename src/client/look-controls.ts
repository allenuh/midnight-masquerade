// DEBUG-MENU: what the debug menu (debug-menu.ts) can tune live, one entry per value: the plain
// object that holds it in its own module, and the range its slider covers (the number box beside
// it takes any value). Every object here is read by its module every frame, so an edit shows at
// once. Adding a value: put it in its module's object, read it from there each frame, list it here.
import { EXORCISM } from './exorcism.js';
import { FEAR_STAGES, FEAR_TIMING, type FearLevels } from './fear.js';
import { FIRE, SPARKLE } from './particles.js';
import { OWN } from './own-character.js';
import { BLOOM, FEAR_LINE_COLOR, FEAR_PASS, GRADE } from './post.js';
import { CANDLE_FLAMES } from './props.js';
import { BATTERY_LOOK, CATCH, CHARACTERS, NIGHT, VIEW } from './scene.js';
import {
  BATTERY_LIGHT, BATTERY_LIGHT_REACH, BATTERY_SPAWN, CANDLE_LIGHT, CANDLE_LIGHT_REACH, FIRE_LIGHT, FIRE_LIGHT_REACH, FLASHLIGHT, SHADING,
} from './vfx.js';
import { FEAR_RING, VISION, VISION_COLORS } from './vision.js';

type Values = Record<string | number, unknown>;
export type LookControl = {
  // The menu section it is listed under, the source file that holds its default, and its name
  // there (shown on hover and by "Copy changes").
  section: string; file: string; path: string; label: string;
  object: Values; key: string | number;
} & ({ kind: 'number'; min: number; max: number; step: number } | { kind: 'color' } | { kind: 'boolean' });

// A slider's [min, max, step], or a colour picker, or a checkbox.
type Spec = readonly [number, number, number] | 'color' | 'boolean';

export const LOOK_CONTROLS: LookControl[] = [];

// Lists `object`'s values named in `specs`, in that order, under `section`. `name` is the object's
// name in `file`.
function add(section: string, file: string, name: string, object: object, specs: Record<string, Spec>): void {
  for (const [key, spec] of Object.entries(specs)) {
    const base = { section, file, path: `${name}.${key}`, label: key, object: object as Values, key };
    if (spec === 'color' || spec === 'boolean') LOOK_CONTROLS.push({ ...base, kind: spec });
    else LOOK_CONTROLS.push({ ...base, kind: 'number', min: spec[0], max: spec[1], step: spec[2] });
  }
}

// An (r, g, b) multiplier held as an array, one slider per channel.
function addRgb(section: string, file: string, name: string, values: number[], range: readonly [number, number, number]): void {
  for (const [index, channel] of ['r', 'g', 'b'].entries()) {
    LOOK_CONTROLS.push({
      section, file, path: `${name}[${index}]`, label: `${name.split('.').pop()} ${channel}`,
      object: values as unknown as Values, key: index, kind: 'number', min: range[0], max: range[1], step: range[2],
    });
  }
}

const unit = [0, 1, 0.01] as const;
const intensity = [0, 5, 0.01] as const;

add('Night lighting', 'scene.ts', 'NIGHT', NIGHT, {
  AMBIENT_SKY: 'color', AMBIENT_GROUND: 'color', AMBIENT_INTENSITY: [0, 3, 0.01],
  MOONLIGHT_COLOR: 'color', MOONLIGHT_INTENSITY: [0, 3, 0.01],
  MOON_X: [-1500, 1500, 10], MOON_Y: [0, 2000, 10], MOON_Z: [-1500, 1500, 10],
  BACKGROUND_COLOR: 'color',
});

add('Flashlight', 'vfx.ts', 'FLASHLIGHT', FLASHLIGHT, {
  LIGHT_COLOR: 'color',
  BEAM_INTENSITY: [0, 2, 0.01], BEAM_FADE_START: unit, BEAM_FLOOR_SOFT: [0, 60, 1], GLOW_INTENSITY: intensity,
  POOL_SPREAD: [1, 4, 0.05], POOL_MAX_ANGLE: [10, 180, 1], POOL_REACH: [0.5, 3, 0.05],
  POOL_INTENSITY: intensity, POOL_FALLOFF: [0.1, 5, 0.05], POOL_SOFT_SIDES: unit, POOL_CORE_BOOST: [0, 3, 0.01],
  FAN_COLOR: 'color', FAN_OPACITY: unit,
});
add('Flashlight', 'scene.ts', 'CHARACTERS', CHARACTERS, { LENS_GLOW_RADIUS: [0, 30, 0.5] });

add('Candles', 'vfx.ts', 'CANDLE_LIGHT', CANDLE_LIGHT, {
  CANDLE_LIGHT_COLOR: 'color', CANDLE_LIGHT_RADIUS: [0, CANDLE_LIGHT_REACH, 1],
  CANDLE_LIGHT_INTENSITY: [0, 8, 0.05], CANDLE_LIGHT_MAX: intensity, CANDLE_HALO_INTENSITY: [0, 8, 0.05],
});
add('Candles', 'props.ts', 'CANDLE_FLAMES', CANDLE_FLAMES, {
  HALO_RADIUS: [0, 40, 0.5], FLICKER_STRETCH: [0, 0.5, 0.01], LIGHT_FLICKER: unit,
});

add('Battery glow', 'vfx.ts', 'BATTERY_LIGHT', BATTERY_LIGHT, {
  BATTERY_LIGHT_COLOR: 'color', BATTERY_LIGHT_RADIUS: [0, BATTERY_LIGHT_REACH, 1],
  BATTERY_LIGHT_INTENSITY: [0, 8, 0.05], HALO_INTENSITY: [0, 8, 0.05], MOTE_INTENSITY: [0, 6, 0.05],
});
add('Battery glow', 'scene.ts', 'BATTERY_LOOK', BATTERY_LOOK, {
  BATTERY_HALO_RADIUS: [0, 100, 0.5], BATTERY_PULSE_DEPTH: unit, BATTERY_PULSE_RATE: [0, 4, 0.05],
  BATTERY_CHARGE_FLASH: [0, 2, 0.01], BATTERY_SHADOW_RADIUS: [0, 40, 0.5],
});

add('Battery spawn', 'vfx.ts', 'BATTERY_SPAWN', BATTERY_SPAWN, {
  SECONDS: [0, 3, 0.01], FROM: unit, OVERSHOOT: [0, 5, 0.05], TURNS: [0, 4, 0.25], WORLD_AXIS: 'boolean',
});

add('Sparkle', 'particles.ts', 'SPARKLE', SPARKLE, {
  COLOR_LEMON: 'color', COLOR_WHITE: 'color', COLOR_POWDER: 'color', INTENSITY: intensity,
  FLASH_LIFE: [0.05, 1.5, 0.01], RING_LIFE: [0.05, 1.5, 0.01], RING_DELAY: [0, 0.5, 0.01], RING_THICKNESS: [0.02, 1, 0.01], RING_BRIGHTNESS: [0, 2, 0.01],
  GLINT_SIZE: [0, 30, 0.5], GLINT_LIFE: [0.1, 3, 0.05], FLAKE_SIZE: [0, 30, 0.5], FLAKE_LIFE: [0.1, 3, 0.05],
  DRAG: [0, 12, 0.1], GRAVITY: [-100, 300, 1],
  SPAWN_FLASH: [0, 120, 1], SPAWN_RING: [0, 160, 1], SPAWN_GLINTS: [0, 40, 1], SPAWN_SPEED: [0, 400, 5], SPAWN_RISE: [0, 200, 1],
  PICKUP_FLASH: [0, 120, 1], PICKUP_RING: [0, 160, 1], PICKUP_GLINTS: [0, 40, 1], PICKUP_FLAKES: [0, 40, 1], PICKUP_SPEED: [0, 500, 5],
});

add('Fire', 'particles.ts', 'FIRE', FIRE, {
  COLOR_HOT: 'color', COLOR_MID: 'color', COLOR_LOW: 'color', COLOR_DYING: 'color', COLOR_ASH: 'color', INTENSITY: intensity, FACET_SHADE: unit,
  ASH_SIZE: [0, 20, 0.5], ASH_LIFE: [0.1, 4, 0.05], ASH_RISE: [0, 200, 1], ASH_DRIFT: [0, 120, 1],
  FLAMES_PER_SECOND: [0, 150, 1], FLAME_WIDTH: [0, 40, 0.5], FLAME_LENGTH: [0, 90, 0.5], FLAME_LIFE: [0.1, 2, 0.01],
  FLAME_RISE: [0, 400, 5], FLAME_FLUTTER: [0, 2, 0.01], BODY_RADIUS: [0, 60, 0.5],
  FRONT_SHARE: unit, FRONT_SCALE: [0, 2, 0.01], DISSOLVE_FROM: unit, IGNITE_FLAMES: [0, 60, 1],
  EMBERS_PER_SECOND: [0, 60, 1], EMBER_SIZE: [0, 12, 0.1], EMBER_LIFE: [0.1, 3, 0.05], EMBER_RISE: [0, 500, 5],
  EMBER_DRIFT: [0, 150, 1], SNUFF_EMBERS: [0, 60, 1],
});
add('Fire', 'vfx.ts', 'FIRE_LIGHT', FIRE_LIGHT, {
  FIRE_LIGHT_COLOR: 'color', FIRE_LIGHT_RADIUS: [0, FIRE_LIGHT_REACH, 1], FIRE_LIGHT_INTENSITY: [0, 8, 0.05], FIRE_LIGHT_FLICKER: unit,
  FIRE_LIGHT_HEIGHT: [0, 100, 1], FIRE_LIGHT_UP: [0, 1, 0.01], FIRE_LIGHT_DOWN: [0, 1.5, 0.01],
});

// Each fear band's values, from its outer edge to its inner edge (fear.ts). The fear preview in
// the Round section shows any point of any band without a Creature.
const FEAR_RANGES: Record<keyof FearLevels, readonly [number, number, number]> = {
  radius: [0, 600, 1], softness: [0, 400, 1], darkness: [0, 0.98, 0.01], desaturation: unit,
  heartRate: [0, 200, 1], heartStrength: [0, 2, 0.01], tendrils: [0, 2, 0.01], aberration: [0, 3, 0.01],
  tvStatic: [0, 3, 0.01], flicker: unit,
  lines: [0, 32, 1], lineLength: [0, 50, 0.05], lineWidth: [0, 10, 0.05], lineWave: [0, 6, 0.05],
  lineWaves: [0, 6, 0.05], lineSpeed: [0, 10, 0.1],
};
for (const [stage, band] of ['UNEASY', 'DANGER', 'IMMEDIATE'].entries()) {
  for (const [key, [min, max, step]] of Object.entries(FEAR_RANGES)) {
    const range = FEAR_STAGES[stage][key as keyof FearLevels];
    for (const [edge, side] of ['outer', 'inner'].entries()) {
      LOOK_CONTROLS.push({
        section: `Fear band: ${band}`, file: 'fear.ts', path: `FEAR_STAGES[${stage}].${key}[${edge}]`,
        label: `${key} ${side}`, object: range as unknown as Values, key: edge, kind: 'number', min, max, step,
      });
    }
  }
}
add('Fear timing', 'fear.ts', 'FEAR_TIMING', FEAR_TIMING, {
  EASE_SECONDS: [0.01, 1, 0.01], STINGER_SECONDS: [0.01, 2, 0.01],
  LUB: unit, DUB: unit, DUB_STRENGTH: [0, 2, 0.01], BEAT_WIDTH: [0.005, 0.3, 0.005],
  ABERRATION_PULSE: [0, 3, 0.01], STINGER_ABERRATION: [0, 3, 0.01], LINE_GROW_SECONDS: [0.01, 1, 0.005],
  FLICKER_INTERVAL: [0.01, 0.5, 0.01], FLICKER_CHANCE: unit, FLICKER_LOW: unit, FLICKER_HIGH: unit,
});
add('Fear picture', 'post.ts', 'FEAR_PASS', FEAR_PASS, {
  PULSE_SQUEEZE: [0, 0.5, 0.01], PULSE_DARKEN: [0, 0.5, 0.01], TENDRIL_REACH: [0, 3, 0.01], TENDRIL_MAX: unit,
  ABERRATION_SHIFT: [0, 0.1, 0.001], ABERRATION_SATURATION: [0, 5, 0.05], ABERRATION_THROUGH_DARK: unit,
  ABERRATION_RING: [1, 6, 0.05],
  STATIC_PIXEL: [1, 8, 1], STATIC_FPS: [1, 60, 1], STATIC_AMOUNT: [0, 0.5, 0.005], STATIC_SCANLINES: unit,
  STATIC_BAND_HEIGHT: [0.01, 0.5, 0.01], STATIC_ROLL_SPEED: [0, 2, 0.01], STATIC_BAND: [1, 5, 0.05],
  LINE_INNER: [0, 60, 0.5], LINE_JITTER: [0, 20, 0.5], LINE_PULSE: [0, 10, 0.1], LINE_LENGTH_JITTER: unit,
  LINE_TIP: [1, 5, 0.05], LINE_EMERGE_FROM: unit, LINE_OUTLINE: [0, 2, 0.01], LINE_OUTLINE_MIN_PX: [0, 3, 0.05],
});
add('Fear picture', 'post.ts', 'FEAR_LINE_COLOR', FEAR_LINE_COLOR, { LINE_COLOR: 'color' });

add('Creature vision', 'vision.ts', 'VISION_COLORS', VISION_COLORS, {
  RAMP_VOID: 'color', RAMP_LOW: 'color', RAMP_MID: 'color', RAMP_HOT: 'color', HAZE_COLOR: 'color', LINE_COLOR: 'color', GLOW_COLOR: 'color',
});
add('Creature vision', 'vision.ts', 'VISION', VISION, {
  EXPOSURE: [0, 6, 0.05], RAMP_GAMMA: [0.2, 1.5, 0.01],
  HAZE_STRENGTH: intensity, HAZE_CURVE: [0.2, 8, 0.1], CANDLES: unit,
  PAINT: [0, 2, 0.01], RIM: intensity, RIM_CURVE: [0.5, 8, 0.1],
  LINE_WIDTH: [0.0005, 0.006, 0.0001], LINE_STRENGTH: unit, JUMP_FROM: [0, 40, 0.5], JUMP_TO: [0, 60, 0.5],
  CREASE_FROM: [0, 10, 0.1], CREASE_TO: [0, 10, 0.1], CREASE_STRENGTH: unit,
  GLOW_RADIUS: [0.001, 0.06, 0.001], GLOW_STRENGTH: intensity,
  SMOULDER: unit, SMOULDER_SIZE: [0.02, 1, 0.01], SMOULDER_SPEED: [0, 2, 0.01], FRAME: [0, 0.5, 0.01],
  HIDE_SECONDS: [0, 3, 0.05], SEEN_SECONDS: [0, 3, 0.05],
});

add('Creature fear ring', 'vision.ts', 'FEAR_RING', FEAR_RING, {
  INNER_STRENGTH: intensity, INNER_CURVE: [0.5, 12, 0.1], OUTER_STRENGTH: intensity, OUTER_CURVE: [0.5, 20, 0.1], OUTER_FADE: [0, 80, 1], FILL: [0, 0.5, 0.005],
  EDGE: [0, 2, 0.01], EDGE_WIDTH: [0.2, 10, 0.1],
  BEATS_PER_MINUTE: [0, 180, 1], BEAT_SWELL: [0, 2, 0.01], WAVE_STRENGTH: [0, 1, 0.01], WAVE_WIDTH: [0.01, 0.5, 0.01],
  FADE_SECONDS: [0, 2, 0.05],
});

add('Bloom', 'post.ts', 'BLOOM', BLOOM, { BLOOM_STRENGTH: [0, 3, 0.01], BLOOM_RADIUS: unit, BLOOM_THRESHOLD: [0, 2, 0.01] });
add('Night grade', 'post.ts', 'GRADE', GRADE, {
  VIGNETTE_START: [0, 2, 0.01], VIGNETTE_END: [0, 3, 0.01], VIGNETTE_STRENGTH: unit,
  SHADOW_DESATURATION: unit, HIGHLIGHT_SATURATION: unit, GRADE_CONTRAST: [0.5, 2, 0.01], GRADE_PIVOT: [0.01, 1, 0.01],
});

add('Characters', 'scene.ts', 'CHARACTERS', CHARACTERS, {
  SELF_COLOR: 'color', TEAMMATE_COLOR: 'color', DOWN_COLOR: 'color',
  WALK_RATE_SPEED: [5, 150, 0.5], MOTION_BLEND_SECONDS: [0.01, 1, 0.01], CREATURE_TURN_SPEED: [0.5, 30, 0.1],
  HUNTER_SHADOW_RADIUS: [0, 40, 0.5], CREATURE_SHADOW_RADIUS: [0, 60, 0.5],
  CREATURE_FADE_IN_SECONDS: [0, 1, 0.01], CREATURE_FADE_OUT_SECONDS: [0, 2, 0.01],
});
addRgb('Characters', 'scene.ts', 'CHARACTERS.CREATURE_TINT', CHARACTERS.CREATURE_TINT, [0, 3, 0.01]);
addRgb('Characters', 'scene.ts', 'CHARACTERS.CREATURE_BURNING_TINT', CHARACTERS.CREATURE_BURNING_TINT, [0, 10, 0.05]);
add('Characters', 'vfx.ts', 'SHADING', SHADING, {
  OUTLINE_WIDTH: [0, 0.01, 0.0001], RIM_WIDTH: [0, 0.02, 0.0001], STAGGER_OUTLINE_COLOR: 'color', STAGGER_OUTLINE_WIDTH: [0, 0.02, 0.0001],
  SHADOW_STRENGTH: unit, DITHER_START: [-1, 1, 0.01], DITHER_WIDTH: [0.01, 2, 0.01],
  BLOB_SHADOW_OPACITY: unit, CREATURE_BLOB_SHADOW_OPACITY: unit,
});

add('Own character', 'own-character.ts', 'OWN', OWN, {
  ZOOM: [0.1, 1, 0.01], FOCUS_HEIGHT: [0, 80, 1], PULL_BACK_SECONDS: [0, 3, 0.05],
  ARROW_SECONDS: [0, 10, 0.1], ARROW_AGAIN_SECONDS: [0, 10, 0.1], ARROW_FADE_SECONDS: [0, 1, 0.01],
  ARROW_SIZE: [10, 120, 1], ARROW_GAP: [0, 60, 1],
  RING_RADIUS: [5, 60, 0.5], RING_WIDTH: [0.5, 10, 0.1], RING_OPACITY: unit,
});

add('Catch cutscene', 'scene.ts', 'CATCH', CATCH, {
  ZOOM: [0.1, 1, 0.01], ZOOM_IN_SECONDS: [0, 1.5, 0.01], ZOOM_OUT_SECONDS: [0, 1.5, 0.01],
});

add('Exorcism cutscene', 'exorcism.ts', 'EXORCISM', EXORCISM, {
  ZOOM: [0.1, 1, 0.01], ZOOM_IN_SECONDS: [0, 3, 0.01], ZOOM_OUT_SECONDS: [0, 3, 0.01], FOCUS_HEIGHT: [0, 80, 1],
  BLEND_SECONDS: [0, 1, 0.01], LIFT: [0, 40, 0.5],
  DISSOLVE_FROM: unit, DISSOLVE_TO: unit, SWELL_FROM: unit, SWELL_TO: unit, DIE_FROM: unit, DIE_TO: unit,
  EARLY_FRONT: unit, FIRE_RATE: [0, 5, 0.05], FIRE_SIZE: [0, 4, 0.05], FIRE_LIGHT: [0, 5, 0.05], DYING_SIZE: unit, ASH_PER_SECOND: [0, 200, 1],
});
addRgb('Exorcism cutscene', 'exorcism.ts', 'EXORCISM.HOT_TINT', EXORCISM.HOT_TINT, [0, 20, 0.1]);

add('View', 'scene.ts', 'VIEW', VIEW, { RENDER_SCALE: [0.25, 2, 0.05], SHOW_PROPS: 'boolean', SHOW_SURFACES: 'boolean' });
