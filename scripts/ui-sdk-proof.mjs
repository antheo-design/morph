/*
  node scripts/ui-sdk-proof.mjs [--pilots] [--site] [--targets=vue,svelte,angular] [--out=ui-sdk-proof.json] [files...]

  The browser proof of morph's UI SDK map (ir/ui-sdk). Run it through the one-browser lock in the maintainers' monorepo:
  node ../../scripts/ui-sdk/browser-lock.mjs node scripts/ui-sdk-proof.mjs --pilots --site

  --pilots  the pilots' fixtures (tests/fixtures/ui-sdk: the menu, the dropdown and the command palette), each converted
            to every target and rendered beside React, at rest and after each scripted step (pointer and keyboard), and
            after each agent action: a button the page adds outside the component runs `createAgent().act(...)` on the
            component when the pointer enters it, so an agent's open, select, setValue, setQuery or run is compared with
            React's exactly as a person's step is.
  --site    every component of ../../src/components that renders UI SDK parts (imports @ui-sdk/react/primitive): its
            Demo.tsx beside it when there is one (the demo renders the component), else the file itself with no props;
            a script discovered on the React page (auto steps).
  files     more component files to prove as --site does.

  Verdicts, per target, as the benchmark gives them: same (clean, compiles, never blank, >= 99% in every state and
  step), noted (the same, converted partial), close (renders, under 99% somewhere), broken (fails to build or render,
  or a step React carries out fails), blocked (not converted, with the error codes). Writes .benchmark/<out> and prints
  a table. Morph must be built (npm run build).
*/
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const MORPH = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SITE = resolve(MORPH, '..', '..', 'src', 'components');
const FIXTURES = join(MORPH, 'tests', 'fixtures', 'ui-sdk');
const PASS = 0.99;
const arg = (name, fallback) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3) ?? fallback;
const targets = arg('targets', 'vue,svelte,angular').split(',');
const outName = arg('out', 'ui-sdk-proof.json');
const files = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const morph = await import(pathToFileURL(join(MORPH, 'dist', 'index.js')).href);

/** The page-side agent buttons for a fixture (tests/fixtures/ui-sdk/agent-actions.json). */
export function agentProbe(spec) {
  const buttons = spec.actions.map(([label, action, args]) => `  add(${JSON.stringify(label)}, ${JSON.stringify(action)}, ${JSON.stringify(args)});`).join('\n');
  return `import { createAgent as __morphCreateAgent } from '@ui-sdk/core/agent';
{
  const agent = __morphCreateAgent();
  const bar = document.createElement('div');
  bar.setAttribute('style', 'position:fixed;right:0;top:0;display:flex;flex-direction:column;gap:2px;font:10px sans-serif;z-index:2147483647');
  const add = (label, action, args) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    b.addEventListener('pointerenter', () => run(label, action, args));
    bar.append(b);
  };
  const run = async (label, action, args) => {
    const entry = agent.snapshot().find((c) => c.component === ${JSON.stringify(spec.component)});
    if (!entry) return console.error('agent: ' + label + ': the component is not in the snapshot');
    const r = await agent.act({ steps: [{ ref: entry.ref, action, args }] });
    if (!r.ok) console.error('agent: ' + label + ': ' + (r.error && r.error.message));
  };
  if (${JSON.stringify(spec.trigger ?? 'hover')} === 'key') {
    // a modal dialog makes the page outside it inert: each PageDown runs the next action, kept from the page
    const actions = ${JSON.stringify(spec.actions)};
    let next = 0;
    window.addEventListener('keydown', (e) => {
      if (e.key !== 'PageDown') return;
      e.preventDefault();
      e.stopImmediatePropagation();
      const a = actions[next++];
      if (a) run(a[0], a[1], a[2]);
    }, true);
  }
${buttons}
  document.body.append(bar);
}
`;
}

/** Every .tsx under a folder that imports the React adapter's createParts. */
function siteFiles(dir) {
  const out = [];
  const walk = (d) => {
    for (const name of readdirSync(d)) {
      const full = join(d, name);
      if (statSync(full).isDirectory()) walk(full);
      else if (name.endsWith('.tsx') && readFileSync(full, 'utf8').includes("'@ui-sdk/react/primitive'")) out.push(full);
    }
  };
  walk(dir);
  return out.sort();
}

/**
 * The component to render: a file's default export when it has one (a Demo), else the exported function named as the
 * file (`ExpandingSearch.tsx` → ExpandingSearch), else its first exported function component.
 */
function exportOf(file) {
  const code = readFileSync(file, 'utf8');
  if (/export default function/.test(code)) return undefined;
  const base = basename(file).replace(/\.tsx$/, '');
  if (new RegExp(`export (?:function|const) ${base}(?![\\w$])`).test(code)) return base;
  return /export function ([A-Z]\w*)/.exec(code)?.[1];
}

const pct = (m) => `${(m * 100).toFixed(2)}`;

