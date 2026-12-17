// The unseen Creature's eyes: while it is hidden, its player sees the whole house in blood red, with
// every wall, prop and guest drawn in glowing outline (VFX.creatureVision). One pass over the rendered
// scene (post.ts), in five small steps: the outlines, those shrunk to a quarter of the size, their glow
// blurred across then down at that size, and the picture put together from them and a colour ramp. Only
// the first and last touch every pixel, so whatever is soft enough is worked out in between.
import {
  Color, HalfFloatType, Matrix4, NoBlending, type PerspectiveCamera, RedFormat, RGFormat, ShaderMaterial, type Texture, Vector2, Vector3,
  type WebGLRenderer, WebGLRenderTarget,
} from 'three';
import { FEAR_TIMING } from './fear.js';
import { FullScreenQuad, Pass } from 'three/examples/jsm/postprocessing/Pass.js';

// Read every frame, so the debug menu can edit them live; the uniforms carry the same names.
// - The ramp: how bright a pixel is (in any colour, times EXPOSURE, bent by RAMP_GAMMA: lower lifts the
//   dark) picks its colour, from RAMP_VOID in the dark through RAMP_LOW (at 1/3) and RAMP_MID (at 2/3)
//   to RAMP_HOT. Only flashlights, flames and batteries get near RAMP_HOT, so light is what stands out.
// - HAZE_COLOR is added by height, HAZE_STRENGTH of it at the top of the walls and none on the floor
//   (bent by HAZE_CURVE), so walls stand apart from floors whatever they are made of.
// - CANDLES is how much of the candles' light is left, so that they never pass for a flashlight.
// - The Creature itself is a hollow shade: PAINT of its own paint, and a rim RIM bright where its body
//   turns away from the view, thinner the higher RIM_CURVE.
// - The outlines come from the depth buffer, not from colour, so carpets and wallpaper draw none. On a
//   flat surface depth runs in a straight line across the screen, so its bend (a second difference, taken
//   on four axes LINE_WIDTH of the view height apart) is zero on every floor and wall whatever its angle.
//   A jump of JUMP_FROM to JUMP_TO world units is a silhouette and draws a full line; a fold where two
//   surfaces meet (CREASE_FROM to CREASE_TO, as a slope) draws one CREASE_STRENGTH as bright.
// - The glow round the lines spreads over GLOW_RADIUS of the view height, GLOW_STRENGTH bright. It
//   smoulders: patches SMOULDER_SIZE of the view height across dim by up to SMOULDER, drifting at
//   SMOULDER_SPEED.
// - FRAME: the picture sinks into RAMP_VOID over this share of the view height at its edges, so it meets the
//   letterbox without a seam.
// - The vision rises over HIDE_SECONDS once the Creature is unseen, and clears over SEEN_SECONDS once it is
//   seen (scene.ts): clearing is the warning, so it is the quicker.
export const VISION = {
  EXPOSURE: 1.1,
  RAMP_GAMMA: 0.5,
  HAZE_STRENGTH: 1,
  HAZE_CURVE: 2,
  CANDLES: 0.4,
  PAINT: 0.35,
  RIM: 0.9,
  RIM_CURVE: 2,
  LINE_WIDTH: 0.0014,
  LINE_STRENGTH: 0.9,
  JUMP_FROM: 4,
  JUMP_TO: 12,
  CREASE_FROM: 1.2,
  CREASE_TO: 3,
  CREASE_STRENGTH: 0.45,
  GLOW_RADIUS: 0.014,
  GLOW_STRENGTH: 0.9,
  SMOULDER: 0.45,
  SMOULDER_SIZE: 0.22,
  SMOULDER_SPEED: 0.25,
  FRAME: 0.1,
  HIDE_SECONDS: 0.7,
  SEEN_SECONDS: 0.35,
};
export const VISION_COLORS = {
  RAMP_VOID: '#070103',
  RAMP_LOW: '#3a0711',
  RAMP_MID: '#a3142a',
  RAMP_HOT: '#ffe9d6',
  HAZE_COLOR: '#3d0813',
  LINE_COLOR: '#ff4a4a',
  GLOW_COLOR: '#e0122c',
};

