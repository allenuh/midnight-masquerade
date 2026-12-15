// The mask picker's portrait: the Hunter in the chosen mask, turned by dragging (or with the arrow
// keys). It has a small WebGL canvas of its own, made once and kept for the page, and draws only when
// something changed: at most once per screen refresh while it is dragged or gliding to a stop, and
// not at all while it rests.
//
// It is drawn like the masks' still pictures (art/render_masks.py): flat colours, the same outline,
// no perspective, and the same framing and opening angle. So the still of a mask whose model is not
// ready stands in for it, and the model takes over without a jump.
import {
  BackSide, BufferGeometry, DoubleSide, Group, MathUtils, Mesh, MeshBasicMaterial, MeshStandardMaterial, type Object3D,
  OrthographicCamera, Scene, Vector3, WebGLRenderer,
} from 'three';
import { mergeGeometries, mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { MaskId } from '../shared/masks.js';

// What art/render_masks.py works out for the stills, in the Hunter model's units: the height and the
// width of the picture, and the height of the point it looks at. The stills' angles: yaw 0 faces the
// Hunter, 90 its left side; pitch is how far the camera looks down.
const FRAME = { HEIGHT: 1.0942, WIDTH: 0.8953, TARGET_Y: 1.2897, YAW: 38, PITCH: 6 };
// The stills' outline. Theirs is added in each part's own units, so it thins with the part's scale: full
// on a mask, barely there on the Hunter's head. Parts scaled below OUTLINE_MIN_SCALE go without, their
// line too thin for the screen's pixels to draw unbroken.
const OUTLINE = 0.0055;
const OUTLINE_MIN_SCALE = 0.3;
// The rim of the guest's colour outside it, as wide on every part.
const RIM = 0.018;
const HUNTER_COLOR = '#dddfdb';
// Degrees: a drag across the whole portrait, how far it tilts, and one press of an arrow key.
const TURN_PER_WIDTH = 200;
const PITCH_MIN = -20;
const PITCH_MAX = 40;
const KEY_STEP = 8;
// Letting go mid-drag glides on, slowing by a factor of e every GLIDE_SECONDS until it is slower than
// GLIDE_STOP degrees a second. Its speed is the drag's over the last GLIDE_SAMPLE_MS, so a drag held
// still before letting go stays where it is.
const GLIDE_SECONDS = 0.28;
const GLIDE_STOP = 4;
const GLIDE_MAX = 720;
const GLIDE_SAMPLE_MS = 80;

export type MaskPreview = {
  // Builds a mask's portrait from its loaded model and draws it once where nobody sees it, so its
  // shaders are compiled and its texture is uploaded before it is wanted.
  prepare(mask: MaskId, model: Object3D): void;
  // Shows `mask` now, or its still picture until its model has loaded, rimmed in `rim`. (The still's rim
  // is style.css's.)
  show(mask: MaskId, rim: string): void;
  // Back to the opening angle, measured afresh. Call once the portrait is on the page.
  open(): void;
  close(): void;
  // Whether it is being dragged or gliding: no time for other work.
  readonly moving: boolean;
};

// Every part of a model that is drawn (not its outline hulls, which have materials of their own), with
// its geometry in the model's space.
type Part = { geometry: BufferGeometry; material: MeshStandardMaterial; scale: number };
function parts(model: Object3D): Part[] {
  model.updateWorldMatrix(true, true);
  const found: Part[] = [];
  model.traverse((object) => {
    if (object instanceof Mesh && object.material instanceof MeshStandardMaterial) {
      found.push({
        geometry: (object.geometry as BufferGeometry).clone().applyMatrix4(object.matrixWorld),
        material: object.material,
        scale: Math.cbrt(Math.abs(object.matrixWorld.determinant())),
      });
    }
  });
  return found;
}

// A part's outline: its surface welded, pushed out by `width` along its smoothed normals and drawn
// from behind, so only the rim round the silhouette shows.
function hullOf(geometry: BufferGeometry, width: number): BufferGeometry {
  const bare = new BufferGeometry().setAttribute('position', geometry.getAttribute('position')).setIndex(geometry.getIndex());
  const hull = mergeVertices(bare);
  hull.computeVertexNormals();
  const position = hull.getAttribute('position');
  const normal = hull.getAttribute('normal');
  // A mirrored part is wound inside out, so its computed normals point inward. The file's own always
  // point outward: where most faces disagree with them, the part is turned round.
  const index = hull.getIndex()!;
  const sourceIndex = geometry.getIndex()!;
  const sourceNormal = geometry.getAttribute('normal');
  const a = new Vector3();
  const b = new Vector3();
  let agreement = 0;
  if (index.count === sourceIndex.count) {
    for (let corner = 0; corner < index.count; corner += 1) {
      a.fromBufferAttribute(normal, index.getX(corner));
      agreement += Math.sign(a.dot(b.fromBufferAttribute(sourceNormal, sourceIndex.getX(corner))));
    }
  }
  const side = agreement < 0 ? -1 : 1;
  for (let vertex = 0; vertex < position.count; vertex += 1) {
    a.fromBufferAttribute(position, vertex).addScaledVector(b.fromBufferAttribute(normal, vertex), width * side);
    position.setXYZ(vertex, a.x, a.y, a.z);
  }
  if (side < 0) {
    for (let corner = 0; corner < index.count; corner += 3) {
      const second = index.getX(corner + 1);
      index.setX(corner + 1, index.getX(corner + 2));
      index.setX(corner + 2, second);
    }
  }
  hull.deleteAttribute('normal');
  return hull;
}

// `stage` is the portrait's frame, which takes the drag; it has the class `modelled` while the canvas
// shows the chosen mask. `load` fetches a model (scene.ts keeps each for the page).
export function createMaskPreview(
  stage: HTMLElement, canvas: HTMLCanvasElement, hunter: Object3D, load: (mask: MaskId) => Promise<Object3D>,
): MaskPreview {
  let renderer: WebGLRenderer;
  try {
    renderer = new WebGLRenderer({ canvas, alpha: true, antialias: true });
  } catch {
    // No WebGL: the stills, which do not turn.
    return { prepare() {}, show() {}, open() {}, close() {}, moving: false };
  }
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const scene = new Scene();
  const camera = new OrthographicCamera(-1, 1, 1, -1, 0.1, 20);
  const target = new Vector3(0, FRAME.TARGET_Y, 0);
  const outline = new MeshBasicMaterial({ color: '#000000', side: BackSide });
  // Drawn first and leaving no depth, so everything else covers it and only the silhouette's edge shows.
  const rim = new MeshBasicMaterial({ side: BackSide, depthWrite: false });

  // The whole model in as few draws as it has pictures: one for all its plain parts, one for each
  // textured part, one for all the outlines and one for the rim.
  function portrait(model: Object3D): Group {
    const group = new Group();
    const plain: BufferGeometry[] = [];
    const hulls: BufferGeometry[] = [];
    const rims: BufferGeometry[] = [];
    for (const { geometry, material, scale } of parts(model)) {
      if (scale >= OUTLINE_MIN_SCALE) hulls.push(hullOf(geometry, OUTLINE * scale));
      rims.push(hullOf(geometry, RIM));
      if (material.emissiveMap) {
        group.add(new Mesh(geometry, new MeshBasicMaterial({ map: material.emissiveMap, side: DoubleSide })));
      } else {
        plain.push(new BufferGeometry().setAttribute('position', geometry.getAttribute('position')).setIndex(geometry.getIndex()));
      }
    }
    if (plain.length > 0) group.add(new Mesh(mergeGeometries(plain), new MeshBasicMaterial({ color: HUNTER_COLOR, side: DoubleSide })));
    group.add(new Mesh(mergeGeometries(hulls), outline));
    const rimMesh = new Mesh(mergeGeometries(rims), rim);
    rimMesh.renderOrder = -1;
    group.add(rimMesh);
    return group;
  }
  scene.add(portrait(hunter));

  const masks = new Map<MaskId, Group>();
  let shown: Group | null = null;
  let wanted: MaskId | null = null;
  let opened = false;
  let yaw = FRAME.YAW;
  let pitch = FRAME.PITCH;

  function put(group: Group | null): void {
    if (shown) scene.remove(shown);
    if (group) scene.add(group);
    shown = group;
  }

  // Sized to the screen's own pixels: the portrait sits on the stage, which is scaled to the window.
  function fit(): void {
    const stageScale = Number(document.documentElement.style.getPropertyValue('--stage-scale')) || 1;
    const scale = stageScale * Math.min(window.devicePixelRatio, 2);
    const width = Math.round(canvas.clientWidth * scale);
    const height = Math.round(canvas.clientHeight * scale);
    if (width === 0 || height === 0) return;
    if (canvas.width !== width || canvas.height !== height) renderer.setSize(width, height, false);
    // The still's picture fitted inside the portrait (object-fit: contain), standing on its foot.
    const pixelsPerUnit = Math.min(width / FRAME.WIDTH, height / FRAME.HEIGHT);
    camera.right = width / pixelsPerUnit / 2;
    camera.left = -camera.right;
    camera.bottom = -FRAME.HEIGHT / 2;
    camera.top = camera.bottom + height / pixelsPerUnit;
    camera.updateProjectionMatrix();
  }

  function draw(): void {
    const turn = MathUtils.degToRad(yaw);
    const tilt = MathUtils.degToRad(pitch);
    camera.position.set(Math.sin(turn) * Math.cos(tilt), Math.sin(tilt), Math.cos(turn) * Math.cos(tilt)).multiplyScalar(6).add(target);
    camera.lookAt(target);
    renderer.render(scene, camera);
  }

  // The next frame, if one is due: asked for by any change, however many come before it.
  let frame = 0;
  let glide: { yaw: number; pitch: number; at: number } | null = null;
  let drag: { pointer: number; x: number; y: number; width: number; samples: { at: number; x: number; y: number }[] } | null = null;

  function request(): void {
    if (frame === 0 && opened) frame = window.requestAnimationFrame(step);
  }
  function step(now: number): void {
    frame = 0;
    if (glide) {
      const seconds = Math.min(Math.max(now - glide.at, 0) / 1000, 0.05);
      glide.at = now;
      turnBy(glide.yaw * seconds, glide.pitch * seconds);
      const slow = Math.exp(-seconds / GLIDE_SECONDS);
      glide.yaw *= slow;
      glide.pitch *= slow;
      if (Math.hypot(glide.yaw, glide.pitch) < GLIDE_STOP) rest();
      else request();
    }
    if (shown) draw();
  }
  function turnBy(yawStep: number, pitchStep: number): void {
    yaw = MathUtils.euclideanModulo(yaw + yawStep + 180, 360) - 180;
    pitch = MathUtils.clamp(pitch + pitchStep, PITCH_MIN, PITCH_MAX);
  }
  function rest(): void {
    glide = null;
    stage.setAttribute('aria-valuenow', String(Math.round(yaw)));
  }

  // Drawn at once, in the same task as the still is hidden, so no frame shows neither.
  function reveal(group: Group): void {
    put(group);
    draw();
    stage.classList.add('modelled');
  }

  function prepare(mask: MaskId, model: Object3D): void {
    let group = masks.get(mask);
    if (group) return;
    group = portrait(model);
    masks.set(mask, group);
    const before = shown;
    put(group);
    draw();
    put(before);
    // Drawn over in the same task, so an open portrait never shows the other mask.
    if (opened && before) draw();
  }

  stage.addEventListener('pointerdown', (event) => {
    if (event.button !== 0 || drag) return;
    stage.setPointerCapture(event.pointerId);
    stage.classList.add('dragging', 'turned');
    glide = null;
    drag = { pointer: event.pointerId, x: event.clientX, y: event.clientY, width: stage.getBoundingClientRect().width, samples: [] };
  });
  // However often the mouse reports, this only notes where it is; `step` draws the latest.
  stage.addEventListener('pointermove', (event) => {
    if (!drag || event.pointerId !== drag.pointer) return;
    const degrees = TURN_PER_WIDTH / drag.width;
    turnBy((drag.x - event.clientX) * degrees, (event.clientY - drag.y) * degrees);
    drag.x = event.clientX;
    drag.y = event.clientY;
    const { samples } = drag;
    samples.push({ at: event.timeStamp, x: event.clientX, y: event.clientY });
    while (event.timeStamp - samples[0].at > GLIDE_SAMPLE_MS) samples.shift();
    request();
  });
  function release(event: PointerEvent): void {
    if (!drag || event.pointerId !== drag.pointer) return;
    const { samples, width } = drag;
    drag = null;
    stage.classList.remove('dragging');
    const recent = samples.filter((sample) => event.timeStamp - sample.at <= GLIDE_SAMPLE_MS);
    rest();
    if (event.type !== 'pointerup' || reducedMotion.matches || recent.length < 2) return;
    const first = recent[0];
    const last = recent[recent.length - 1];
    const perSecond = (TURN_PER_WIDTH / width) * (1000 / Math.max(event.timeStamp - first.at, 1));
    const speed = (pixels: number) => MathUtils.clamp(pixels * perSecond, -GLIDE_MAX, GLIDE_MAX);
    glide = { yaw: speed(first.x - last.x), pitch: speed(last.y - first.y), at: performance.now() };
    request();
  }
  stage.addEventListener('pointerup', release);
  stage.addEventListener('pointercancel', release);
  stage.addEventListener('keydown', (event) => {
    const turns: Record<string, readonly [number, number]> = {
      ArrowLeft: [KEY_STEP, 0], ArrowRight: [-KEY_STEP, 0], ArrowUp: [0, -KEY_STEP], ArrowDown: [0, KEY_STEP],
    };
    const by = turns[event.key];
    if (!by) return;
    event.preventDefault();
    turnBy(by[0], by[1]);
    stage.classList.add('turned');
    rest();
    request();
  });
  window.addEventListener('resize', () => {
    if (!opened) return;
    fit();
    if (shown) draw();
  });
  // The driver took the canvas away (a sleeping laptop, a crash): the still until it is back.
  canvas.addEventListener('webglcontextlost', () => stage.classList.remove('modelled'));
  canvas.addEventListener('webglcontextrestored', () => {
    if (shown) reveal(shown);
  });

  stage.tabIndex = 0;
  stage.setAttribute('role', 'slider');
  stage.setAttribute('aria-valuemin', '-180');
  stage.setAttribute('aria-valuemax', '180');
  rest();

  return {
    prepare,
    show(mask, rimColour) {
      wanted = mask;
      const before = rim.color.getHex();
      const recoloured = rim.color.set(rimColour).getHex() !== before;
      const group = masks.get(mask);
      if (group) {
        if (recoloured || shown !== group || !stage.classList.contains('modelled')) reveal(group);
        return;
      }
      stage.classList.remove('modelled');
      put(null);
      load(mask).then((model) => {
        prepare(mask, model);
        if (opened && wanted === mask) reveal(masks.get(mask)!);
      }, () => {});
    },
    open() {
      opened = true;
      glide = null;
      yaw = FRAME.YAW;
      pitch = FRAME.PITCH;
      rest();
      fit();
      if (shown) draw();
    },
    close() {
      opened = false;
      glide = drag = null;
      stage.classList.remove('dragging');
      window.cancelAnimationFrame(frame);
      frame = 0;
    },
    get moving() {
      return drag !== null || glide !== null;
    },
  };
}
