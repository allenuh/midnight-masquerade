// The map's props (src/shared/map/props.ts) as three.js objects: every model in the catalogue is
// loaded once per page, and each scene clones the ones its map places, where props.ts places
// them. Wood, cloth and candle holders are lit like the floors and walls, by the night's light,
// the flashlights and the candles (vfx.ts). Flames keep the file's unlit material, so they glow.
// Nothing here ever moves, so each scene bakes its props into one mesh per material: a furnished map's
// hundreds of parts would otherwise be a draw call each, every frame.
import {
  BufferAttribute, BufferGeometry, CircleGeometry, Group, InstancedMesh, type Material, Matrix4, MeshLambertMaterial, MeshStandardMaterial, Mesh,
  type Object3D, type Quaternion, Vector3,
} from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { PROP_IDS, type PropId } from '../shared/map/schema.js';
import { PROP_SPECS, propPlacements, wallPropPlacements } from '../shared/map/props.js';
import { lightOccluders, type World } from '../shared/map/world.js';
import { wallDistance } from '../shared/raycast.js';
import { PROP_RENDER_ORDER } from './surface-meshes.js';
import {
  CANDLE_LIGHT, CANDLE_LIGHT_REACH, CANDLE_LIGHT_RAYS, CANDLE_LIGHT_UNIFORMS, MAX_CANDLE_LIGHTS, VFX,
  createHaloMaterial, flashlitPropShader, setCandleLightLists,
} from './vfx.js';

const MODEL_URLS = import.meta.glob<string>('./assets/*.glb', { query: '?url', import: 'default', eager: true });
// The flames, read every frame. A flame's light swings by up to LIGHT_FLICKER either way, from two waves
// at FLICKER_RATES (per second) so it never settles into a visible beat. Each candle's halo is a camera-facing disc HALO_RADIUS across its flames' middle, drawn after the
// opaque meshes like the battery halos (scene.ts).
const FLICKER_RATES = [7.3, 17.9];
export const CANDLE_FLAMES = { LIGHT_FLICKER: 0.06, HALO_RADIUS: 2 };
const HALO_RENDER_ORDER = 1;
// A candle's light is cast from no higher than this below the wall tops, so one standing high
// (a candelabra on a table, or on crates) never shines over a wall.
const LIGHT_BELOW_WALL_TOP = 1;

// One model per prop, shared by every scene: a map change removes its clones but never these.
export type PropModels = ReadonlyMap<PropId, Object3D>;

export async function loadPropModels(): Promise<PropModels> {
  const loader = new GLTFLoader();
  const lit = new Map<MeshStandardMaterial, MeshLambertMaterial>();
  const models = await Promise.all(PROP_IDS.map(async (id) => {
    const asset = PROP_SPECS[id].asset;
    const url = MODEL_URLS[`./assets/${asset}.glb`];
    if (!url) throw new Error(`${asset}.glb is missing from src/client/assets/`);
    const { scene } = await loader.loadAsync(url);
    scene.traverse((part) => {
      if (!(part instanceof Mesh) || !(part.material instanceof MeshStandardMaterial)) return;
      const source = part.material;
      if (!lit.has(source)) {
        const material = new MeshLambertMaterial({ name: source.name, map: source.map, color: source.color, side: source.side });
        material.onBeforeCompile = flashlitPropShader;
        lit.set(source, material);
      }
      part.material = lit.get(source)!;
    });
    return [id, scene] as const;
  }));
  return new Map(models);
}

// The flicker of one flame, from -1 to 1.
function flicker(seconds: number, phase: number): number {
  return FLICKER_RATES.reduce((sum, rate, i) => sum + Math.sin(seconds * rate + phase * (i + 1)), 0) / FLICKER_RATES.length;
}

