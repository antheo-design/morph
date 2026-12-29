import { basename, join, resolve } from 'node:path';
import { WEB_TARGETS, type BatchReport, type CompileResult, type Diagnostic, type EmittedFile, type Status, type StatusCounts, type TargetResult, type VerifyResult, type WebTarget } from '../types.js';
import { findProjectRoot } from '../analyzer/deps.js';
import { collectFiles, runBatch } from '../batch.js';
import { runVerify } from '../verify/runner.js';
import { MorphError, errorMessage } from '../utils/errors.js';
import { toPosix, writeInside } from '../utils/fs-safe.js';
import { FRAMEWORK, importedPackages } from './add.js';
import { MAX_REGISTRY_BYTES } from './fetch.js';
import { parseRegistryItem } from './item.js';
import { angularLeftOutReason, missingAngularPackages } from '../targets/angular/available.js';

/**
 * `antheo-morph publish <folder> --out <dir>` (v0.3 Milestone C): a folder of React components becomes one shadcn-format
 * registry per web target, `<out>/<target>/registry.json` (the index) and one `<name>.json` item per converted
 * component, plus `<out>/SCORECARD.md` and `<out>/scorecard.json`.
 *
 * The folder goes through the existing `batch` (so the statuses are exactly batch's: a worker thread per file, a
 * timeout, validation by the targets' real compilers, the strict type check), and the files of each component that came
 * out clean or partial, taken from it as it goes, are the ones that go into its item. Every item is parsed back
 * through `parseRegistryItem`, the parser `antheo-morph add` reads items with, before it is written: an item that
 * parser would refuse (a file over its size limit, a path it does not accept) is not written, and says why in the
 * scorecard. An unsupported component gets no item. Every write goes through `writeInside` under `--out`.
 */

/** The targets a registry is published for, in the order they are written. */
export const PUBLISH_TARGETS = WEB_TARGETS;

const ITEM_SCHEMA = 'https://ui.shadcn.com/schema/registry-item.json';
const REGISTRY_SCHEMA = 'https://ui.shadcn.com/schema/registry.json';
/** A verified component passes at this match in every state and step, as the gate holds a model's file to. */
const PASS_MATCH = 0.99;

export interface PublishOptions {
  /** the folder the registries and the scorecard are written under (`<out>/vue/registry.json`, `<out>/SCORECARD.md`, ...) */
  out: string;
  /** default: vue, svelte and angular */
  targets?: WebTarget[];
  /** where the registry will be served from (https): a shared file becomes the dependency `<baseUrl>/<target>/<name>.json`; without it, `./<name>.json` */
  baseUrl?: string;
  /** run `verify` (auto-steps and unmount) on every component that is clean, one at a time, and record the lowest match and the leak status */
  verify?: boolean;
  include?: string[];
  exclude?: string[];
  /** project root (default: the nearest folder with a tsconfig.json or package.json, as batch finds it) */
  root?: string;
  /** run the strict type check (default true) */
  typecheck?: boolean;
  /** Chrome or Chromium executable for `verify` */
  chrome?: string;
  /** the longest one file may take in the batch, ms */
  fileTimeoutMs?: number;
  signal?: AbortSignal;
  /** a line of progress ("compiling 3/12 ui/button.tsx", "verifying button") */
  onProgress?: (message: string) => void;
}

/** What `verify` found for one component on one target. */
export interface VerifyCard {
  /** the lowest pixel match over every state and step, 0 to 1 */
  lowestMatch: number;
  /** nothing left running after unmount that React does not leave; null when it was not measured */
  leakFree: boolean | null;
  pageErrors: number;
  /** verify itself failed on this component (the message); the other fields are then 0, null and 0 */
  error?: string;
}

