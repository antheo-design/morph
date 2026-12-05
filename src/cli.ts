#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { Target, TargetResult, VerifyStep, WebTarget } from './types.js';
import { EXPERIMENTAL, TARGETS, TIER_ONE } from './types.js';
import { addFromRegistry, analyze, batch, compile, gate, publish, repair, verify } from './index.js';
import { worst } from './pipeline.js';
import { readFolderList, runBatch, summarizeReport } from './batch.js';
import { checkSteps } from './verify/steps.js';
import { verifyLines } from './cli/format.js';
import { writeInside } from './utils/fs-safe.js';
import { cleanup } from './utils/cleanup.js';
import { errorMessage } from './utils/errors.js';
import { envSecrets, providerName, redact } from './ai/provider.js';
import type { RepairResult } from './ai/repair.js';
import type { AddResult } from './registry/add.js';
import type { PublishResult } from './registry/publish.js';
import { gateLines } from './gate.js';
import { runMcpServer } from './mcp/server.js';

const HELP = `antheo-morph: compile animated React UI components to Vue 3, Svelte 5 and Angular.

Targets:
  vue, svelte            Tier 1: the default; checked by their compilers, type-checked, scored in a browser
  angular                Ask for it with --target; checked by the Angular compiler in strict mode (needs the
                         optional @angular packages)
  react-native           Experimental: ask for it with --target; expect more of the code to need a hand

Usage:
  antheo-morph analyze <file> [--json]
  antheo-morph convert <file> [--target vue,svelte,angular,react-native] [--out dir] [--json] [--no-typecheck] [--bridge] [--fonts]
                              [--extract-ui]
                              [--ai --provider name [--model id] [--export Name] [--props json]
                               [--states ...] [--steps steps.json]]
  antheo-morph batch <folder> [--include a,b] [--exclude a,b] [--corpus folders.json] [--out dir] [--report file.json]
                            [--summary file.json] [--target ...] [--no-typecheck] [--file-timeout ms] [--bridge] [--extract-ui]
                            [--fonts] [--ai --provider name [--model id]]
  antheo-morph verify <file> [--export Name] [--props '{"label":"Hi"}'] [--states idle,hover,active]
                             [--steps steps.json | --auto-steps] [--unmount] [--fonts]
                             [--target vue,svelte,angular] [--report-dir dir] [--chrome path] [--json]
                             [--ai --provider name [--model id] [--out dir]]
  antheo-morph gate <file> --candidate <file> [--candidate <file> ...] --target vue|svelte|angular [--export Name]
                           [--props json] [--states idle,hover,active] [--steps steps.json | --auto-steps] [--unmount]
                           [--chrome path] [--json]
  antheo-morph mcp [--root dir]
  antheo-morph add <url-or-file.json> [--target vue|svelte|angular] [--out dir] [--overwrite] [--no-typecheck] [--bridge]
                   [--ai --provider name [--model id]] [--json]
  antheo-morph publish <folder> --out dir [--target vue,svelte,angular] [--base-url https://...] [--verify]
                       [--include a,b] [--exclude a,b] [--no-typecheck] [--file-timeout ms] [--chrome path] [--json]

Options:
  --no-typecheck      skip the strict type check of Vue and Svelte output (the real compilers still run)
  --file-timeout ms   batch: the longest one file may take, in ms (default 180000); a slower file is reported as compile-timeout
  --steps file.json   verify: a JSON array of scripted user actions (click, hover, focus, type, press, leave, wait), each
                      followed by a shot compared with React's; the script is checked before anything renders
  --auto-steps        verify: without --steps, discover a script on the React page (up to 12 clicks, key presses and
                      typed text on its switches, tabs, buttons, fields, sliders and what they reveal, each kept only
                      if it changed React's render or DOM state), then compare it in every target exactly as --steps
  --bridge            convert, batch: for a Vue, Svelte or Angular target the compiler refuses, emit a thin wrapper
                      that mounts the React original with react-dom (status bridged: not a conversion; the target
                      project needs react and react-dom, see the README's Bridge mode)
  --extract-ui        convert, batch: slice the component from its app first: what it reads from next/navigation, a
                      zustand store hook, a 'use server' action or an await while it renders becomes props the caller
                      must pass (warning ui-extracted, and <Component>.contract.ts with the exact boundary; never clean)
  --fonts             convert, batch, verify: carry next/font/google fonts in the output: asks Google Fonts
                      (https://fonts.googleapis.com, https://fonts.gstatic.com only) at conversion time for the CSS
                      and files Next.js would serve, logging every URL; the fonts' own licences apply to the copied
                      files. Without it nothing is fetched
  --unmount           verify: unmount each component and report what it leaves running that React does not leave
                      (animation frames, timers, listeners, observers); exit code 3 when a target leaks. gate always
                      runs this check; there the flag is accepted and changes nothing

  --ai                convert, verify, batch: assisted mode. It sends the component's source file and the generated file to
                      the chosen provider, only when a conversion has blocking diagnostics (or a verify score under
                      99%), at most 3 times. A model-written file is kept only if it passes every gate: the target's
                      compiler, the strict type check, the browser harness against the React original (99% in every
                      state and step) and the unmount check. It then gets status assisted and a warning; otherwise the
                      compiler's output is kept unchanged and each attempt names the gate that rejected it.
  --provider name     --ai: anthropic, openai, ollama, gemini, openrouter, xai (API keys from ANTHROPIC_API_KEY,
                      OPENAI_API_KEY, GEMINI_API_KEY, OPENROUTER_API_KEY, XAI_API_KEY; ollama needs none), or claude-cli, codex-cli, gemini-cli: your
                      own installed official CLI, run as a separate program for personal local use (it uses its own
                      sign-in, which morph never reads; each vendor's terms apply; use API keys in CI and on servers)

  gate                runs the four gates on candidate files you (or an agent) wrote for one web target: the target's
                      compiler (and no "not converted" mark), the strict type check, the browser harness against the
                      React original (99% in every state and step) and the unmount check (always on in gate). Each
                      --candidate replaces the output file with the same name. Exit 0: all four pass; 3: a gate fails;
                      1: bad arguments, or a check could not run (no Chrome, for example)
  add                 converts a shadcn-format registry item (an https URL or a local .json file, with the items it
                      depends on) into this project: the target from package.json unless --target; files go where the
                      tsconfig's @/* alias points (else this folder) unless --out; nothing is written if a file exists
                      with other contents (--overwrite replaces it) or a file stays unsupported (exit 2). It prints the
                      npm install line and never runs it. URLs: https only, public addresses only, 2 MB, 30 files,
                      10 dependencies followed
  --overwrite         add: replace files that exist with other contents
  publish             runs batch over a folder of React components and writes, under --out, a shadcn-format registry
                      for each target (<out>/<target>/registry.json and one <name>.json item per converted component,
                      with meta.morph: status, validated, typechecked), SCORECARD.md and scorecard.json (clean /
                      partial / unsupported per target; an unsupported component gets no item). Exit 0 when items were
                      written, 2 when none was, 3 with --verify when a verified component is under 99% or leaks
  --base-url url      publish: the https address the registry will be served from; shared files become dependencies
                      at <url>/<target>/<name>.json (without it: ./<name>.json)
  --verify            publish: run verify (auto-steps and unmount) on every clean component, one at a time, and record
                      the lowest match and the leak status (needs Chrome)
  mcp                 serves morph_convert, morph_verify and morph_gate over MCP on stdio (protocol 2026-07-28 and
                      2025-11-25); every path must be inside --root (default: the working folder)

Everything runs offline, except --ai, which calls the provider you name, and --fonts, which calls Google Fonts.
`;