// The fear ring: how far the Creature's dread reaches, from the room's own IMMEDIATE range (its inner edge)
// to its UNEASY range (its outer edge), as the server measures them: between centres, through walls. A guest
// between the two feels the Creature near, one inside the clear middle feels it upon them. DANGER has no edge
// of its own here.
// - It is brightest at its edges and clears toward its middle, like a fresnel: INNER_STRENGTH and
//   OUTER_STRENGTH, thinner the higher INNER_CURVE and OUTER_CURVE, over an even FILL. The inner edge is sharp,
//   with a thin hot line EDGE bright and EDGE_WIDTH world units wide. The outer one fades away over
//   OUTER_FADE world units either side of the range itself.
// - A heartbeat, BEATS_PER_MINUTE: each lub-dub brightens the ring by up to BEAT_SWELL and sends a wave
//   WAVE_STRENGTH bright and WAVE_WIDTH of the ring wide from the inner edge to the outer.
// - It comes and goes over FADE_SECONDS.
export const FEAR_RING = {
  INNER_STRENGTH: 0.55,
  INNER_CURVE: 4.8,
  OUTER_STRENGTH: 0.28,
  OUTER_CURVE: 6,
  OUTER_FADE: 8,
  FILL: 0.035,
  EDGE: 0.6,
  EDGE_WIDTH: 1.6,
  BEATS_PER_MINUTE: 48,
  BEAT_SWELL: 0.35,
  WAVE_STRENGTH: 0.12,
  WAVE_WIDTH: 0.09,
  FADE_SECONDS: 0.4,
};
// Where the ring is this frame: the Creature's place on the ground, the height distances are measured at, and
// the two ranges. Null while no guest can feel it.
export type FearRing = { x: number; y: number; z: number; inner: number; outer: number };

