// The unseen Creature's eyes: while it is hidden, its player sees the whole house in blood red, with
// every wall, prop and guest drawn in glowing outline (VFX.creatureVision). One pass over the rendered
// scene (post.ts), in four small steps: the outlines, their glow blurred across then down at a quarter
// of the size, and the picture put together from them and a colour ramp.
import {
  Color, HalfFloatType, LinearMipmapNearestFilter, Matrix4, NoBlending, type PerspectiveCamera, RedFormat, ShaderMaterial, type Texture, Vector2, Vector3,
  type WebGLRenderer, WebGLRenderTarget,
} from 'three';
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
// from their quarter-size mipmap, or the taps would step over such thin lines and leave streaks.
const BLUR_TAPS = 9;
const BLUR_FRAGMENT = /* glsl */ `
uniform sampler2D tLines;
uniform vec2 spread;
varying vec2 vUv;
void main() {
  float total = 0.0;
  float weights = 0.0;
  for (int tap = -${BLUR_TAPS}; tap <= ${BLUR_TAPS}; tap++) {
    float off = 2.5 * float(tap) / float(${BLUR_TAPS});
    float weight = exp(-0.5 * off * off);
    total += weight * textureLod(tLines, vUv + spread * off, 2.0).r;
    weights += weight;
  }
  gl_FragColor = vec4(total / weights, 0.0, 0.0, 1.0);
}`;

const PICTURE_FRAGMENT = /* glsl */ `
uniform sampler2D tDiffuse;
uniform sampler2D tLines;
uniform sampler2D tGlow;
uniform sampler2D tDepth;
uniform mat4 toWorld;
uniform vec2 rise; // the floor's height, and the walls' above it
uniform float aspect;
uniform float time;
uniform float EXPOSURE;
uniform float RAMP_GAMMA;
uniform float HAZE_STRENGTH;
uniform float HAZE_CURVE;
uniform float LINE_STRENGTH;
uniform float GLOW_STRENGTH;
uniform float SMOULDER;
uniform float SMOULDER_SIZE;
uniform float SMOULDER_SPEED;
uniform float FRAME;
uniform vec3 RAMP_VOID;
uniform vec3 RAMP_LOW;
uniform vec3 RAMP_MID;
uniform vec3 RAMP_HOT;
uniform vec3 HAZE_COLOR;
uniform vec3 LINE_COLOR;
uniform vec3 GLOW_COLOR;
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
  vec4 texel = texture2D(tDiffuse, vUv);
  // Nearly even weights: the night is blue, which ordinary luminance would leave almost black.
  float level = pow(max(dot(texel.rgb, vec3(0.36, 0.38, 0.26)), 0.0) * EXPOSURE, RAMP_GAMMA) * 3.0;
  vec3 color = mix(RAMP_VOID, RAMP_LOW, clamp(level, 0.0, 1.0));
  color = mix(color, RAMP_MID, clamp(level - 1.0, 0.0, 1.0));
  color = mix(color, RAMP_HOT, clamp(level - 2.0, 0.0, 1.0));
  vec4 world = toWorld * vec4(2.0 * vec3(vUv, texture2D(tDepth, vUv).r) - 1.0, 1.0);
  color += HAZE_COLOR * HAZE_STRENGTH * pow(clamp((world.y / world.w - rise.x) / rise.y, 0.0, 1.0), HAZE_CURVE);
  vec2 patchAt = vUv * vec2(aspect, 1.0) / SMOULDER_SIZE;
  float drift = time * SMOULDER_SPEED;
  float ember = 0.65 * visionNoise(patchAt + vec2(drift, -0.7 * drift)) + 0.35 * visionNoise(2.3 * patchAt - vec2(0.6 * drift, drift));
  color += GLOW_COLOR * texture2D(tGlow, vUv).r * GLOW_STRENGTH * (1.0 - SMOULDER * ember);
  color = mix(color, max(color, LINE_COLOR), LINE_STRENGTH * texture2D(tLines, vUv).r);
  vec2 inset = min(vUv, 1.0 - vUv) * vec2(aspect, 1.0);
  color = mix(RAMP_VOID, color, smoothstep(0.0, max(FRAME, 1e-4), min(inset.x, inset.y)));
  gl_FragColor = vec4(color, texel.a);
}`;

