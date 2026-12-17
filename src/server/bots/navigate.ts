// How a bot gets about: which way to walk to reach a point, round the walls and props. The floor is
// cut into CELL squares, and a square is free if a player fits on its middle. Cells are half a map
// tile: a player only just fits between two props, and whole tiles would cut the maps into pieces.
import { GAMEPLAY } from '../../shared/gameplay-config.js';
import type { World } from '../../shared/map/world.js';
import type { GroundPoint } from '../../shared/protocol.js';
import { rayBoxDistance } from '../../shared/raycast.js';

const CELL = 10;
const CLEARANCE = GAMEPLAY.playerRadius + 1;
// Walking costs, whole numbers close to 1 and the square root of 2.
const STRAIGHT = 10;
const DIAGONAL = 14;
const STEPS = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]] as const;
// How many walking maps (below) each world keeps, the oldest dropped first.
const KEPT_FIELDS = 64;
// Places to search are at least this far apart.
const SPOT_SPACING = 110;

type Grid = {
  columns: number;
  rows: number;
  free: boolean[];
  // For every free cell, the free cells one step away. A diagonal needs both cells beside it free, so
  // no path clips a corner.
  steps: { cell: number; cost: number }[][];
  // For every cell, the free cell closest to it (itself if it is free).
  nearest: Int32Array;
  // For a goal cell, how far every cell is from it on foot (-1: no way there).
  fields: Map<number, Int32Array>;
  spots: GroundPoint[];
};

const grids = new WeakMap<World, Grid>();

export const groundDistance = (a: GroundPoint, b: GroundPoint): number => Math.hypot(a.x - b.x, a.z - b.z);

function gridFor(world: World): Grid {
  const known = grids.get(world);
  if (known) return known;
  const columns = Math.floor(world.width / CELL);
  const rows = Math.floor(world.depth / CELL);
  const free = Array.from({ length: columns * rows }, (_, cell) => {
    const { x, z } = middleOf(columns, cell);
    return world.wallBoxes.every((box) => Math.hypot(
      x - Math.max(box.min.x, Math.min(box.max.x, x)), z - Math.max(box.min.z, Math.min(box.max.z, z)),
    ) >= CLEARANCE - 1e-6);
  });
  // Spread out from every free cell at once: whichever reaches a blocked cell first is its nearest.
  const nearest = Int32Array.from(free, (isFree, cell) => (isFree ? cell : -1));
  const queue = free.flatMap((isFree, cell) => (isFree ? [cell] : []));
  for (let head = 0; head < queue.length; head++) {
    for (const next of neighbours(columns, rows, queue[head])) {
      if (nearest[next.cell] !== -1) continue;
      nearest[next.cell] = nearest[queue[head]];
      queue.push(next.cell);
    }
  }
  const spots: GroundPoint[] = [];
  for (let cell = 0; cell < free.length; cell++) {
    const middle = middleOf(columns, cell);
    if (free[cell] && spots.every((spot) => groundDistance(spot, middle) >= SPOT_SPACING)) spots.push(middle);
  }
  const steps = free.map((isFree, cell) => (isFree ? neighbours(columns, rows, cell)
    .filter(({ cell: next, dx, dz }) => free[next] && free[cell + dx] && free[cell + dz * columns])
    .map(({ cell: next, dx, dz }) => ({ cell: next, cost: dx && dz ? DIAGONAL : STRAIGHT })) : []));
  const grid: Grid = { columns, rows, free, steps, nearest, fields: new Map(), spots };
  grids.set(world, grid);
  return grid;
}

const middleOf = (columns: number, cell: number): GroundPoint =>
  ({ x: (cell % columns + 0.5) * CELL, z: (Math.floor(cell / columns) + 0.5) * CELL });

function neighbours(columns: number, rows: number, cell: number): { cell: number; dx: number; dz: number }[] {
  const column = cell % columns;
  const row = Math.floor(cell / columns);
  return STEPS.flatMap(([dx, dz]) => (column + dx < 0 || column + dx >= columns || row + dz < 0 || row + dz >= rows
    ? [] : [{ cell: cell + dz * columns + dx, dx, dz }]));
}

function cellAt(grid: Grid, point: GroundPoint): number {
  const column = Math.max(0, Math.min(grid.columns - 1, Math.floor(point.x / CELL)));
  const row = Math.max(0, Math.min(grid.rows - 1, Math.floor(point.z / CELL)));
  return grid.nearest[row * grid.columns + column];
}

// How far every cell is from `goal` on foot: Dijkstra's search, with one bucket of cells per distance.
function fieldTo(grid: Grid, goal: number): Int32Array {
  const known = grid.fields.get(goal);
  if (known) return known;
  const field = new Int32Array(grid.free.length).fill(-1);
  const buckets: number[][] = [[goal]];
  for (let distance = 0; distance < buckets.length; distance++) {
    for (const cell of buckets[distance] ?? []) {
      if (field[cell] !== -1) continue;
      field[cell] = distance;
      for (const next of grid.steps[cell]) if (field[next.cell] === -1) (buckets[distance + next.cost] ??= []).push(next.cell);
    }
  }
  if (grid.fields.size >= KEPT_FIELDS) grid.fields.delete(grid.fields.keys().next().value!);
  grid.fields.set(goal, field);
  return field;
}

// Whether a player can walk straight from one point to the other without touching anything.
export function clearWalk(world: World, from: GroundPoint, to: GroundPoint): boolean {
  const length = groundDistance(from, to);
  if (length === 0) return true;
  const direction = { x: (to.x - from.x) / length, y: 0, z: (to.z - from.z) / length };
  const radius = GAMEPLAY.playerRadius - 0.5;
  const origin = { x: from.x, y: world.floorY + 1, z: from.z };
  return world.wallBoxes.every((box) => rayBoxDistance(origin, direction, {
    min: { x: box.min.x - radius, y: box.min.y, z: box.min.z - radius },
    max: { x: box.max.x + radius, y: box.max.y, z: box.max.z + radius },
  }) >= length);
}

// The distance on foot, or Infinity if there is no way.
export function walkDistance(world: World, from: GroundPoint, to: GroundPoint): number {
  const grid = gridFor(world);
  const steps = fieldTo(grid, cellAt(grid, to))[cellAt(grid, from)];
  return steps === -1 ? Infinity : Math.max(groundDistance(from, to), steps * CELL / STRAIGHT);
}

// The point to walk straight toward now on the way to `to`: the furthest one along the path that can
// be reached in a straight line. Null if there is no way. A marker may stand closer to the furniture
// than a player fits; the way then ends on the free cell nearest to it.
export function wayTo(world: World, from: GroundPoint, to: GroundPoint): GroundPoint | null {
  if (clearWalk(world, from, to)) return { x: to.x, z: to.z };
  const grid = gridFor(world);
  const field = fieldTo(grid, cellAt(grid, to));
  let cell = cellAt(grid, from);
  if (field[cell] === -1) return null;
  let way: GroundPoint = middleOf(grid.columns, cell);
  let straight = false;
  while (field[cell] > 0) {
    cell = grid.steps[cell].reduce((best, next) => (field[next.cell] < field[best] ? next.cell : best), cell);
    const middle = middleOf(grid.columns, cell);
    if (!clearWalk(world, from, middle)) {
      if (straight) break;
      // Pressed into a corner: the first step out is the cell the player is (nearly) on.
      if (groundDistance(from, way) > CELL) break;
    } else straight = true;
    way = middle;
  }
  return way;
}

// Points spread over the whole floor, for searching it.
export const searchSpots = (world: World): readonly GroundPoint[] => gridFor(world).spots;
