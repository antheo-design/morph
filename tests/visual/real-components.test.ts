import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PACKAGE_ROOT } from '../helpers.js';
import { registerRealComponentTests, type Case } from '../real-component-cases.js';

// The four Antheo site components of this list (ReactionBar, CarouselTypeColumn, FadeMotion, ArcLoader) are in
// tests/site/visual/real-components-site.test.ts.
interface ManifestEntry {
  id: string;
  file: string;
  export: string;
  props?: Record<string, unknown>;
  children?: string;
  fill?: boolean;
}

const BENCHMARK = join(PACKAGE_ROOT, 'benchmark');
const manifest = (JSON.parse(readFileSync(join(BENCHMARK, 'manifest.json'), 'utf8')) as { components: ManifestEntry[] }).components;
const fromBenchmark = (id: string): Case => {
  const entry = manifest.find((m) => m.id === id);
  if (!entry) throw new Error(`benchmark has no ${id}`);
  return {
    name: `benchmark ${id}`,
    file: join(BENCHMARK, entry.file),
    exportName: entry.export,
    props: { ...(entry.props ?? {}), ...(entry.children ? { children: entry.children } : {}) },
    fill: Boolean(entry.fill),
  };
};

const CASES: Case[] = [
  ...['button', 'tabs', 'accordion', 'switch', 'data-table', 'pagination', 'rating', 'range-slider', 'segmented-control', 'tag-input', 'pricing-card'].map(fromBenchmark),
];

registerRealComponentTests(CASES);
