import { sourceCell } from './place.js';
import type { Capsule } from './types.js';

/** A capsule in which some state is not mentioned (`Component/cell`), so it starts as the code says. */
export function without(capsule: Capsule, cells: ReadonlySet<string>): Capsule {
  if (cells.size === 0) return capsule;
  return { ...capsule, instances: capsule.instances.map((instance) => ({ ...instance, cells: instance.cells.filter(([name]) => !cells.has(sourceCell(instance.component, name))) })) };
}