export interface TargetCard {
  status: Status;
  validated: boolean;
  /** the strict type check ran and found nothing, or (Angular) the Angular compiler's strict pass accepted it */
  typechecked: boolean;
  published: boolean;
  /** the item's file under the out folder (`vue/press-button.json`) when it was published */
  item?: string;
  /** why there is no item, when there is none */
  reason?: string;
  /** the codes of the compile's warnings and errors */
  codes: string[];
  verify?: VerifyCard;
}

export interface ComponentCard {
  /** the source file, relative to the project root */
  file: string;
  /** the item name */
  name: string;
  targets: Partial<Record<WebTarget, TargetCard>>;
}

export interface TargetTotals {
  files: number;
  counts: StatusCounts;
  published: number;
  /** with `verify`: components verified, and how many of those matched 99% everywhere and left nothing running */
  verified?: { run: number; passed: number };
}

export interface Scorecard {
  generatedAt: string;
  /** the name of the folder that was published (never its path) */
  folder: string;
  targets: WebTarget[];
  verify: boolean;
  baseUrl: string | null;
  totals: Partial<Record<WebTarget, TargetTotals>>;
  components: ComponentCard[];
  /** the most common causes batch found */
  causes: BatchReport['topCauses'];
  /** things worth knowing that are not one component's: shared files that differ between components, and the like */
  notes: string[];
}

export interface PublishedRegistry {
  target: WebTarget;
  /** `vue/registry.json`, relative to the out folder */
  index: string;
  /** the component items written, as `vue/<name>.json` */
  items: string[];
  /** the shared files written as items of their own, as `vue/<name>.json` */
  shared: string[];
}

export interface PublishResult {
  /** the out folder, absolute */
  out: string;
  registries: PublishedRegistry[];
  scorecard: Scorecard;
  /** every file written, relative to the out folder */
  written: string[];
}

