import { placeKey } from './place.js';
import type { Capsule, Packed, Place, Thing } from './types.js';

export interface CellDifference {
  place: Place;
  name: string;
  /** the value it has in the second capsule */
  value: Packed;
}

/**
 * The cells that hold something else in `to` than in `from`, so that a running component can be brought from one to the
 * other without starting again. Cells of an instance that `from` does not have are among them.
 *
 * What is one object in both is compared as one: `selected` that points at the third row differs from one that points at a
 * fourth row with the same content. And a cell is also given when it is the same but shares an object with one that is not,
 * because writing only the other would make two objects of it.
 */
export function differences(from: Capsule, to: Capsule): CellDifference[] {
  const here = new Map(from.instances.map(({ place, cells }) => [placeKey(place), new Map(cells)]));
  const pairs = new Pairs(from.things, to.things);
  const all: (CellDifference & { differs: boolean })[] = [];
  for (const { place, cells } of to.instances) {
    const own = here.get(placeKey(place));
    for (const [name, value] of cells) all.push({ place, name, value, differs: !own?.has(name) || !pairs.same(own.get(name) as Packed, value) });
  }
  const reached = new Map(all.map((cell) => [cell, thingsIn(cell.value, to.things)]));
  // until nothing is added: a cell may share one object with a second and another with a third
  for (let grew = all.some((cell) => cell.differs); grew; ) {
    grew = false;
    const moved = new Set(all.filter((cell) => cell.differs).flatMap((cell) => [...(reached.get(cell) ?? [])]));
    for (const cell of all) {
      if (cell.differs || ![...(reached.get(cell) ?? [])].some((thing) => moved.has(thing))) continue;
      cell.differs = true;
      grew = true;
    }
  }
  return all.filter((cell) => cell.differs).map(({ place, name, value }) => ({ place, name, value }));
}

/** Which thing of one capsule is which of the other, as far as the cells compared so far say. */
class Pairs {
  private readonly there = new Map<number, number>();
  private readonly back = new Map<number, number>();

  constructor(
    private readonly a: readonly Thing[],
    private readonly b: readonly Thing[],
  ) {}

  same(first: Packed, second: Packed): boolean {
    const added: [number, number][] = [];
    const todo: [Packed, Packed][] = [[first, second]];
    let same = true;
    for (let next = todo.pop(); next && same; next = todo.pop()) {
      const [x, y] = next;
      if (!isThing(x) || !isThing(y)) {
        same = Array.isArray(x) && Array.isArray(y) ? x.length === y.length && x.every((part, i) => part === y[i]) : x === y;
        continue;
      }
      const [i, j] = [x[0], y[0]];
      if (this.there.has(i) || this.back.has(j)) {
        same = this.there.get(i) === j && this.back.get(j) === i;
        continue;
      }
      this.there.set(i, j);
      this.back.set(j, i);
      added.push([i, j]);
      const inside = alike(this.a[i], this.b[j]);
      if (inside) todo.push(...inside);
      else same = false;
    }
    if (!same) {
      for (const [i, j] of added) {
        this.there.delete(i);
        this.back.delete(j);
      }
    }
    return same;
  }
}

const isThing = (packed: Packed): packed is [number] => Array.isArray(packed) && typeof packed[0] === 'number';

/** The values inside two things that have to be the same for the things to be; null when they already are not. */
function alike(a: Thing | undefined, b: Thing | undefined): [Packed, Packed][] | null {
  if (!a || !b || a.is !== b.is || a.frozen !== b.frozen) return null;
  const [x, y] = [insideOf(a), insideOf(b)];
  if (x.length !== y.length || shellOf(a) !== shellOf(b)) return null;
  return x.map((packed, i) => [packed, y[i] as Packed]);
}

function insideOf(thing: Thing): Packed[] {
  switch (thing.is) {
    case 'object':
      return thing.entries.map(([, packed]) => packed);
    case 'map':
      return thing.entries.flat();
    case 'array':
    case 'set':
      return thing.items;
    case 'numbers':
      return [thing.bytes];
    default:
      return [];
  }
}

/** Everything about a thing but the values inside it. */
function shellOf(thing: Thing): string {
  switch (thing.is) {
    case 'object':
      return JSON.stringify([thing.bare ?? false, thing.entries.map(([key]) => key)]);
    case 'array':
      return JSON.stringify(thing.holes ?? []);
    case 'map':
    case 'set':
      return '';
    case 'numbers':
      return JSON.stringify([thing.kind, thing.offset, thing.length]);
    default:
      return JSON.stringify(thing);
  }
}

function thingsIn(root: Packed, things: readonly Thing[]): Set<number> {
  const found = new Set<number>();
  const todo = [root];
  for (let next = todo.pop(); next !== undefined; next = todo.pop()) {
    if (!isThing(next) || found.has(next[0])) continue;
    found.add(next[0]);
    const thing = things[next[0]];
    if (thing) todo.push(...insideOf(thing));
  }
  return found;
}