async function prove(entry) {
  const started = Date.now();
  const row = { id: entry.id, file: relative(MORPH, entry.file).split('\\').join('/'), export: entry.exportName, targets: {} };
  let compiled;
  try {
    compiled = await morph.compile(entry.file, { targets });
  } catch (error) {
    for (const t of targets) row.targets[t] = { verdict: 'broken', errors: [String(error?.message ?? error).split('\n')[0]] };
    return row;
  }
  const renderable = [];
  for (const tr of compiled.targets) {
    const errors = tr.diagnostics.filter((d) => d.severity === 'error');
    if (tr.status === 'unsupported' || errors.length) {
      row.targets[tr.target] = { verdict: 'blocked', codes: [...new Set(errors.map((d) => d.code))], errors: errors.slice(0, 4).map((d) => `${d.code}${d.line ? `:${d.line}` : ''} ${d.message.slice(0, 220)}`) };
    } else renderable.push(tr.target);
  }
  if (renderable.length) {
    let r;
    try {
      r = await morph.verify(entry.file, { exportName: entry.exportName, targets: renderable, compiled, states: ['idle'], ...(entry.steps ? { steps: entry.steps } : { autoSteps: true }), ...(entry.probe ? { probe: entry.probe } : {}), ...(entry.viewport ? entry.viewport : {}), ...(entry.fill ? { fill: true } : {}) });
    } catch (error) {
      for (const t of renderable) row.targets[t] = { verdict: 'broken', errors: [String(error?.message ?? error).split('\n')[0]] };
      return row;
    }
    const reactIdle = r.shots.find((s) => s.framework === 'react' && s.state === 'idle');
    for (const t of renderable) {
      const tr = compiled.targets.find((x) => x.target === t);
      const idle = r.comparisons.filter((c) => c.target === t);
      const steps = (r.steps ?? []).filter((s) => s.target === t);
      const failures = steps.filter((s) => s.failure !== undefined).map((s) => `${s.step}: ${s.failure}`);
      const blank = [...r.shots, ...(r.stepShots ?? [])].filter((s) => s.framework === t && !(s.variance > 0 && s.box.width > 0 && s.box.height > 0));
      const worst = Math.min(...idle.map((c) => c.match), ...steps.map((s) => s.match));
      const dom = steps.flatMap((s) => s.state.map((m) => `${s.step}: ${m.fact} react=${m.react} ${t}=${m.actual}`));
      const errors = r.pageErrors.filter((e) => !/Failed to load resource/.test(e));
      let verdict;
      if (!reactIdle || !(reactIdle.variance > 0)) verdict = 'unmeasured';
      else if (failures.length || blank.length || !idle.length) verdict = 'broken';
      else if (worst < PASS) verdict = 'close';
      else verdict = tr.status === 'clean' ? 'same' : 'noted';
      row.targets[t] = { verdict, worst: Number.isFinite(worst) ? Number(pct(worst)) : null, steps: steps.map((s) => ({ step: s.step, match: Number(pct(s.match)), changedInReact: s.changedInReact })), ...(failures.length ? { failures } : {}), ...(dom.length ? { dom } : {}), ...(errors.length ? { pageErrors: errors.slice(0, 4) } : {}), ...(tr.status !== 'clean' ? { warnings: [...new Set(tr.diagnostics.filter((d) => d.severity === 'warning').map((d) => d.code))] } : {}) };
    }
    row.scriptSteps = (r.discoveredSteps ?? entry.steps ?? []).length;
  }
  row.seconds = Math.round((Date.now() - started) / 1000);
  return row;
}

const entries = [];
if (process.argv.includes('--pilots')) {
  const agents = JSON.parse(readFileSync(join(FIXTURES, 'agent-actions.json'), 'utf8'));
  for (const name of ['PilotMenu', 'PilotSelect', 'PaletteDemo']) {
    entries.push({ id: `pilot:${name}`, file: join(FIXTURES, `${name}.tsx`), exportName: name.endsWith('Demo') ? name : `${name}Demo`, steps: JSON.parse(readFileSync(join(FIXTURES, `${name}.steps.json`), 'utf8')), probe: agentProbe(agents[name]), ...(agents[name].viewport ? { viewport: agents[name].viewport } : {}), ...(agents[name].fill ? { fill: true } : {}) });
  }
}
const site = [...(process.argv.includes('--site') && existsSync(SITE) ? siteFiles(SITE) : []), ...files.map((f) => resolve(f))];
for (const file of site) {
  const demo = join(dirname(file), 'Demo.tsx');
  const useDemo = existsSync(demo) && readFileSync(demo, 'utf8').includes(`./${file.split(/[\\/]/).pop().replace(/\.tsx$/, '')}'`);
  const target = useDemo ? demo : file;
  entries.push({ id: relative(SITE, file).split('\\').join('/'), file: target, exportName: exportOf(target) });
}

const rows = [];
for (const [i, entry] of entries.entries()) {
  const row = await prove(entry);
  rows.push(row);
  console.log(`${String(i + 1).padStart(3)}/${entries.length} ${entry.id} (${row.seconds ?? '?'}s): ${targets.map((t) => `${t} ${row.targets[t]?.verdict ?? '-'}${row.targets[t]?.worst !== undefined && row.targets[t]?.worst !== null ? ` ${row.targets[t].worst}` : ''}`).join(' · ')}`);
  for (const t of targets) {
    const x = row.targets[t];
    for (const line of [...(x?.errors ?? []), ...(x?.failures ?? []), ...(x?.pageErrors ?? []), ...(x?.dom ?? []).slice(0, 3)]) console.log(`        ${t}: ${line}`);
  }
}
const verdicts = ['same', 'noted', 'close', 'broken', 'blocked', 'unmeasured'];
console.log(`\n${'target'.padEnd(10)}${verdicts.map((v) => v.padStart(11)).join('')}`);
for (const t of targets) console.log(`${t.padEnd(10)}${verdicts.map((v) => String(rows.filter((r) => r.targets[t]?.verdict === v).length).padStart(11)).join('')}`);
mkdirSync(join(MORPH, '.benchmark'), { recursive: true });
writeFileSync(join(MORPH, '.benchmark', outName), JSON.stringify({ at: new Date().toISOString(), targets, rows }, null, 2));
console.log(`\nwrote ${join(MORPH, '.benchmark', outName)}`);