/** `PressButton` to `press-button`; a path's slashes and dots become dashes. */
export function kebab(raw: string): string {
  return raw
    .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1-$2')
    .replace(/[^A-Za-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .toLowerCase()
    .slice(0, 100)
    .replace(/-+$/, '');
}

const withoutExtension = (p: string): string => p.replace(/\.[^./]+$/, '');
const pascal = (raw: string): string => raw.replace(/(^|[^A-Za-z0-9]+)([A-Za-z0-9])/g, (_all, _sep: string, c: string) => c.toUpperCase());

/** One item name per source file: its file name, kebab-cased; a name two files share is taken from the whole path, and a name still taken gets a number. */
export function itemNames(files: readonly string[]): Map<string, string> {
  const nameOf = (f: string): string => kebab(basename(withoutExtension(f))) || 'component';
  const count = new Map<string, number>();
  for (const f of files) count.set(nameOf(f), (count.get(nameOf(f)) ?? 0) + 1);
  const taken = new Set<string>();
  const out = new Map<string, string>();
  for (const f of files) {
    const n = nameOf(f);
    let name = (count.get(n) ?? 0) > 1 ? kebab(withoutExtension(f)) || n : n;
    for (let i = 2; taken.has(name); i++) name = `${n}-${i}`;
    taken.add(name);
    out.set(f, name);
  }
  return out;
}

function cleanBaseUrl(raw: string | undefined): string | null {
  if (raw === undefined) return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new MorphError('publish-base-url', `--base-url must be an https URL (for example https://example.com/r); "${raw.slice(0, 80)}" is not a URL.`);
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) {
    throw new MorphError('publish-base-url', '--base-url must be a plain https URL, with no user name, password, query or fragment.');
  }
  return url.href.replace(/\/+$/, '');
}

type FileType = 'registry:component' | 'registry:lib' | 'registry:file';
const FILE_TYPE: Record<EmittedFile['kind'], FileType> = {
  component: 'registry:component',
  module: 'registry:lib',
  core: 'registry:lib',
  style: 'registry:file',
  report: 'registry:file',
  // a page of its own inside the app: installed as it is, beside the component that shows it
  web: 'registry:file',
  asset: 'registry:file',
};

const jsonText = (value: unknown): string => `${JSON.stringify(value, null, 2)}\n`;
const percent = (m: number): string => `${(Math.floor(m * 10000) / 100).toFixed(2)}%`;
const cellText = (s: string): string => s.replace(/[\r\n]+/g, ' ').replace(/\|/g, '\\|');

interface BuiltItem {
  name: string;
  registryDependencies: string[];
  /** files that are no text, which an item cannot hold */
  pictures: string[];
  /** the item as written, with file contents */
  text: string;
  /** the same item for the index: files without contents */
  entry: Record<string, unknown>;
}

interface ItemInput {
  name: string;
  type: 'registry:component' | 'registry:lib';
  title: string;
  description: string;
  files: EmittedFile[];
  target: WebTarget;
  registryDependencies: string[];
  meta: Record<string, unknown>;
}

/** A drawing is carried as bytes, but it is text. */
const isText = (file: EmittedFile): boolean => file.encoding !== undefined && file.path.endsWith('.svg');

function buildItem(input: ItemInput): BuiltItem {
  const dependencies = [...importedPackages(input.files)].filter((p) => !FRAMEWORK[input.target](p)).sort();
  // the path keeps morph's layout (`components/Button.vue` beside `motion-action.ts`), so the relative imports between
  // the files hold; the target is the path from the project root
  const listed = input.files.map((f) => ({ path: f.path, type: FILE_TYPE[f.kind], target: f.path }));
  const head = {
    name: input.name,
    type: input.type,
    title: input.title,
    description: input.description,
    dependencies,
    ...(input.registryDependencies.length ? { registryDependencies: input.registryDependencies } : {}),
  };
  const meta = { morph: input.meta };
  const text = jsonText({ $schema: ITEM_SCHEMA, ...head, files: input.files.map((f, i) => ({ ...listed[i], content: isText(f) ? String(Buffer.from(f.contents, 'base64')) : f.contents })), meta });
  return { name: input.name, registryDependencies: input.registryDependencies, pictures: input.files.filter((f) => f.encoding && !isText(f)).map((f) => f.path), text, entry: { ...head, files: listed, meta } };
}

/** Why `add`'s parser would refuse the item as written, or null when it reads it. */
function refusal(item: BuiltItem, where: string): string | null {
  if (item.pictures.length) return `it needs ${item.pictures.join(', ')}, and an item of a registry holds text only: give the picture as an address, or publish it as a drawing (.svg)`;
  const bytes = Buffer.byteLength(item.text, 'utf8');
  if (bytes > MAX_REGISTRY_BYTES) return `the item is ${Math.round(bytes / 1024)} KB, over the ${MAX_REGISTRY_BYTES / 1024} KB the loader reads`;
  try {
    parseRegistryItem(item.text, where);
    return null;
  } catch (error) {
    return errorMessage(error);
  }
}

const codesOf = (diagnostics: readonly Diagnostic[], target: WebTarget): string[] =>
  [...new Set(diagnostics.filter((d) => d.severity !== 'info' && (d.target === target || d.target === undefined)).map((d) => d.code))].sort();

function verifyCard(result: VerifyResult, target: WebTarget): VerifyCard {
  const values = [...result.comparisons.filter((c) => c.target === target).map((c) => c.match), ...(result.steps ?? []).filter((s) => s.target === target).map((s) => s.match)];
  const leaks = result.leaks?.find((l) => l.framework === target);
  const unmountFailed = result.diagnostics.some((d) => d.code === 'unmount-failed');
  return { lowestMatch: values.length ? Math.min(...values) : 0, leakFree: unmountFailed ? false : leaks ? leaks.clean : null, pageErrors: result.pageErrors.length };
}

const passed = (v: VerifyCard): boolean => !v.error && v.lowestMatch >= PASS_MATCH && v.leakFree !== false && v.pageErrors === 0;

function verifyCell(v: VerifyCard): string {
  if (v.error) return 'verify failed';
  const leaks = v.leakFree === null ? 'leaks not measured' : v.leakFree ? 'no leaks' : 'leaks';
  return `${percent(v.lowestMatch)}, ${leaks}${v.pageErrors ? `, ${v.pageErrors} page error${v.pageErrors === 1 ? '' : 's'}` : ''}`;
}

/** SCORECARD.md: the same facts as scorecard.json, for people. */
export function scorecardMarkdown(card: Scorecard): string {
  const lines: string[] = ['# Publish scorecard', '', `Folder \`${cellText(card.folder)}\`, ${card.components.length} component file${card.components.length === 1 ? '' : 's'}, generated ${card.generatedAt}.`, ''];
  lines.push('## Totals', '');
  lines.push(`| Target | Clean | Partial | Unsupported | Published |${card.verify ? ' Verified | Passed |' : ''}`);
  lines.push(`| --- | ---: | ---: | ---: | ---: |${card.verify ? ' ---: | ---: |' : ''}`);
  for (const t of card.targets) {
    const row = card.totals[t];
    if (!row) continue;
    lines.push(`| ${t} | ${row.counts.clean} | ${row.counts.partial} | ${row.counts.unsupported} | ${row.published} |${card.verify ? ` ${row.verified?.run ?? 0} | ${row.verified?.passed ?? 0} |` : ''}`);
  }
  lines.push('', '## Components', '', `| Component | ${card.targets.join(' | ')} |`, `| --- |${card.targets.map(() => ' --- |').join('')}`);
  for (const c of card.components) {
    const cells = card.targets.map((t) => {
      const tc = c.targets[t];
      if (!tc) return 'not run';
      const parts: string[] = [tc.status];
      if (tc.status !== 'unsupported' && !tc.published) parts.push('not published');
      return cellText(parts.join(', '));
    });
    lines.push(`| ${cellText(c.file)} | ${cells.join(' | ')} |`);
  }
  if (card.verify) {
    lines.push('', '## Verify', '', 'Each clean component, rendered with the steps morph found on the React page and unmounted, against React: the lowest pixel match in any state or step, and whether it leaves anything running that React does not.', '');
    lines.push('| Component | Target | Lowest match and leaks |', '| --- | --- | --- |');
    for (const c of card.components) {
      for (const t of card.targets) {
        const v = c.targets[t]?.verify;
        if (v) lines.push(`| ${cellText(c.file)} | ${t} | ${cellText(verifyCell(v))} |`);
      }
    }
    for (const c of card.components) {
      for (const t of card.targets) {
        const v = c.targets[t]?.verify;
        if (v?.error) lines.push('', `${cellText(c.file)} (${t}): ${cellText(v.error)}`);
      }
    }
  }
  const unsupported = card.components.filter((c) => card.targets.some((t) => c.targets[t]?.status === 'unsupported'));
  if (unsupported.length) {
    lines.push('', '## Unsupported (no item)', '');
    for (const c of unsupported) {
      const where = card.targets.filter((t) => c.targets[t]?.status === 'unsupported');
      const codes = [...new Set(where.flatMap((t) => c.targets[t]?.codes ?? []))];
      lines.push(`- \`${cellText(c.file)}\` on ${where.join(', ')}${codes.length ? `: ${codes.join(', ')}` : ''}`);
    }
  }
  const unpublished = card.components.flatMap((c) => card.targets.flatMap((t) => (c.targets[t] && c.targets[t]?.status !== 'unsupported' && !c.targets[t]?.published ? [`- \`${cellText(c.file)}\` on ${t}: ${cellText(c.targets[t]?.reason ?? 'not published')}`] : [])));
  if (unpublished.length) lines.push('', '## Converted but not published', '', ...unpublished);
  const partial = card.components.flatMap((c) => card.targets.flatMap((t) => (c.targets[t]?.status === 'partial' ? [`- \`${cellText(c.file)}\` on ${t}: ${(c.targets[t]?.codes ?? []).join(', ') || 'see the compile warnings'}`] : [])));
  if (partial.length) lines.push('', '## Partial', '', 'These convert, with a stated difference from the React original.', '', ...partial);
  if (card.causes.length) {
    lines.push('', '## Most common causes', '');
    for (const c of card.causes.slice(0, 10)) lines.push(`- ${c.code} (${c.severity}): ${c.files} file${c.files === 1 ? '' : 's'}. ${cellText(c.example).slice(0, 200)}`);
  }
  if (card.notes.length) lines.push('', '## Notes', '', ...card.notes.map((n) => `- ${cellText(n)}`));
  return `${lines.join('\n')}\n`;
}

interface Compiled {
  file: string;
  name: string;
  abs: string;
  result: CompileResult;
  results: Map<WebTarget, TargetResult>;
}

/** Publishes a folder of React components as shadcn-format registries. See the module comment. */
export async function publishFolder(input: string, options: PublishOptions): Promise<PublishResult> {
  // with no target named, Angular is left out when its optional packages are not installed (a registry of items that
  // were never compiled would say morph refused them); a named target runs as named and says what to install
  const missingAngular = options.targets ? [] : missingAngularPackages();
  const targets = PUBLISH_TARGETS.filter((t) => (options.targets ?? PUBLISH_TARGETS).includes(t) && (t !== 'angular' || !missingAngular.length));
  if (!targets.length) throw new MorphError('publish-targets', 'publish writes vue, svelte and angular registries: name at least one of them.');
  const baseUrl = cleanBaseUrl(options.baseUrl);
  const out = resolve(options.out);
  const found = collectFiles(input, options.include, options.exclude);
  if (!found.length) throw new MorphError('publish-empty', `No component files (.tsx, not tests or stories) were found under ${input}.`);
  const root = resolve(options.root ?? findProjectRoot(found[0] ?? input));
  const say = options.onProgress ?? ((): void => undefined);
  const typechecking = options.typecheck !== false;

  // 1. the existing batch: a status for every file and target, and the files of what came out clean or partial
  const results = new Map<string, CompileResult>();
  const report = await runBatch(
    input,
    {
      targets,
      root,
      ...(options.include ? { include: options.include } : {}),
      ...(options.exclude ? { exclude: options.exclude } : {}),
      ...(typechecking ? {} : { typecheck: false }),
      ...(options.fileTimeoutMs ? { fileTimeoutMs: options.fileTimeoutMs } : {}),
      ...(options.signal ? { signal: options.signal } : {}),
    },
    (done, total, file) => {
      if (file) say(`compiling ${done + 1}/${total} ${file}`);
    },
    (file, result) => {
      const converted = result.targets.filter((t) => t.status === 'clean' || t.status === 'partial');
      if (converted.length) results.set(file, { ...result, targets: converted });
    },
  );
  const names = itemNames(report.entries.map((e) => e.file));

  // 2. a card for every component, with its files where it came out clean or partial
  const compiled: Compiled[] = [];
  const components: ComponentCard[] = [];
  for (const entry of report.entries) {
    options.signal?.throwIfAborted();
    const name = names.get(entry.file) ?? kebab(entry.file);
    const targetCards: Partial<Record<WebTarget, TargetCard>> = {};
    components.push({ file: entry.file, name, targets: targetCards });
    for (const t of targets) {
      const base = entry.targets[t];
      const status: Status = base?.status ?? 'unsupported';
      const validated = base?.validated ?? false;
      const codes = codesOf(entry.diagnostics, t);
      const converted = status === 'clean' || status === 'partial';
      // vue and svelte: the strict type check runs on validated output and reports `type-error`; angular: the Angular compiler's strict pass is the validation
      const typechecked = converted && validated && (t === 'angular' || typechecking) && !codes.includes('type-error');
      const tc: TargetCard = { status, validated, typechecked, published: false, codes };
      targetCards[t] = tc;
      if (!converted) tc.reason = `${status}: no item is written for a component morph does not convert`;
    }
    const result = results.get(entry.file);
    if (!result) continue;
    const byTarget = new Map<WebTarget, TargetResult>();
    for (const r of result.targets) if (r.target !== 'react-native') byTarget.set(r.target, r);
    compiled.push({ file: entry.file, name, abs: join(root, entry.file), result, results: byTarget });
  }
  const cards = new Map(components.map((c) => [c.file, c]));

  // 3. verify, one component at a time: a failure is recorded, and never costs an item
  if (options.verify) {
    for (const c of compiled) {
      const card = cards.get(c.file);
      const clean = targets.filter((t) => card?.targets[t]?.status === 'clean' && c.results.get(t)?.status === 'clean');
      if (!card || !clean.length) continue;
      options.signal?.throwIfAborted();
      say(`verifying ${c.name}`);
      try {
        const result = await runVerify(c.abs, { root, targets: clean, compiled: c.result, autoSteps: true, unmount: true, ...(options.chrome ? { executablePath: options.chrome } : {}), ...(options.signal ? { signal: options.signal } : {}) });
        for (const t of clean) {
          const tc = card.targets[t];
          if (tc) tc.verify = verifyCard(result, t);
        }
      } catch (error) {
        options.signal?.throwIfAborted();
        for (const t of clean) {
          const tc = card.targets[t];
          if (tc) tc.verify = { lowestMatch: 0, leakFree: null, pageErrors: 0, error: errorMessage(error) };
        }
      }
    }
  }

  // 4. the items, per target, each parsed back with the parser `add` uses before it is written
  const written: string[] = [];
  const registries: PublishedRegistry[] = [];
  const notes: string[] = [];
  if (missingAngular.length) notes.push(`angular: ${angularLeftOutReason(missingAngular)}`);
  const write = (rel: string, text: string): void => {
    writeInside(out, rel, text);
    written.push(toPosix(rel));
  };
  for (const target of targets) {
    const members = compiled.flatMap((c) => {
      const r = c.results.get(target);
      const card = cards.get(c.file)?.targets[target];
      if (!r || !card) return [];
      return [{ c, r, card, files: r.files.filter((f) => f.kind !== 'report') }];
    });
    // a file given by two or more components with the same contents is an item of its own (a motion helper, a shared directive)
    const owners = new Map<string, { file: EmittedFile; by: Set<string> }>();
    const versions = new Map<string, Set<string>>();
    for (const m of members) {
      for (const f of m.files) {
        const key = `${f.path}\u0000${f.contents}`;
        const o = owners.get(key) ?? { file: f, by: new Set<string>() };
        o.by.add(m.c.file);
        owners.set(key, o);
        const v = versions.get(f.path) ?? new Set<string>();
        v.add(f.contents);
        versions.set(f.path, v);
      }
    }
    for (const [path, v] of versions) {
      if (v.size > 1) notes.push(`${target}: ${path} is emitted with different contents by different components, so each item carries its own copy and those items cannot be added to one project together.`);
    }
    const used = new Set(members.map((m) => m.c.name));
    const sharedName = new Map<string, string>();
    const sharedBuilt = new Map<string, BuiltItem>();
    const sharedBad = new Map<string, string>();
    for (const [key, o] of owners) {
      if (o.by.size < 2) continue;
      const n = kebab(withoutExtension(o.file.path)) || 'shared';
      let name = used.has(n) ? `${n}-shared` : n;
      for (let i = 2; used.has(name); i++) name = `${n}-shared-${i}`;
      used.add(name);
      sharedName.set(key, name);
      const usedBy = [...o.by].map((f) => names.get(f) ?? f).sort();
      const item = buildItem({
        name,
        type: 'registry:lib',
        title: basename(o.file.path),
        description: `${basename(o.file.path)}, shared by ${usedBy.length} components; emitted by antheo-morph for ${target}.`,
        files: [o.file],
        target,
        registryDependencies: [],
        meta: { target, shared: true, usedBy },
      });
      const problem = refusal(item, `${target}/${name}.json`);
      if (problem) sharedBad.set(name, problem);
      else sharedBuilt.set(name, item);
    }
    const dependencyRef = (name: string): string => (baseUrl ? `${baseUrl}/${target}/${name}.json` : `./${name}.json`);
    const items: BuiltItem[] = [];
    for (const m of members) {
      const own: EmittedFile[] = [];
      const shared = new Set<string>();
      for (const f of m.files) {
        const name = sharedName.get(`${f.path}\u0000${f.contents}`);
        if (name) shared.add(name);
        else own.push(f);
      }
      const bad = [...shared].find((n) => sharedBad.has(n));
      if (bad) {
        m.card.reason = `its shared file ${bad} cannot be published: ${sharedBad.get(bad)}`;
        continue;
      }
      const v = m.card.verify;
      const title = pascal(basename(withoutExtension(m.c.file)));
      const item = buildItem({
        name: m.c.name,
        type: 'registry:component',
        title,
        description: `${title}, converted from React for ${target} by antheo-morph (${m.r.status}).`,
        files: own,
        target,
        registryDependencies: [...shared].sort().map(dependencyRef),
        meta: {
          status: m.r.status,
          validated: m.r.validated,
          typechecked: m.card.typechecked,
          target,
          source: m.c.file,
          ...(m.card.codes.length ? { diagnostics: m.card.codes } : {}),
          ...(v && !v.error ? { verified: { lowestMatch: v.lowestMatch, leakFree: v.leakFree } } : {}),
        },
      });
      const problem = refusal(item, `${target}/${m.c.name}.json`);
      if (problem) {
        m.card.reason = problem;
        continue;
      }
      items.push(item);
      m.card.published = true;
      m.card.item = `${target}/${m.c.name}.json`;
    }
    // a shared item is written only when a published item depends on it
    const needed = new Set(items.flatMap((i) => i.registryDependencies));
    const sharedItems = [...sharedBuilt.values()].filter((s) => needed.has(dependencyRef(s.name)));
    const all = [...items, ...sharedItems];
    for (const i of all) write(`${target}/${i.name}.json`, i.text);
    const registryName = `${kebab(basename(resolve(input))) || 'morph'}-${target}`;
    write(`${target}/registry.json`, jsonText({ $schema: REGISTRY_SCHEMA, name: registryName, ...(baseUrl ? { homepage: baseUrl } : {}), items: all.map((i) => i.entry) }));
    registries.push({ target, index: `${target}/registry.json`, items: items.map((i) => `${target}/${i.name}.json`), shared: sharedItems.map((i) => `${target}/${i.name}.json`) });
  }

  // 5. the scorecard
  const totals: Partial<Record<WebTarget, TargetTotals>> = {};
  for (const t of targets) {
    const counts = report.totals.byTarget[t];
    const row: TargetTotals = { files: report.totals.files, counts: { clean: counts.clean, partial: counts.partial, unsupported: counts.unsupported }, published: components.filter((c) => c.targets[t]?.published).length };
    if (options.verify) {
      const cardsRun = components.flatMap((c) => {
        const v = c.targets[t]?.verify;
        return v ? [v] : [];
      });
      row.verified = { run: cardsRun.length, passed: cardsRun.filter(passed).length };
    }
    totals[t] = row;
  }
  const scorecard: Scorecard = { generatedAt: report.generatedAt, folder: basename(resolve(input)), targets, verify: options.verify === true, baseUrl, totals, components, causes: report.topCauses, notes };
  write('scorecard.json', jsonText(scorecard));
  write('SCORECARD.md', scorecardMarkdown(scorecard));
  return { out, registries, scorecard, written };
}