// One part of a placed model as plain numbers in world space, ready to be merged with the others of its
// material. A mirrored part's triangles are turned round, as three.js would do for it when drawing.
function bakedPart(mesh: Mesh): BufferGeometry {
  const source: BufferGeometry = mesh.geometry;
  const baked = new BufferGeometry();
  for (const name of ['position', 'normal', 'uv']) {
    const from = source.getAttribute(name);
    if (!from) continue;
    const size = from.itemSize;
    const numbers = new Float32Array(from.count * size);
    for (let vertex = 0; vertex < from.count; vertex++) {
      for (let axis = 0; axis < size; axis++) numbers[vertex * size + axis] = from.getComponent(vertex, axis);
    }
    baked.setAttribute(name, new BufferAttribute(numbers, size));
  }
  const count = source.getAttribute('position').count;
  const index = source.getIndex() ? Array.from(source.getIndex()!.array) : Array.from({ length: count }, (_, vertex) => vertex);
  if (mesh.matrixWorld.determinant() < 0) {
    for (let corner = 0; corner < index.length; corner += 3) [index[corner + 1], index[corner + 2]] = [index[corner + 2], index[corner + 1]];
  }
  baked.setIndex(index);
  return baked.applyMatrix4(mesh.matrixWorld);
}

// A scene's props: `update` flickers the candles' light, and `dispose` takes them out of the scene and
// frees what was baked for it (the models' materials are shared). `facing` is the
// camera's turn, which the halos copy.
export function buildProps(world: World, models: PropModels, facing: Quaternion) {
  const group = new Group();
  // Each flame's place in the flicker.
  const flames: number[] = [];
  // One halo per flame, at its `_light_<i>` point (build_candles.py), and one light per candle, in the
  // middle of its flames and flickering with the first: every pixel near a candle pays for each light, and
  // two flames a hand apart light a room as one does. A candle's brightness grows with the square root of
  // its flames, so three together are brighter than one but not three times as bright.
  const haloPoints: Vector3[] = [];
  const lights: { position: Vector3; flame: number; strength: number }[] = [];
  const parts = new Map<Material, BufferGeometry[]>();
  const haloGeometry = new CircleGeometry(1, 16);
  const haloMaterial = createHaloMaterial(CANDLE_LIGHT.CANDLE_LIGHT_COLOR, CANDLE_LIGHT.CANDLE_HALO_INTENSITY);
  for (const placement of [...propPlacements(world.map), ...wallPropPlacements(world.map)]) {
    const model = models.get(placement.type)!.clone();
    model.position.set(placement.position.x, placement.position.y, placement.position.z);
    model.rotation.y = placement.rotation;
    model.updateMatrixWorld(true);
    // Flames and light points by their number.
    const ownFlames = new Map<string, number>();
    const points = new Map<string, Vector3>();
    model.traverse((part) => {
      const [, kind, number] = /_(flame|light)_(\d+)$/.exec(part.name) ?? [];
      if (kind === 'flame') {
        ownFlames.set(number, flames.length);
        flames.push(Math.random() * 2 * Math.PI);
      } else if (kind === 'light') {
        points.set(number, part.getWorldPosition(new Vector3()));
      }
      if (part instanceof Mesh) {
        const material = part.material as Material;
        if (!parts.has(material)) parts.set(material, []);
        parts.get(material)!.push(bakedPart(part));
      }
    });
    if (points.size > 0) {
      const [first] = points.keys();
      const middle = new Vector3();
      for (const position of points.values()) middle.addScaledVector(position, 1 / points.size);
      haloPoints.push(...points.values());
      lights.push({ position: middle, flame: ownFlames.get(first) ?? -1, strength: Math.sqrt(points.size) });
    }
  }
  const baked = [...parts].map(([material, geometries]) => {
    const geometry = mergeGeometries(geometries);
    for (const part of geometries) part.dispose();
    const mesh = new Mesh(geometry, material);
    mesh.renderOrder = PROP_RENDER_ORDER;
    group.add(mesh);
    return geometry;
  });
  // Every candle's halo in one draw, placed again only when the debug menu changes their size.
  const halos = new InstancedMesh(haloGeometry, haloMaterial, Math.max(haloPoints.length, 1));
  halos.count = haloPoints.length;
  halos.renderOrder = HALO_RENDER_ORDER;
  halos.frustumCulled = false;
  group.add(halos);
  let haloRadius = -1;
  function placeHalos(): void {
    if (haloRadius === CANDLE_FLAMES.HALO_RADIUS) return;
    haloRadius = CANDLE_FLAMES.HALO_RADIUS;
    const scale = new Vector3().setScalar(haloRadius);
    const matrix = new Matrix4();
    for (const [index, position] of haloPoints.entries()) halos.setMatrixAt(index, matrix.compose(position, facing, scale));
    halos.instanceMatrix.needsUpdate = true;
  }

  // The first MAX_CANDLE_LIGHTS candles light their surroundings (vfx.ts). They never move, so
  // their rays are measured once, against the walls and the props taller than their flames, out to
  // the largest radius the light may be given.
  if (lights.length > MAX_CANDLE_LIGHTS) {
    console.warn(`This map has ${lights.length} candle lights; only the first ${MAX_CANDLE_LIGHTS} light their surroundings (MAX_CANDLE_LIGHTS in vfx.ts).`);
  }
  const slots = CANDLE_LIGHT_UNIFORMS.candleLights.value;
  for (const slot of slots) slot.set(0, 0, 0, 0);
  const reachData = CANDLE_LIGHT_UNIFORMS.candleLightReach.value.image.data as Float32Array;
  const occluders = lightOccluders(world);
  for (const [index, { position }] of lights.slice(0, MAX_CANDLE_LIGHTS).entries()) {
    const origin = { x: position.x, y: Math.min(position.y, world.floorY + world.wallHeight - LIGHT_BELOW_WALL_TOP), z: position.z };
    for (let ray = 0; ray < CANDLE_LIGHT_RAYS; ray++) {
      const angle = (2 * Math.PI * ray) / CANDLE_LIGHT_RAYS;
      const direction = { x: Math.cos(angle), y: 0, z: Math.sin(angle) };
      reachData[index * CANDLE_LIGHT_RAYS + ray] = wallDistance(origin, direction, CANDLE_LIGHT_REACH, occluders);
    }
  }
  CANDLE_LIGHT_UNIFORMS.candleLightReach.value.needsUpdate = true;
  // Which of those lights each tile looks at, redone only if the debug menu changes their radius.
  const litPositions = lights.slice(0, MAX_CANDLE_LIGHTS).map(({ position }) => position);
  let listedRadius = -1;

  function update(seconds: number): void {
    const radius = Math.min(CANDLE_LIGHT.CANDLE_LIGHT_RADIUS, CANDLE_LIGHT_REACH);
    if (radius !== listedRadius) {
      listedRadius = radius;
      setCandleLightLists(litPositions, world.map.width, world.map.height, radius);
    }
    haloMaterial.uniforms.haloColor.value.set(CANDLE_LIGHT.CANDLE_LIGHT_COLOR);
    haloMaterial.uniforms.haloIntensity.value = CANDLE_LIGHT.CANDLE_HALO_INTENSITY;
    halos.visible = VFX.candleLight;
    placeHalos();
    const waves = flames.map((phase) => flicker(seconds, phase));
    for (const [index, light] of lights.entries()) {
      if (index >= MAX_CANDLE_LIGHTS) break;
      const wave = waves[light.flame] ?? 0;
      const brightness = VFX.candleLight ? light.strength * (1 + CANDLE_FLAMES.LIGHT_FLICKER * wave) : 0;
      slots[index].set(light.position.x, light.position.y, light.position.z, brightness);
    }
  }

  function dispose(): void {
    group.removeFromParent();
    for (const geometry of baked) geometry.dispose();
    halos.dispose();
    haloGeometry.dispose();
    haloMaterial.dispose();
    for (const slot of slots) slot.set(0, 0, 0, 0);
    CANDLE_LIGHT_UNIFORMS.candleGrid.value.dispose();
  }

  return { group, update, dispose };
}