const VERTEX = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}`;

const EDGE_FRAGMENT = /* glsl */ `
uniform sampler2D tDepth;
uniform vec3 lens; // near, far, the view's height at distance 1
uniform float LINE_WIDTH;
uniform float JUMP_FROM;
uniform float JUMP_TO;
uniform float CREASE_FROM;
uniform float CREASE_TO;
uniform float CREASE_STRENGTH;
ivec2 last;
float depthAt(ivec2 at) { return texelFetch(tDepth, clamp(at, ivec2(0), last), 0).r; }
void main() {
  ivec2 size = textureSize(tDepth, 0);
  last = size - 1;
  ivec2 at = ivec2(gl_FragCoord.xy);
  int straight = max(1, int(LINE_WIDTH * float(size.y) + 0.5));
  int slanted = max(1, int(LINE_WIDTH * float(size.y) * 0.7071 + 0.5));
  float middle = depthAt(at);
  float nearest = middle;
  float bend = 0.0;
  for (int axis = 0; axis < 4; axis++) {
    ivec2 by = axis == 0 ? ivec2(straight, 0) : axis == 1 ? ivec2(0, straight) : axis == 2 ? ivec2(slanted) : ivec2(slanted, -slanted);
    float a = depthAt(at + by);
    float b = depthAt(at - by);
    nearest = min(nearest, min(a, b));
    bend = max(bend, abs(a + b - 2.0 * middle));
  }
  // From the depth buffer's units to the world's, at the nearest surface here.
  float away = lens.x * lens.y / (lens.y - nearest * (lens.y - lens.x));
  float jump = bend * away * away * (lens.y - lens.x) / (lens.x * lens.y);
  float apart = float(straight) * away * lens.z / float(size.y);
  float line = max(smoothstep(JUMP_FROM, JUMP_TO, jump), CREASE_STRENGTH * smoothstep(CREASE_FROM, CREASE_TO, jump / apart));
  gl_FragColor = vec4(line, 0.0, 0.0, 1.0);
}`;

// Half the blur's taps, spread over 2.5 standard deviations (GLOW_RADIUS) each way. The outlines are read
// shrunk to a quarter of the size, each pixel the average of the 16 it covers, or the taps would step over
// such thin lines and leave streaks. The step down also carries the smoulder in its green channel: its
// patches are far bigger than a pixel, so a quarter of the size is plenty.
const SHRINK_FRAGMENT = /* glsl */ `
uniform sampler2D tLines;
varying vec2 vUv;
void main() {
  vec2 off = 1.0 / vec2(textureSize(tLines, 0));
  gl_FragColor = vec4(0.25 * (texture2D(tLines, vUv + off * vec2(-1.0, -1.0)).r + texture2D(tLines, vUv + off * vec2(1.0, -1.0)).r
    + texture2D(tLines, vUv + off * vec2(-1.0, 1.0)).r + texture2D(tLines, vUv + off).r), 0.0, 0.0, 1.0);
}`;
const BLUR_TAPS = 9;
const BLUR_FRAGMENT = /* glsl */ `
uniform sampler2D tLines;
uniform vec2 spread;
uniform float smoulders; // 1 on the last step
uniform float aspect;
uniform float time;
uniform float SMOULDER_SIZE;
uniform float SMOULDER_SPEED;
varying vec2 vUv;
float visionHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float visionNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(visionHash(i), visionHash(i + vec2(1.0, 0.0)), f.x),
    mix(visionHash(i + vec2(0.0, 1.0)), visionHash(i + vec2(1.0, 1.0)), f.x), f.y);
}
void main() {
  float total = 0.0;
  float weights = 0.0;
  for (int tap = -${BLUR_TAPS}; tap <= ${BLUR_TAPS}; tap++) {
    float off = 2.5 * float(tap) / float(${BLUR_TAPS});
    float weight = exp(-0.5 * off * off);
    total += weight * textureLod(tLines, vUv + spread * off, 0.0).r;
    weights += weight;
  }
  float ember = 0.0;
  if (smoulders > 0.0) {
    vec2 patchAt = vUv * vec2(aspect, 1.0) / SMOULDER_SIZE;
    float drift = time * SMOULDER_SPEED;
    ember = 0.65 * visionNoise(patchAt + vec2(drift, -0.7 * drift)) + 0.35 * visionNoise(2.3 * patchAt - vec2(0.6 * drift, drift));
  }
  gl_FragColor = vec4(total / weights, ember, 0.0, 1.0);
}`;

// Where each pixel's line of sight starts and ends in the world, before the division by w: both run in
// straight lines across the screen, so the corners' are enough.
const PICTURE_VERTEX = /* glsl */ `
uniform mat4 toWorld;
varying vec2 vUv;
varying vec4 vNear;
varying vec4 vFar;
void main() {
  vUv = uv;
  vNear = toWorld * vec4(position.xy, -1.0, 1.0);
  vFar = toWorld * vec4(position.xy, 1.0, 1.0);
  gl_Position = vec4(position.xy, 0.0, 1.0);
}`;

const PICTURE_FRAGMENT = /* glsl */ `
uniform sampler2D tDiffuse;
uniform sampler2D tLines;
uniform sampler2D tGlow;
uniform sampler2D tDepth;
varying vec4 vNear;
varying vec4 vFar;
uniform vec2 rise; // the floor's height, and the walls' above it
uniform float aspect;
uniform float blend; // how far the vision has risen over the ordinary picture
uniform float EXPOSURE;
uniform float RAMP_GAMMA;
uniform float HAZE_STRENGTH;
uniform float HAZE_CURVE;
uniform float LINE_STRENGTH;
uniform float GLOW_STRENGTH;
uniform float SMOULDER;
uniform float FRAME;
uniform vec3 RAMP_VOID;
uniform vec3 RAMP_LOW;
uniform vec3 RAMP_MID;
uniform vec3 RAMP_HOT;
uniform vec3 HAZE_COLOR;
uniform vec3 LINE_COLOR;
uniform vec3 GLOW_COLOR;
uniform vec3 ringAt;
uniform vec3 ringReach; // inner, outer, how far faded in
uniform vec2 ringBeat; // how hard the heart thumps now, and how far through the beat it is
${Object.keys(FEAR_RING).map((key) => `uniform float ${key};`).join('\n')}
varying vec2 vUv;
// The fear ring's light at this pixel: (the glow, the hot line on its inner edge).
vec2 fearRing() {
  if (ringReach.z <= 0.0) return vec2(0.0);
  // Where this pixel's line of sight crosses the height distances are measured at. Walls do not bend the ring,
  // as they do not stop the dread.
  vec3 from = vNear.xyz / vNear.w;
  vec3 to = vFar.xyz / vFar.w;
  float reach = distance(mix(from.xz, to.xz, (ringAt.y - from.y) / (to.y - from.y)), ringAt.xz);
  float inner = ringReach.x;
  float outer = max(ringReach.y, inner + 1e-3);
  float across = (reach - inner) / (outer - inner);
  float soft = max(fwidth(reach), 1e-4);
  // Past both edges there is nothing to draw.
  if (reach > outer + max(OUTER_FADE, soft) || reach < inner - max(soft, 4.0 * EDGE_WIDTH)) return vec2(0.0);
  float inside = smoothstep(-soft, soft, reach - inner)
    * smoothstep(-max(OUTER_FADE, soft), max(OUTER_FADE, soft), outer - reach);
  float near = pow(clamp(1.0 - across, 0.0, 1.0), INNER_CURVE);
  float far = pow(clamp(across, 0.0, 1.0), OUTER_CURVE);
  float wave = exp(-pow((across - ringBeat.y) / max(WAVE_WIDTH, 1e-3), 2.0)) * (1.0 - ringBeat.y);
  float glow = inside * (FILL + (INNER_STRENGTH * near + OUTER_STRENGTH * far) * (1.0 + BEAT_SWELL * ringBeat.x)
    + WAVE_STRENGTH * wave);
  float hot = EDGE * exp(-pow((reach - inner) / EDGE_WIDTH, 2.0));
  return vec2(glow, hot * (1.0 + BEAT_SWELL * ringBeat.x)) * ringReach.z;
}
void main() {
  vec4 texel = texture2D(tDiffuse, vUv);
  // Nearly even weights: the night is blue, which ordinary luminance would leave almost black.
  float level = pow(max(dot(texel.rgb, vec3(0.36, 0.38, 0.26)), 0.0) * EXPOSURE, RAMP_GAMMA) * 3.0;
  vec3 color = mix(RAMP_VOID, RAMP_LOW, clamp(level, 0.0, 1.0));
  color = mix(color, RAMP_MID, clamp(level - 1.0, 0.0, 1.0));
  color = mix(color, RAMP_HOT, clamp(level - 2.0, 0.0, 1.0));
  vec4 world = mix(vNear, vFar, texture2D(tDepth, vUv).r);
  color += HAZE_COLOR * HAZE_STRENGTH * pow(clamp((world.y / world.w - rise.x) / rise.y, 0.0, 1.0), HAZE_CURVE);
  vec2 glow = texture2D(tGlow, vUv).rg;
  float ember = glow.g;
  color += GLOW_COLOR * glow.r * GLOW_STRENGTH * (1.0 - SMOULDER * ember);
  vec2 ring = fearRing();
  color += GLOW_COLOR * ring.x * (1.0 - 0.5 * SMOULDER * ember) + LINE_COLOR * ring.y * 0.5;
  color = mix(color, max(color, LINE_COLOR), LINE_STRENGTH * texture2D(tLines, vUv).r);
  vec2 inset = min(vUv, 1.0 - vUv) * vec2(aspect, 1.0);
  color = mix(RAMP_VOID, color, smoothstep(0.0, max(FRAME, 1e-4), min(inset.x, inset.y)));
  // Mixed as square roots, close to how the eye sees brightness: in linear light the bright outlines would
  // all but appear at the first step and the dark rooms only at the last.
  color = mix(sqrt(max(texel.rgb, vec3(0.0))), sqrt(max(color, vec3(0.0))), blend);
  gl_FragColor = vec4(color * color, texel.a);
}`;

type Numbers = keyof typeof VISION;
const numbers = (...keys: Numbers[]) => Object.fromEntries(keys.map((key) => [key, { value: VISION[key] as number }]));
const step = (fragmentShader: string, uniforms: ShaderMaterial['uniforms'], vertexShader = VERTEX) => new FullScreenQuad(new ShaderMaterial({
  vertexShader, fragmentShader, uniforms, blending: NoBlending, depthTest: false, depthWrite: false,
}));

// Goes straight after the RenderPass, whose target must have a depth texture.
export class VisionPass extends Pass {
  time = 0;
  blend = 1;
  ring: FearRing | null = null;
  private lastTime = 0;
  private readonly lines = new WebGLRenderTarget(1, 1, { format: RedFormat, depthBuffer: false });
  private readonly glowAcross = new WebGLRenderTarget(1, 1, { format: RedFormat, type: HalfFloatType, depthBuffer: false });
  private readonly glow = new WebGLRenderTarget(1, 1, { format: RGFormat, type: HalfFloatType, depthBuffer: false });
  private readonly small = this.glowAcross.clone();
  private readonly edge = step(EDGE_FRAGMENT, {
    tDepth: { value: null as Texture | null }, lens: { value: new Vector3() },
    ...numbers('LINE_WIDTH', 'JUMP_FROM', 'JUMP_TO', 'CREASE_FROM', 'CREASE_TO', 'CREASE_STRENGTH'),
  });
  private readonly shrink = step(SHRINK_FRAGMENT, { tLines: { value: this.lines.texture } });
  private readonly blur = step(BLUR_FRAGMENT, {
    tLines: { value: null as Texture | null }, spread: { value: new Vector2() }, smoulders: { value: 0 }, aspect: { value: 1 }, time: { value: 0 },
    ...numbers('SMOULDER_SIZE', 'SMOULDER_SPEED'),
  });
  private readonly picture = step(PICTURE_FRAGMENT, {
    tDiffuse: { value: null as Texture | null }, tLines: { value: this.lines.texture }, tGlow: { value: this.glow.texture },
    tDepth: { value: null as Texture | null }, toWorld: { value: new Matrix4() }, rise: { value: new Vector2(0, 1) },
    aspect: { value: 1 }, blend: { value: 1 },
    ringAt: { value: new Vector3() }, ringReach: { value: new Vector3() }, ringBeat: { value: new Vector2() },
    ...Object.fromEntries(Object.entries(FEAR_RING).map(([key, value]) => [key, { value }])),
    ...numbers('EXPOSURE', 'RAMP_GAMMA', 'HAZE_STRENGTH', 'HAZE_CURVE', 'LINE_STRENGTH', 'GLOW_STRENGTH', 'SMOULDER', 'FRAME'),
    ...Object.fromEntries(Object.keys(VISION_COLORS).map((key) => [key, { value: new Color() }])),
  }, PICTURE_VERTEX);

  constructor(private readonly camera: PerspectiveCamera, floorY: number, wallHeight: number) {
    super();
    uniformsOf(this.picture).rise.value.set(floorY, wallHeight);
  }

  override setSize(width: number, height: number): void {
    this.lines.setSize(width, height);
    for (const target of [this.small, this.glowAcross, this.glow]) target.setSize(Math.ceil(width / 4), Math.ceil(height / 4));
    uniformsOf(this.picture).aspect.value = uniformsOf(this.blur).aspect.value = width / height;
  }

  override render(renderer: WebGLRenderer, writeBuffer: WebGLRenderTarget, readBuffer: WebGLRenderTarget): void {
    const [edge, blur, picture] = [this.edge, this.blur, this.picture].map(uniformsOf);
    for (const uniforms of [edge, blur, picture]) {
      for (const [key, value] of Object.entries(VISION)) if (key in uniforms) uniforms[key].value = value;
    }
    for (const [key, value] of Object.entries(VISION_COLORS)) picture[key].value.set(value);
    const draw = (quad: FullScreenQuad, target: WebGLRenderTarget | null) => {
      renderer.setRenderTarget(target);
      quad.render(renderer);
    };
    const { near, far, fov } = this.camera;
    edge.tDepth.value = readBuffer.depthTexture;
    edge.lens.value.set(near, far, 2 * Math.tan((fov * Math.PI) / 360));
    draw(this.edge, this.lines);
    draw(this.shrink, this.small);
    blur.tLines.value = this.small.texture;
    blur.smoulders.value = 0;
    blur.spread.value.set(VISION.GLOW_RADIUS / picture.aspect.value, 0);
    draw(this.blur, this.glowAcross);
    blur.tLines.value = this.glowAcross.texture;
    blur.spread.value.set(0, VISION.GLOW_RADIUS);
    blur.smoulders.value = 1;
    // Wrapped, so the noise's input stays small over a long evening.
    blur.time.value = this.time % 3600;
    draw(this.blur, this.glow);
    picture.tDiffuse.value = readBuffer.texture;
    picture.tDepth.value = readBuffer.depthTexture;
    picture.toWorld.value.multiplyMatrices(this.camera.matrixWorld, this.camera.projectionMatrixInverse);
    this.syncRing(picture);
    picture.blend.value = this.blend;
    draw(this.picture, this.renderToScreen ? null : writeBuffer);
  }

  // The ring keeps its last place while it fades out.
  private syncRing(uniforms: ShaderMaterial['uniforms']): void {
    for (const [key, value] of Object.entries(FEAR_RING)) uniforms[key].value = value;
    const reach = uniforms.ringReach.value as Vector3;
    const eased = Math.max(0, this.time - this.lastTime) / Math.max(FEAR_RING.FADE_SECONDS, 1e-3);
    this.lastTime = this.time;
    if (this.ring) {
      const { x, y, z, inner, outer } = this.ring;
      uniforms.ringAt.value.set(x, y, z);
      reach.set(inner, outer, Math.min(1, reach.z + eased));
    } else reach.z = Math.max(0, reach.z - eased);
    // The same lub-dub the guests hear (fear.ts).
    const { LUB, DUB, DUB_STRENGTH, BEAT_WIDTH } = FEAR_TIMING;
    const beat = (this.time * FEAR_RING.BEATS_PER_MINUTE / 60) % 1;
    const thump = (centre: number) => Math.exp(-(((beat - centre) / BEAT_WIDTH) ** 2));
    uniforms.ringBeat.value.set(thump(LUB) + DUB_STRENGTH * thump(DUB), beat);
  }

  override dispose(): void {
    for (const target of [this.lines, this.small, this.glowAcross, this.glow]) target.dispose();
    for (const quad of [this.edge, this.shrink, this.blur, this.picture]) {
      (quad.material as ShaderMaterial).dispose();
      quad.dispose();
    }
  }
}

function uniformsOf(quad: FullScreenQuad): ShaderMaterial['uniforms'] {
  return (quad.material as ShaderMaterial).uniforms;
}