type Numbers = keyof typeof VISION;
const numbers = (...keys: Numbers[]) => Object.fromEntries(keys.map((key) => [key, { value: VISION[key] as number }]));
const step = (fragmentShader: string, uniforms: ShaderMaterial['uniforms']) => new FullScreenQuad(new ShaderMaterial({
  vertexShader: VERTEX, fragmentShader, uniforms, blending: NoBlending, depthTest: false, depthWrite: false,
}));

// Goes straight after the RenderPass, whose target must have a depth texture.
export class VisionPass extends Pass {
  time = 0;
  private readonly lines = new WebGLRenderTarget(1, 1, {
    format: RedFormat, depthBuffer: false, generateMipmaps: true, minFilter: LinearMipmapNearestFilter,
  });
  private readonly glowAcross = new WebGLRenderTarget(1, 1, { format: RedFormat, type: HalfFloatType, depthBuffer: false });
  private readonly glow = this.glowAcross.clone();
  private readonly edge = step(EDGE_FRAGMENT, {
    tDepth: { value: null as Texture | null }, lens: { value: new Vector3() },
    ...numbers('LINE_WIDTH', 'JUMP_FROM', 'JUMP_TO', 'CREASE_FROM', 'CREASE_TO', 'CREASE_STRENGTH'),
  });
  private readonly blur = step(BLUR_FRAGMENT, { tLines: { value: null as Texture | null }, spread: { value: new Vector2() } });
  private readonly picture = step(PICTURE_FRAGMENT, {
    tDiffuse: { value: null as Texture | null }, tLines: { value: this.lines.texture }, tGlow: { value: this.glow.texture },
    tDepth: { value: null as Texture | null }, toWorld: { value: new Matrix4() }, rise: { value: new Vector2(0, 1) },
    aspect: { value: 1 }, time: { value: 0 },
    ...numbers('EXPOSURE', 'RAMP_GAMMA', 'HAZE_STRENGTH', 'HAZE_CURVE', 'LINE_STRENGTH', 'GLOW_STRENGTH', 'SMOULDER', 'SMOULDER_SIZE', 'SMOULDER_SPEED', 'FRAME'),
    ...Object.fromEntries(Object.keys(VISION_COLORS).map((key) => [key, { value: new Color() }])),
  });

  constructor(private readonly camera: PerspectiveCamera, floorY: number, wallHeight: number) {
    super();
    uniformsOf(this.picture).rise.value.set(floorY, wallHeight);
  }

  override setSize(width: number, height: number): void {
    this.lines.setSize(width, height);
    this.glowAcross.setSize(Math.ceil(width / 4), Math.ceil(height / 4));
    this.glow.setSize(Math.ceil(width / 4), Math.ceil(height / 4));
    uniformsOf(this.picture).aspect.value = width / height;
  }

  override render(renderer: WebGLRenderer, writeBuffer: WebGLRenderTarget, readBuffer: WebGLRenderTarget): void {
    const [edge, blur, picture] = [this.edge, this.blur, this.picture].map(uniformsOf);
    for (const uniforms of [edge, picture]) {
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
    blur.tLines.value = this.lines.texture;
    blur.spread.value.set(VISION.GLOW_RADIUS / picture.aspect.value, 0);
    draw(this.blur, this.glowAcross);
    blur.tLines.value = this.glowAcross.texture;
    blur.spread.value.set(0, VISION.GLOW_RADIUS);
    draw(this.blur, this.glow);
    picture.tDiffuse.value = readBuffer.texture;
    picture.tDepth.value = readBuffer.depthTexture;
    picture.toWorld.value.multiplyMatrices(this.camera.matrixWorld, this.camera.projectionMatrixInverse);
    // Wrapped, so the noise's input stays small over a long evening.
    picture.time.value = this.time % 3600;
    draw(this.picture, this.renderToScreen ? null : writeBuffer);
  }

  override dispose(): void {
    for (const target of [this.lines, this.glowAcross, this.glow]) target.dispose();
    for (const quad of [this.edge, this.blur, this.picture]) {
      (quad.material as ShaderMaterial).dispose();
      quad.dispose();
    }
  }
}

function uniformsOf(quad: FullScreenQuad): ShaderMaterial['uniforms'] {
  return (quad.material as ShaderMaterial).uniforms;
}
