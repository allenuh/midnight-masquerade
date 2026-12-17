// Post-processing over the finished picture. Everything that works on one pixel at a time is one shader
// (the finish), as each full-screen pass costs a weak graphics chip about as much as a whole effect.
// The effects: a soft bloom on the brightest things (the lens glow, the burning Creature, the core of a
// flashlight's pool) and a quiet night grade with a vignette, both switched live by VFX.bloom and VFX.grade (vfx.ts); a Hunter's fear effects
// (fear.ts), which are the proximity warning and so are never switched off; and the Creature's red
// vision (vision.ts).
import {
  Color, DepthTexture, type PerspectiveCamera, RGBFormat, type Scene, ShaderMaterial, type Texture, UnsignedInt101111Type, Vector2,
  type WebGLRenderer, WebGLRenderTarget,
} from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import type { FearFrame } from './fear.js';
import { VFX } from './vfx.js';
import { type FearRing, VisionPass } from './vision.js';

// The look values below are plain objects read every frame, so the debug menu can edit them live;
// the shaders' uniforms carry the same names as the values.
// Bloom: only light brighter than BLOOM_THRESHOLD (linear luminance) blooms, by BLOOM_STRENGTH,
// spread by BLOOM_RADIUS (0..1).
export const BLOOM = { BLOOM_STRENGTH: 0.09, BLOOM_RADIUS: 0.5, BLOOM_THRESHOLD: 0.85 };
// Grade, in linear light. The vignette darkens from VIGNETTE_START to VIGNETTE_END (distance
// from the centre, 1 at the middle of each edge) by up to VIGNETTE_STRENGTH. Shadows lose
// SHADOW_DESATURATION of their colour, the way colour fades in the dark, and lit colours gain
// HIGHLIGHT_SATURATION. GRADE_CONTRAST bends brightness around GRADE_PIVOT.
// Every step scales the three channels together or moves them toward or away from their own
// grey, so an exactly grey pixel stays grey: the browser tests find the Creature by its neutral
// charcoal. The cool shadows and warm light come from the lights themselves (scene.ts).
export const GRADE = {
  VIGNETTE_START: 1.34,
  VIGNETTE_END: 2.58,
  VIGNETTE_STRENGTH: 0.29,
  SHADOW_DESATURATION: 0.05,
  HIGHLIGHT_SATURATION: 0.05,
  GRADE_CONTRAST: 1,
  GRADE_PIVOT: 0.18,
};

// A uniform per value of `values`, named after it.
const uniformsOf = (values: Record<string, number>) =>
  Object.fromEntries(Object.entries(values).map(([key, value]) => [key, { value }]));

// The picture at `at` with its bloom added and graded.
const GRADE_GLSL = /* glsl */ `
uniform sampler2D tDiffuse;
uniform sampler2D tBloom;
uniform float bloomOn;
uniform float gradeOn;
${Object.keys(GRADE).map((key) => `uniform float ${key};`).join('\n')}
vec3 gradedAt(vec2 at) {
  vec3 color = max(textureLod(tDiffuse, at, 0.0).rgb, vec3(0.0));
  if (bloomOn > 0.0) color += textureLod(tBloom, at, 0.0).rgb;
  if (gradeOn <= 0.0) return color;
  float luma = dot(color, vec3(0.2126, 0.7152, 0.0722));
  // Saturation: less in the dark, a little more where it is lit.
  float lit = smoothstep(0.02, 0.4, luma);
  float saturation = mix(1.0 - SHADOW_DESATURATION, 1.0 + HIGHLIGHT_SATURATION, lit);
  color = max(mix(vec3(luma), color, saturation), vec3(0.0));
  // Contrast on brightness only, as one factor on all three channels.
  if (GRADE_CONTRAST != 1.0) {
    float graded = GRADE_PIVOT * pow(max(luma, 1e-5) / GRADE_PIVOT, GRADE_CONTRAST);
    color *= graded / max(luma, 1e-5);
  }
  // Vignette: an ellipse following the arena's shape.
  float edge = smoothstep(VIGNETTE_START, VIGNETTE_END, length((at - 0.5) * 2.0));
  return color * (1.0 - VIGNETTE_STRENGTH * edge);
}`;

