import { placesOf } from '../form/places.js';
import type { FormUnit } from '../form/types.js';
import { readReactFile } from '../readers/react/index.js';

/** Where a part of a form begins and ends in the written React, and where it began in the source. */
interface Pair {
  start: number;
  end: number;
  source: number;
}

/**
 * Finds the line of the source for a line of the React that was written from its form. The written code is read again, which
 * gives a form with the same parts in the same order, so the places of the two go together one by one. A line where a part
 * begins is the line that part began on; any other line is that of the innermost part around it.
 */
export function linesOf(units: readonly FormUnit[], react: ReadonlyMap<string, string>): (file: string, line: number) => number | undefined {
  const known = new Map<string, Pair[]>();
  const pairsOf = (file: string): Pair[] => {
    const unit = units.find((u) => u.file === file);
    const code = react.get(file);
    if (!unit || code === undefined) return [];
    const again = readReactFile({ file, code, files: react }).unit;
    return partsOf(unit).flatMap((part, i) => {
      const other = partsOf(again)[i];
      const source = placesOf(part, file).split(' ');
      const written = other ? placesOf(other, file).split(' ') : [];
      if (source.length !== written.length) return [];
      return written.map((place, j) => ({ start: startOf(place), end: endOf(place), source: startOf(source[j]!) }));
    });
  };
  return (file, line) => {
    if (!known.has(file)) known.set(file, pairsOf(file));
    const pairs = known.get(file)!;
    const here = pairs.filter((p) => p.start === line).map((p) => p.source);
    if (here.length) return Math.min(...here);
    return pairs.filter((p) => p.start < line && p.end >= line).sort((a, b) => b.start - a.start)[0]?.source;
  };
}

const partsOf = (unit: FormUnit): (FormUnit | FormUnit['components'][number] | FormUnit['hooks'][number])[] => [unit, ...unit.hooks, ...unit.components];
const startOf = (place: string): number => Number(place.split(':')[0]);
const endOf = (place: string): number => Number(place.split('-')[1]?.split(':')[0]);