/** `--file-timeout`: whole milliseconds above 0, or an error that names the flag and what was given. */
function timeoutMs(value: string): number {
  if (!/^\d+$/.test(value) || Number(value) <= 0) throw new Error(`--file-timeout takes a whole number of milliseconds above 0, not "${value}".`);
  return Number(value);
}

/** `--steps`: reads the file and runs the check the API runs, so a bad script fails before any browser starts. */
function readSteps(file: string): VerifyStep[] {
  let text: string;
  try {
    text = readFileSync(resolve(file), 'utf8').replace(/^\uFEFF/, '');
  } catch (error) {
    throw new Error(`--steps: cannot read ${file}: ${errorMessage(error)}`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    throw new Error(`--steps: ${file} is not valid JSON: ${errorMessage(error)}`);
  }
  if (!Array.isArray(parsed)) throw new Error(`--steps: ${file} must hold a JSON array of steps.`);
  // the file's content is untrusted until checkSteps has passed; it checks every field it relies on
  const steps: VerifyStep[] = parsed;
  try {
    checkSteps(steps);
  } catch (error) {
    throw new Error(`--steps: ${file}, ${errorMessage(error)}`);
  }
  return steps;
}

function list(value: string | undefined, allowed: readonly string[]): string[] | undefined {
  if (!value) return undefined;
  // Split on commas or whitespace so unquoted `--target vue,svelte,angular` works in Windows PowerShell too.
  const parts = value.split(/[\s,]+/).map((s) => s.trim()).filter(Boolean);
  for (const p of parts) if (!allowed.includes(p)) throw new Error(`Unknown value "${p}" (expected ${allowed.join(', ')})`);
  return parts;
}

/** Assisted mode: one line per attempt, naming the gate that rejected it. */
function attemptLines(r: RepairResult): string[] {
  const why = (stop: RepairResult['attempts'][number]['failedGate']): string => (stop === 'provider' ? 'the provider call failed' : stop === 'reply' ? 'the reply held no code' : `rejected by the ${stop} gate`);
  return r.attempts.map((a) => `    attempt ${a.iteration}: ${a.accepted ? 'accepted, passed every gate' : why(a.failedGate)}${a.score === null ? '' : ` (lowest match ${(a.score * 100).toFixed(2)}%)`}: ${a.reason}`);
}

/** `add`: the result in lines (control characters in registry text are already removed by the parser). */
function addLines(r: AddResult): string[] {
  const lines = [`${r.item} -> ${r.target}: ${r.status}${r.items.length > 1 ? ` (with ${r.items.slice(1).map((i) => i.name).join(', ')})` : ''}`];
  for (const e of r.entries) {
    lines.push(`  ${e.file}: ${e.status}`);
    for (const d of e.diagnostics.filter((x) => x.severity !== 'info')) lines.push(`    [${d.severity}] ${d.code}${d.file ? ` ${d.file}${d.line ? `:${d.line}` : ''}` : ''}: ${d.message}`);
  }
  for (const s of r.skipped) lines.push(`  not followed: ${s}`);
  for (const n of r.notes) lines.push(`  note: ${n}`);
  if (r.refused) lines.push(`  ${r.refused}`);
  else {
    lines.push(`  wrote ${r.written.length} file${r.written.length === 1 ? '' : 's'} under ${r.out}${r.unchanged.length ? ` (${r.unchanged.length} unchanged)` : ''}`);
    for (const w of r.written) lines.push(`    ${w}`);
  }
  lines.push(r.installCommand ? `  install (not run): ${r.installCommand}` : '  install: nothing new');
  if (r.docs) lines.push(`  the item says: ${r.docs}`);
  return lines;
}

/** `publish`: the scorecard's totals, what has no item, and where everything went. */
function publishLines(r: PublishResult): string[] {
  const card = r.scorecard;
  const lines = [`${card.components.length} component file${card.components.length === 1 ? '' : 's'} from ${card.folder}, published under ${r.out}`];
  for (const t of card.targets) {
    const row = card.totals[t];
    if (!row) continue;
    const shared = r.registries.find((x) => x.target === t)?.shared.length ?? 0;
    lines.push(`  ${t.padEnd(8)} clean ${row.counts.clean}  partial ${row.counts.partial}  unsupported ${row.counts.unsupported}  items ${row.published}${shared ? ` (+${shared} shared)` : ''}${row.verified ? `  verified ${row.verified.passed}/${row.verified.run}` : ''}`);
  }
  for (const c of card.components) {
    for (const t of card.targets) {
      const tc = c.targets[t];
      if (tc && !tc.published) lines.push(`  no item: ${c.file} on ${t}: ${tc.reason ?? tc.status}`);
      const v = tc?.verify;
      if (v) lines.push(`  verify ${c.file} on ${t}: ${v.error ?? `lowest match ${(v.lowestMatch * 100).toFixed(2)}%, ${v.leakFree === null ? 'leaks not measured' : v.leakFree ? 'no leaks' : 'leaks'}`}`);
    }
  }
  for (const n of card.notes) lines.push(`  note: ${n}`);
  lines.push(`  scorecard: ${join(r.out, 'SCORECARD.md')} and scorecard.json`);
  return lines;
}

function out(json: boolean, data: unknown, text: string): void {
  process.stdout.write(json ? `${JSON.stringify(data, (k, v: unknown) => (k === 'png' ? undefined : v), 2)}\n` : `${text}\n`);
}

async function main(argv: string[]): Promise<number> {
  const { positionals, values } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      target: { type: 'string' },
      out: { type: 'string' },
      json: { type: 'boolean', default: false },
      include: { type: 'string' },
      exclude: { type: 'string' },
      corpus: { type: 'string' },
      report: { type: 'string' },
      summary: { type: 'string' },
      export: { type: 'string' },
      props: { type: 'string' },
      states: { type: 'string' },
      'report-dir': { type: 'string' },
      steps: { type: 'string' },
      unmount: { type: 'boolean', default: false },
      'auto-steps': { type: 'boolean', default: false },
      bridge: { type: 'boolean', default: false },
      // M6
      'extract-ui': { type: 'boolean', default: false },
      fonts: { type: 'boolean', default: false },
      'no-typecheck': { type: 'boolean', default: false },
      'file-timeout': { type: 'string' },
      chrome: { type: 'string' },
      ai: { type: 'boolean', default: false },
      provider: { type: 'string' },
      model: { type: 'string' },
      // gate's candidates, mcp's root
      candidate: { type: 'string', multiple: true },
      overwrite: { type: 'boolean', default: false },
      // publish
      'base-url': { type: 'string' },
      verify: { type: 'boolean', default: false },
      root: { type: 'string' },
      help: { type: 'boolean', short: 'h', default: false },
    },
  });
  const [command, input] = positionals;
  if (values.help || !command) {
    process.stdout.write(HELP);
    return command || values.help ? 0 : 1;
  }
  // mcp takes no file; its stdout is the protocol's from here on
  if (command === 'mcp') {
    for (const [flag, set] of Object.entries(values)) if (set !== undefined && set !== false && flag !== 'root') throw new Error(`--${flag} does not apply to mcp.`);
    if (input) throw new Error('mcp takes no file: pass --root for the folder it serves.');
    await runMcpServer({ ...(values.root ? { root: values.root } : {}) });
    return 0;
  }
  if (values.root !== undefined) throw new Error(`--root applies to mcp, not ${command}.`);
  if (values.candidate !== undefined && command !== 'gate') throw new Error(`--candidate applies to gate, not ${command}.`);
  if (!input) throw new Error(`${command} needs a file or folder.`);
  const json = values.json ?? false;
  // checked up front, so a typo fails before any work (never falls through to another provider)
  const provider = providerName(values.provider ?? 'anthropic');
  const only = (flag: string, set: boolean, ...commands: string[]): void => {
    if (set && !commands.includes(command)) throw new Error(`${flag} applies to ${commands.join(' and ')}, not ${command}.`);
  };
  // convert takes steps only for assisted mode's browser gate
  // gate takes --steps, --auto-steps and --unmount as verify does
  only('--steps', values.steps !== undefined && !(values.ai && command === 'convert') && command !== 'gate', 'verify');
  only('--unmount', values.unmount === true && command !== 'gate', 'verify');
  only('--auto-steps', values['auto-steps'] === true && command !== 'gate', 'verify');
  if (values['auto-steps'] && values.steps !== undefined) throw new Error('--auto-steps discovers a script and --steps gives one: use one of them.');
  // add takes --bridge, --no-typecheck and --ai too (the messages for the other commands are unchanged)
  only('--bridge', values.bridge === true && command !== 'add', 'convert', 'batch');
  only('--overwrite', values.overwrite === true, 'add');
  // M6
  only('--extract-ui', values['extract-ui'] === true, 'convert', 'batch');
  only('--no-typecheck', values['no-typecheck'] === true && command !== 'add' && command !== 'publish', 'convert', 'batch');
  // publish takes --no-typecheck and --file-timeout too (as add does, so the messages for the other commands are unchanged)
  only('--file-timeout', values['file-timeout'] !== undefined && command !== 'publish', 'batch');
  only('--base-url', values['base-url'] !== undefined, 'publish');
  only('--verify', values.verify === true, 'publish');
  only('--fonts', values.fonts === true, 'convert', 'batch', 'verify');
  only('--ai', values.ai === true && command !== 'add', 'convert', 'verify', 'batch');
  const fileTimeoutMs = values['file-timeout'] === undefined ? undefined : timeoutMs(values['file-timeout']);
  // M6: --extract-ui rides with the other compile options
  const typecheck = { ...(values['no-typecheck'] ? { typecheck: false } : {}), ...(values.bridge ? { bridge: true } : {}), ...(values.fonts ? { fonts: true } : {}), ...(values['extract-ui'] ? { extractUi: true } : {}) };
  const steps = values.steps === undefined ? undefined : readSteps(values.steps);
  // how to render: shared by verify and by assisted mode's browser gate (which writes no report)
  const states = list(values.states, ['idle', 'hover', 'active']) as ('idle' | 'hover' | 'active')[] | undefined;
  const render = {
    ...(values.export ? { exportName: values.export } : {}),
    ...(values.props ? { props: JSON.parse(values.props) as Record<string, unknown> } : {}),
    ...(states ? { states } : {}),
    ...(values.chrome ? { executablePath: values.chrome } : {}),
  };

  if (command === 'analyze') {
    const result = await analyze(input);
    const errors = result.diagnostics.filter((d) => d.severity === 'error').length;
    out(json, result, `${result.file}\n  components: ${result.components.map((c) => c.name).join(', ') || '(none)'}\n  hooks: ${result.hooks.join(', ') || '(none)'}\n  local files: ${result.graph.length}\n  diagnostics: ${result.diagnostics.length} (${errors} error${errors === 1 ? '' : 's'})`);
    return 0;
  }

  if (command === 'convert') {
    const targets = (list(values.target, TARGETS) as Target[] | undefined) ?? [...TIER_ONE];
    const result = await compile(input, { targets, ...typecheck });
    const shown: TargetResult[] = [];
    const notes: string[][] = [];
    for (const tr of result.targets) {
      let final = tr;
      const note: string[] = [];
      // assisted mode (X6): a model-written result replaces the compiler's only when it passed every gate
      if (values.ai && tr.status !== 'clean') {
        const r = await repair(input, { target: tr.target, provider, ...(values.model ? { model: values.model } : {}), ...typecheck, verifyOptions: render });
        if (r.accepted) {
          final = r.result;
          // the attempts rejected before the accepted one, each with the gate that stopped it
          if (r.attempts.length > 1) note.push('    assisted mode attempts:', ...attemptLines(r));
        } else if (r.skipped) note.push(`    assisted mode: ${r.skipped}`);
        else if (r.triggered) note.push(`    assisted mode: no attempt passed every gate; the compiler's output is kept unchanged`, ...attemptLines(r));
      }
      shown.push(final);
      notes.push(note);
    }
    const status = worst(shown.map((t) => t.status));
    const lines = [`${result.file}: ${status}`];
    for (const [i, tr] of shown.entries()) {
      lines.push(`  ${tr.target}${EXPERIMENTAL.includes(tr.target) ? ' (experimental)' : ''}: ${tr.status}, ${tr.validated ? 'passes' : 'FAILS'} its compiler, ${tr.files.length} files${tr.fidelity ? `, fidelity ${tr.fidelity.score}/100` : ''}`);
      for (const d of tr.diagnostics.filter((x) => x.severity !== 'info')) lines.push(`    [${d.severity}] ${d.code}${d.file ? ` ${d.file}${d.line ? `:${d.line}` : ''}` : ''}: ${d.message}`);
      lines.push(...(notes[i] ?? []));
      if (values.out) for (const f of tr.files) writeInside(join(resolve(values.out), tr.target), f.path, f.contents);
    }
    if (values.out) lines.push(`written to ${resolve(values.out)}`);
    out(json, { ...result, status, targets: shown }, lines.join('\n'));
    return status === 'unsupported' ? 2 : 0;
  }

  if (command === 'batch') {
    // --corpus: a JSON file listing the sub-folders to compile, as --include takes them
    const include = values.corpus !== undefined ? readFolderList(values.corpus) : values.include?.split(',').map((s) => s.trim());
    const exclude = values.exclude?.split(',').map((s) => s.trim());
    const targets = list(values.target, TARGETS) as Target[] | undefined;
    // assisted mode (X6): each refused web target is offered to the model, kept only if it passes every gate
    const assist = values.ai ? { assist: { provider, ...(values.model ? { model: values.model } : {}), verifyOptions: render } } : {};
    const options = { ...(include ? { include } : {}), ...(exclude ? { exclude } : {}), ...(targets ? { targets } : {}), ...(values.out ? { outDir: values.out } : {}), ...typecheck, ...(fileTimeoutMs ? { fileTimeoutMs } : {}), ...assist };
    const report = json ? await batch(input, options) : await runBatch(input, options, (done, total, file) => process.stderr.write(`\r${done}/${total} ${file.slice(-60).padEnd(60)}`));
    if (!json) process.stderr.write('\n');
    if (values.report) writeFileSync(resolve(values.report), `${JSON.stringify(report, null, 2)}\n`);
    // small enough for git: one line per file, so a re-run shows as a readable diff
    if (values.summary) {
      const { entries, ...head } = summarizeReport(report);
      const lines = entries.map((e) => `    ${JSON.stringify(e)}`).join(',\n');
      writeFileSync(resolve(values.summary), `${JSON.stringify(head, null, 2).replace(/\n}$/, ',')}\n  "entries": [\n${lines}\n  ]\n}\n`);
    }
    const t = report.totals;
    const row = (name: string, c: { clean: number; partial: number; unsupported: number; bridged?: number; assisted?: number }) => `  ${name.padEnd(13)} clean ${String(c.clean).padStart(4)}  partial ${String(c.partial).padStart(4)}  unsupported ${String(c.unsupported).padStart(4)}${c.bridged === undefined ? '' : `  bridged ${String(c.bridged).padStart(4)}`}${c.assisted === undefined ? '' : `  assisted ${String(c.assisted).padStart(4)}`}`;
    // a target the run left out (Angular without its optional packages) is one line that says so, not a row of zeros
    const leftOut = new Map((report.skippedTargets ?? []).map((s) => [s.target, s.reason]));
    const ran = TARGETS.filter((target) => !leftOut.has(target));
    const text = [
      `${t.files} files`,
      ...ran.map((target) => row(target, t.byTarget[target])),
      row(leftOut.size ? 'all that ran' : 'all targets', t.allTargets),
      ...[...leftOut].map(([target, reason]) => `  ${target.padEnd(13)} ${reason}`),
      `  output failing its compiler: ${ran.map((target) => `${target} ${t.validationFailures[target]}`).join(', ')}`,
      'top causes:',
      ...report.topCauses.slice(0, 12).map((c) => `  ${String(c.files).padStart(4)} files  [${c.severity}] ${c.code}`),
    ].join('\n');
    out(json, report, text);
    return 0;
  }

  if (command === 'verify') {
    const targets = list(values.target, ['vue', 'svelte', 'angular']) as WebTarget[] | undefined;
    const checks = { ...(steps ? { steps } : {}), ...(values['auto-steps'] ? { autoSteps: true } : {}), ...(values.unmount ? { unmount: true } : {}), ...(values.fonts ? { fonts: true } : {}) };
    const result = await verify(input, { ...render, ...checks, ...(targets ? { targets } : {}), ...(values['report-dir'] ? { reportDir: values['report-dir'] } : {}) });
    const lines = verifyLines(result);
    if (result.discoveredSteps) lines.splice(1, 0, `  auto-steps: ${result.discoveredSteps.length} step(s) discovered on the React page${result.discoveredSteps.length ? `: ${result.discoveredSteps.map((s) => s.name).join(', ')}` : ''}`);
    // assisted mode replays the very script that was compared, discovered or given
    const script = steps ?? result.discoveredSteps;
    let lowest = result.minMatch;
    const repairs: RepairResult[] = [];
    if (values.ai && result.minMatch < 0.99) {
      // assisted mode (X6) for each target under 99% on its own; the run passes only if every target ends at 99% or more
      lowest = 1;
      for (const target of new Set(result.comparisons.map((c) => c.target))) {
        const own = Math.min(...result.comparisons.filter((c) => c.target === target).map((c) => c.match));
        if (own >= 0.99) {
          lowest = Math.min(lowest, own);
          continue;
        }
        const r = await repair(input, { target, provider, ...(values.model ? { model: values.model } : {}), verify: true, verifyOptions: { ...render, ...(script?.length ? { steps: script } : {}) } });
        repairs.push(r);
        lowest = Math.min(lowest, r.accepted ? (r.finalScore ?? 0) : own);
        lines.push(`  ${target} assisted mode: ${r.accepted ? `a model-written result passed every gate (lowest match ${((r.finalScore ?? 0) * 100).toFixed(2)}%); status assisted` : r.skipped ? r.skipped : r.triggered ? "no attempt passed every gate; the compiler's output is kept unchanged" : 'not started (the output already passes the browser gate)'}`);
        lines.push(...attemptLines(r));
        if (r.accepted && values.out) for (const f of r.files) writeInside(join(resolve(values.out), target), f.path, f.contents);
      }
      if (values.out && repairs.some((r) => r.accepted)) lines.push(`  assisted files written to ${resolve(values.out)}`);
    }
    out(json, repairs.length ? { ...result, repairs } : result, lines.join('\n'));
    // a target that leaves running what React does not fails the run, like a low match does
    const leaks = (result.leaks ?? []).some((l) => l.framework !== 'react' && !l.clean) || result.diagnostics.some((d) => d.code === 'unmount-failed');
    return lowest >= 0.99 && !leaks ? 0 : 3;
  }

  // the four gates on a candidate; exit 0 when all pass, 3 when one fails
  if (command === 'gate') {
    const targets = list(values.target, ['vue', 'svelte', 'angular']) as WebTarget[] | undefined;
    const target = targets?.[0];
    if (!target || targets.length !== 1) throw new Error('gate needs exactly one --target: vue, svelte or angular.');
    const candidates = values.candidate ?? [];
    if (!candidates.length) throw new Error('gate needs --candidate <file> (once per file).');
    const r = await gate(input, candidates, { target, ...render, ...(steps ? { steps } : {}), ...(values['auto-steps'] ? { autoSteps: true } : {}) });
    out(json, r, gateLines(r).join('\n'));
    return r.passed ? 0 : 3;
  }

  // a shadcn-format registry item into this project; exit 0 when written, 2 when a file stays unsupported, 1 otherwise
  if (command === 'add') {
    const targets = list(values.target, ['vue', 'svelte', 'angular']) as WebTarget[] | undefined;
    if (targets && targets.length !== 1) throw new Error('add takes one --target: vue, svelte or angular.');
    const r = await addFromRegistry(input, {
      ...(targets?.[0] ? { target: targets[0] } : {}),
      ...(values.out ? { out: values.out } : {}),
      ...(values.overwrite ? { overwrite: true } : {}),
      ...(values.bridge ? { bridge: true } : {}),
      ...(values['no-typecheck'] ? { typecheck: false } : {}),
      ...(values.ai ? { ai: { provider, ...(values.model ? { model: values.model } : {}) } } : {}),
    });
    out(json, r, addLines(r).join('\n'));
    return r.status === 'unsupported' ? 2 : r.refused ? 1 : 0;
  }

  // a folder of React components as registries for Vue, Svelte and Angular; exit 0 when items were written, 2 when none was,
  // 3 when --verify finds a component under 99% or leaking
  if (command === 'publish') {
    for (const flag of ['corpus', 'report', 'summary', 'export', 'props', 'states', 'report-dir', 'provider', 'model'] as const) {
      if (values[flag] !== undefined) throw new Error(`--${flag} does not apply to publish.`);
    }
    if (!values.out) throw new Error('publish needs --out <dir>: where the registries and the scorecard are written.');
    const targets = list(values.target, ['vue', 'svelte', 'angular']) as WebTarget[] | undefined;
    const include = values.include?.split(',').map((s) => s.trim());
    const exclude = values.exclude?.split(',').map((s) => s.trim());
    const r = await publish(input, {
      out: values.out,
      ...(targets ? { targets } : {}),
      ...(values['base-url'] ? { baseUrl: values['base-url'] } : {}),
      ...(values.verify ? { verify: true } : {}),
      ...(include ? { include } : {}),
      ...(exclude ? { exclude } : {}),
      ...(values['no-typecheck'] ? { typecheck: false } : {}),
      ...(fileTimeoutMs ? { fileTimeoutMs } : {}),
      ...(values.chrome ? { chrome: values.chrome } : {}),
      ...(json ? {} : { onProgress: (m: string) => process.stderr.write(`\r${m.slice(0, 78).padEnd(78)}`) }),
    });
    if (!json) process.stderr.write(`\r${''.padEnd(78)}\r`);
    out(json, r, publishLines(r).join('\n'));
    const published = r.registries.reduce((n, reg) => n + reg.items.length, 0);
    const failed = r.scorecard.components.some((c) => Object.values(c.targets).some((t) => t.verify && (t.verify.error || t.verify.lowestMatch < 0.99 || t.verify.leakFree === false || t.verify.pageErrors > 0)));
    return !published ? 2 : failed ? 3 : 0;
  }

  throw new Error(`Unknown command "${command}".\n\n${HELP}`);
}

main(process.argv.slice(2))
  .then((code) => {
    process.exitCode = code;
  })
  .catch(async (error: unknown) => {
    process.stderr.write(`antheo-morph: ${redact(errorMessage(error), envSecrets())}\n`);
    await cleanup.runAll().catch(() => undefined);
    process.exitCode = 1;
  });