// The fear effects around the viewer's own Hunter (values from fear.ts). Distances are world
// units: `scale` converts them to screen heights, and `focus` is the Hunter on screen (UV). The
// darkness starts `radius` from the Hunter and reaches `darkness` `softness` further out, its edge
// broken by drifting ink (`tendrils`) and pulled in by the heartbeat (`pulse`). Colour drains,
// mostly far from the Hunter, and with `aberration` splits in a ring from about half the clear
// radius to ABERRATION_RING softness-widths beyond it: each tap is drained first and the split
// after, so its red and blue fringes keep their colour, and the fringes are saturated and shown
// through the darkness at the edge of the clear area, while the far map stays dark. `tvStatic`
// lays black-and-white TV static over the whole screen: snow, faint scanlines and a band of
// stronger snow rolling down it.
// Darkening, draining and the static treat the three channels alike, so a grey pixel stays grey
// (the browser tests find the Creature by its neutral charcoal); the split only colours edges,
// and inside a flat patch its fringe is zero. The snow is symmetric around zero and clamped at
// black, so on a dark area half its blocks stay black and it never forms a solid grey patch.
// How far the heartbeat pulls the darkness in, and darkens it, at a full thump; how wide the
// tendrils waver (a share of the softness, but never more than TENDRIL_MAX of the clear radius,
// so the middle of the clear area stays clear); the colour split's reach (screen share per unit
// of `aberration`), how much its fringes are saturated, and how much of the darkness they show
// through. The static: snow in STATIC_PIXEL-pixel blocks re-rolled STATIC_FPS times a second
// (so it flickers like a TV set rather than shimmering every frame), at STATIC_AMOUNT of the
// screen's brightness range (added in perceptual, roughly gamma-encoded, light: in linear light
// even faint snow on black reads as bright grey); every third row darkened by STATIC_SCANLINES; and a band
// STATIC_BAND_HEIGHT of the screen tall rolling down it every 1 / STATIC_ROLL_SPEED seconds,
// where the snow is STATIC_BAND times stronger.
// The comic panic lines (values from fear.ts), around `lineFocus`, the middle of the Hunter's
// model on screen. Each stroke has a fixed direction, so strokes never move round: stroke k points
// at the base-2 van der Corput fraction of k of a turn (0, 1/2, 1/4, 3/4, 1/8, ...), so the first 8
// are spread evenly and every later one lands halfway between two existing ones (12 fills every
// other gap, 16 all of them). When the band adds strokes they all grow out together from
// LINE_EMERGE_FROM of the way to where they start (and shrink back there together when it drops).
// Each starts LINE_INNER world units
// out (just clear of the model) plus up to LINE_JITTER, is pushed out by LINE_PULSE at each
// heartbeat, and varies its length by up to LINE_LENGTH_JITTER either way. Its centreline is a
// zigzag of straight segments meeting at sharp corners, and it narrows in straight lines to sharp
// points over the last 1 / LINE_TIP of its length at each end. Dark purple LINE_COLOR ink, edged
// in black LINE_OUTLINE of its half-width (never under LINE_OUTLINE_MIN_PX screen pixels), so a
// thin stroke keeps its colour; both edges are anti-aliased across one pixel centred on the edge.
// Drawn after the darkening (so they stay visible in it) and before the static. LINE_SLOTS is the
// most strokes the shader can draw.
export const FEAR_PASS = {
  PULSE_SQUEEZE: 0.12,
  PULSE_DARKEN: 0.08,
  TENDRIL_REACH: 0.9,
  TENDRIL_MAX: 0.5,
  ABERRATION_SHIFT: 0.02,
  ABERRATION_SATURATION: 1.8,
  ABERRATION_THROUGH_DARK: 0.5,
  ABERRATION_RING: 2.5,
  STATIC_PIXEL: 2,
  STATIC_FPS: 24,
  STATIC_AMOUNT: 0.14,
  STATIC_SCANLINES: 0.12,
  STATIC_BAND_HEIGHT: 0.12,
  STATIC_ROLL_SPEED: 0.25,
  STATIC_BAND: 1.8,
  LINE_INNER: 18,
  LINE_JITTER: 3,
  LINE_PULSE: 2,
  LINE_LENGTH_JITTER: 0.2,
  LINE_TIP: 1.5,
  LINE_EMERGE_FROM: 0.7,
  LINE_OUTLINE: 0.45,
  LINE_OUTLINE_MIN_PX: 0.75,
};
export const FEAR_LINE_COLOR = { LINE_COLOR: '#4f2d66' };
const LINE_SLOTS = 32;

// The finish: bloom, grade, fear and the canvas's colour space. Each part of the fear is skipped wherever
// it could change nothing: in a band that does not use it, and outside the ring it reaches. The values ease
// toward 0 without ever quite getting there (fear.ts), so each stops where it is too small to see.
const FINISH_SHADER = {
  uniforms: {
    tDiffuse: { value: null }, tBloom: { value: null as Texture | null }, bloomOn: { value: 0 }, gradeOn: { value: 0 }, fearOn: { value: 0 },
    ...uniformsOf(GRADE), focus: { value: new Vector2(0.5, 0.5) }, aspect: { value: 1 }, scale: { value: 0.002 },
    radius: { value: 600 }, softness: { value: 300 }, darkness: { value: 0 }, desaturation: { value: 0 },
    tendrils: { value: 0 }, aberration: { value: 0 }, tvStatic: { value: 0 }, pulse: { value: 0 }, time: { value: 0 },
    lineFocus: { value: new Vector2(0.5, 0.5) }, pixels: { value: 600 }, lineColor: { value: new Color(FEAR_LINE_COLOR.LINE_COLOR) },
    lines: { value: 0 }, linesSettled: { value: 0 }, lineEmerge: { value: 0 }, lineLength: { value: 0 }, lineWidth: { value: 0 }, lineWave: { value: 0 }, lineWaves: { value: 0 },
    linePhase: { value: 0 },
    ...uniformsOf(FEAR_PASS),
  },
  vertexShader: /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`,
  fragmentShader: /* glsl */ `
${GRADE_GLSL}
uniform float fearOn;
${Object.keys(FEAR_PASS).map((key) => `uniform float ${key};`).join('\n')}
uniform vec2 focus;
uniform float aspect;
uniform float scale;
uniform float radius;
uniform float softness;
uniform float darkness;
uniform float desaturation;
uniform float tendrils;
uniform float aberration;
uniform float tvStatic;
uniform vec2 lineFocus;
uniform float pixels;
uniform vec3 lineColor;
uniform float lines;
uniform float linesSettled;
uniform float lineEmerge;
uniform float lineLength;
uniform float lineWidth;
uniform float lineWave;
uniform float lineWaves;
uniform float linePhase;
uniform float pulse;
uniform float time;
varying vec2 vUv;
float fearHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float fearNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(fearHash(i), fearHash(i + vec2(1.0, 0.0)), f.x), mix(fearHash(i + vec2(0.0, 1.0)), fearHash(i + vec2(1.0, 1.0)), f.x), f.y);
}
float fearFbm(vec2 p) {
  float value = 0.0;
  float amplitude = 0.5;
  for (int octave = 0; octave < 4; octave++) {
    value += amplitude * fearNoise(p);
    p *= 2.03;
    amplitude *= 0.5;
  }
  return value;
}
// The direction of panic stroke k, in turns: k's binary digits mirrored about the point.
float fearCorput(int k) {
  float turn = 0.0;
  float digit = 0.5;
  for (int bit = 0; bit < 5; bit++) {
    if (((k >> bit) & 1) == 1) turn += digit;
    digit *= 0.5;
  }
  return turn;
}
// The panic lines at this pixel: (ink, black edge) coverage, 0..1 each.
vec2 fearLines() {
  if (lines <= 0.0) return vec2(0.0);
  vec2 offset = (vUv - lineFocus) * vec2(aspect, 1.0) / scale;
  float r = length(offset);
  float start = LINE_INNER + LINE_PULSE * pulse;
  float reach = start + LINE_JITTER + lineLength * (1.0 + LINE_LENGTH_JITTER) + lineWave;
  if (r > reach) return vec2(0.0);
  float pixel = 1.0 / (pixels * scale);
  float theta = atan(offset.y, offset.x);
  vec2 ink = vec2(0.0);
  for (int k = 0; k < ${LINE_SLOTS}; k++) {
    if (float(k) >= lines) break;
    float seed = fearHash(vec2(float(k), 3.7));
    // Growing out: the strokes the band just added (or removed) all together, from most of the way
    // out rather than from the centre.
    float emerge = float(k) < linesSettled ? 1.0 : smoothstep(0.0, 1.0, lineEmerge);
    if (emerge < 0.01) continue;
    float delta = theta - fearCorput(k) * 6.2831853 - 0.4;
    delta = atan(sin(delta), cos(delta));
    if (abs(delta) > 1.2) continue;
    float strokeStart = (start + seed * LINE_JITTER) * mix(LINE_EMERGE_FROM, 1.0, emerge);
    float strokeLength = lineLength * emerge * (1.0 + LINE_LENGTH_JITTER * (2.0 * fearHash(vec2(float(k), 9.1)) - 1.0));
    float along = (r * cos(delta) - strokeStart) / strokeLength;
    if (along < 0.0 || along > 1.0) continue;
    float wave = lineWave * (4.0 * abs(fract(lineWaves * along - linePhase + seed) - 0.5) - 1.0);
    float side = abs(r * sin(delta) - wave);
    float halfWidth = 0.5 * lineWidth * min(1.0, (1.0 - abs(2.0 * along - 1.0)) * LINE_TIP);
    float outer = halfWidth + max(halfWidth * LINE_OUTLINE, LINE_OUTLINE_MIN_PX * pixel);
    float core = 1.0 - smoothstep(halfWidth - 0.5 * pixel, halfWidth + 0.5 * pixel, side);
    float edge = 1.0 - smoothstep(outer - 0.5 * pixel, outer + 0.5 * pixel, side);
    ink = max(ink, vec2(core, edge));
  }
  return ink;
}
vec3 fearDrain(vec3 color, float amount) {
  return mix(color, vec3(dot(color, vec3(0.2126, 0.7152, 0.0722))), amount);
}
vec3 feared() {
  vec2 offset = (vUv - focus) * vec2(aspect, 1.0);
  float distance = length(offset) / scale;
  // Tendrils: the edge wavers like ink, by direction from the Hunter (no seam) and drifting.
  float reach = tendrils * min(softness * TENDRIL_REACH, radius * TENDRIL_MAX);
  float edge = distance;
  float inner = radius * (1.0 - PULSE_SQUEEZE * pulse);
  // They move the edge by half their reach at most, so further off it is all clear or all dark.
  if (reach > 0.05 && distance > inner - 0.5 * reach && distance < inner + softness + 0.5 * reach) {
    vec2 around = offset / max(length(offset), 1e-4);
    edge += reach * (fearFbm(around * 2.2 + vec2(time * 0.21, -time * 0.17) + distance * 0.006) - 0.5);
  }
  float dark = darkness * smoothstep(inner, inner + softness, edge);
  float far = smoothstep(inner * 0.6, inner + softness, distance);
  dark = min(0.98, dark + PULSE_DARKEN * pulse * far);
  // Drain each tap, then split: red from one side, blue from the other, green from the centre.
  float split = smoothstep(inner * 0.5, inner + softness * 0.6, distance)
    * (1.0 - smoothstep(inner + softness, inner + softness * ABERRATION_RING, distance));
  vec2 shift = (vUv - focus) * aberration * ABERRATION_SHIFT * split;
  float drain = desaturation * (0.35 + 0.65 * far);
  vec3 centre = fearDrain(gradedAt(vUv), drain);
  vec3 color = centre * (1.0 - dark);
  if (aberration * ABERRATION_SHIFT * split > 1e-4) {
    vec3 fringe = vec3(fearDrain(gradedAt(vUv + shift), drain).r, centre.g, fearDrain(gradedAt(vUv - shift), drain).b) - centre;
    color += fringe * ABERRATION_SATURATION * (1.0 - dark * ABERRATION_THROUGH_DARK);
  }
  // Panic lines: the black edge, then the pale core over it.
  vec2 ink = fearLines();
  color = mix(color, vec3(0.0), ink.y);
  color = mix(color, lineColor, ink.x);
  // TV static: scanlines, then snow, stronger inside the rolling band. The frame number is wrapped
  // so the hash's input stays small and its pattern never degrades over a long match.
  if (tvStatic < 2e-3) return max(color, vec3(0.0));
  float row = mod(floor(gl_FragCoord.y / STATIC_PIXEL), 3.0);
  color *= 1.0 - STATIC_SCANLINES * tvStatic * step(row, 0.5);
  float frame = mod(floor(time * STATIC_FPS), 251.0);
  float snow = fearHash(floor(gl_FragCoord.xy / STATIC_PIXEL) + vec2(frame * 13.1, frame * 7.7)) - 0.5;
  float roll = fract(vUv.y + time * STATIC_ROLL_SPEED);
  float band = 1.0 + (STATIC_BAND - 1.0) * smoothstep(0.0, (STATIC_BAND_HEIGHT / 2.0), roll)
    * (1.0 - smoothstep((STATIC_BAND_HEIGHT / 2.0), STATIC_BAND_HEIGHT, roll));
  vec3 perceived = sqrt(max(color, vec3(0.0))) + snow * tvStatic * STATIC_AMOUNT * band;
  return perceived * max(perceived, vec3(0.0));
}
void main() {
  gl_FragColor = vec4(fearOn > 0.0 ? feared() : gradedAt(vUv), 1.0);
  #include <colorspace_fragment>
}`,
};

// three.js's bloom without the work that never shows: it leaves its light in a texture for the finish to
// add, rather than drawing it over the whole picture, and clears nothing it is about to cover. It also
// starts from a quarter of the picture's width rather than half: at this strength nobody can tell.
class BloomPass extends UnrealBloomPass {
  private readonly quad = new FullScreenQuad();

  constructor() {
    super(new Vector2(MIN_SIZE, MIN_SIZE), BLOOM.BLOOM_STRENGTH, BLOOM.BLOOM_RADIUS, BLOOM.BLOOM_THRESHOLD);
    for (const { texture } of [this.renderTargetBright, ...this.renderTargetsHorizontal, ...this.renderTargetsVertical]) {
      texture.format = RGBFormat;
      texture.type = UnsignedInt101111Type;
    }
  }

  override setSize(width: number, height: number): void {
    super.setSize(width / 2, height / 2);
  }

  get light(): Texture {
    return this.renderTargetsHorizontal[0].texture;
  }

  override render(renderer: WebGLRenderer, _writeBuffer: WebGLRenderTarget, readBuffer: WebGLRenderTarget): void {
    const draw = (material: ShaderMaterial, target: WebGLRenderTarget) => {
      this.quad.material = material;
      renderer.setRenderTarget(target);
      this.quad.render(renderer);
    };
    const bright = this.materialHighPassFilter;
    bright.uniforms.tDiffuse.value = readBuffer.texture;
    bright.uniforms.luminosityThreshold.value = this.threshold;
    const autoClear = renderer.autoClear;
    renderer.autoClear = false;
    draw(bright, this.renderTargetBright);
    let from = this.renderTargetBright;
    for (const [mip, blur] of this.separableBlurMaterials.entries()) {
      blur.uniforms.colorTexture.value = from.texture;
      blur.uniforms.direction.value = ACROSS;
      draw(blur, this.renderTargetsHorizontal[mip]);
      blur.uniforms.colorTexture.value = this.renderTargetsHorizontal[mip].texture;
      blur.uniforms.direction.value = DOWN;
      draw(blur, this.renderTargetsVertical[mip]);
      from = this.renderTargetsVertical[mip];
    }
    this.compositeMaterial.uniforms.bloomStrength.value = this.strength;
    this.compositeMaterial.uniforms.bloomRadius.value = this.radius;
    draw(this.compositeMaterial, this.renderTargetsHorizontal[0]);
    renderer.autoClear = autoClear;
  }

  override dispose(): void {
    super.dispose();
    this.quad.dispose();
  }
}
const ACROSS = new Vector2(1, 0);
const DOWN = new Vector2(0, 1);

// The smallest size the composer is given: the bloom halves its target five times, and a
// zero-sized target is an incomplete framebuffer. The arena is 1 px across before layout.
const MIN_SIZE = 64;

// Where the fear effects are centred: the viewer's own Hunter on screen (UV, origin bottom left)
// and screen heights per world unit there.
export type FearFocus = { x: number; y: number; scale: number; lineX: number; lineY: number };

export type Post = {
  render: () => void; warmUp: () => void; setFear: (frame: FearFrame, focus: FearFocus, time: number) => void;
  // `blend` is how far the red vision has risen over the ordinary picture: 0 is off, 1 is all red.
  setVision: (blend: number, time: number, ring: FearRing | null) => void;
  setSize: (width: number, height: number) => void; dispose: () => void;
};

// The composer renders the scene into a float target (so bright light can exceed 1 for the bloom; three
// small floats in 32 bits, as memory is what a graphics chip without its own runs out of first), then
// blooms. The finish adds that, grades it, lays the fear over it and converts it to the canvas's colour
// space, as rendering straight to it did. With bloom and grade off, no fear and no vision, it renders
// straight to the canvas. The game has no anti-aliasing anywhere, on purpose: hard edges suit its look.
export function createPost(renderer: WebGLRenderer, scene: Scene, camera: PerspectiveCamera, floorY: number, wallHeight: number): Post {
  const target = new WebGLRenderTarget(MIN_SIZE, MIN_SIZE, {
    format: RGBFormat, type: UnsignedInt101111Type, depthTexture: new DepthTexture(MIN_SIZE, MIN_SIZE),
  });
  const composer = new EffectComposer(renderer, target);
  composer.addPass(new RenderPass(scene, camera));
  const vision = new VisionPass(camera, floorY, wallHeight);
  vision.enabled = false;
  composer.addPass(vision);
  const bloom = new BloomPass();
  composer.addPass(bloom);
  const finish = new ShaderPass(FINISH_SHADER);
  finish.uniforms.tBloom.value = bloom.light;
  composer.addPass(finish);
  let afraid = false;

  // The look values, which the debug menu may have edited since the last frame.
  function syncLook(): void {
    bloom.strength = BLOOM.BLOOM_STRENGTH;
    bloom.radius = BLOOM.BLOOM_RADIUS;
    bloom.threshold = BLOOM.BLOOM_THRESHOLD;
    for (const [key, value] of Object.entries(GRADE)) finish.uniforms[key].value = value;
    for (const [key, value] of Object.entries(FEAR_PASS)) finish.uniforms[key].value = value;
    finish.uniforms.lineColor.value.set(FEAR_LINE_COLOR.LINE_COLOR);
  }

  return {
    render() {
      syncLook();
      if (!VFX.bloom && !VFX.grade && !afraid && !vision.enabled) {
        renderer.setRenderTarget(null);
        renderer.render(scene, camera);
        return;
      }
      bloom.enabled = VFX.bloom;
      finish.uniforms.bloomOn.value = VFX.bloom ? 1 : 0;
      finish.uniforms.gradeOn.value = VFX.grade ? 1 : 0;
      finish.uniforms.fearOn.value = afraid ? 1 : 0;
      composer.render();
    },
    // One frame through every pass, so that all their shaders are compiled (scene.ts). The next
    // render() and setFear() put back what is really on.
    warmUp() {
      syncLook();
      bloom.enabled = vision.enabled = true;
      composer.render();
      vision.enabled = false;
    },
    setFear(frame, focus, time) {
      afraid = frame.active;
      const { uniforms } = finish;
      uniforms.focus.value.set(focus.x, focus.y);
      uniforms.lineFocus.value.set(focus.lineX, focus.lineY);
      uniforms.scale.value = focus.scale;
      uniforms.time.value = time;
      for (const key of ['radius', 'softness', 'darkness', 'desaturation', 'tendrils', 'aberration', 'tvStatic', 'pulse',
        'lines', 'linesSettled', 'lineEmerge', 'lineLength', 'lineWidth', 'lineWave', 'lineWaves', 'linePhase'] as const) {
        uniforms[key].value = frame[key];
      }
    },
    setVision(blend, time, ring) {
      vision.enabled = blend > 0;
      vision.blend = blend;
      vision.time = time;
      vision.ring = ring;
    },
    setSize(width, height) {
      composer.setPixelRatio(renderer.getPixelRatio());
      composer.setSize(Math.max(width, MIN_SIZE), Math.max(height, MIN_SIZE));
      finish.uniforms.aspect.value = width / height;
      finish.uniforms.pixels.value = Math.max(height, MIN_SIZE) * renderer.getPixelRatio();
    },
    dispose() {
      vision.dispose();
      bloom.dispose();
      finish.dispose();
      composer.dispose();
    },
  };
}
