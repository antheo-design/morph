/*
  node scripts/benchmark.mjs [--only=id,id] [--targets=vue,svelte,angular] [--jobs=2] [--keep] [--react] [--no-steps] [--morph=dist] [--out=benchmark.json]

  The mainstream benchmark for @antheo/morph: everyday SaaS components (benchmark/components, written the way product
  teams write them: Tailwind, cn(), variant maps, forwardRef, ...props, controlled/uncontrolled state, Framer Motion),
  each converted to every web target and rendered beside React in a sandboxed headless Chrome with its manifest props,
  at rest, on hover and while pressed, and then, for a component with behaviour, after each step of its manifest script
  (clicks, typing, keys, waits), each step's shot compared with React's and its DOM state (aria states, values, focus)
  with React's. The verdicts are the ones scripts/morph-scorecard.mjs gives the Antheo library, over the worst of the
  fixed states and the steps, and nothing is skipped or softened:

    same        converted clean, passes the real compiler, never blank, and matches React at >= 99% in every state and step
    noted       the same, but converted partial: it renders like React with differences it states (the codes are listed)
    close       renders, but under 99% somewhere (the lowest state or step is reported)
    broken      converted, but failed to build or render, rendered blank, or could not carry out a step React carries out
                (the errors are reported)
    blocked     not converted clean or partial, or fails its compiler (the codes are reported)
    unmeasured  React itself renders nothing with the manifest props: no comparison is possible

  A step whose DOM state differs from React's (aria-expanded, a value, what has focus) is listed beside the verdict
  even when the pixels agree. A step React itself cannot carry out is a script error, printed apart: it says nothing
  about a target.

  --react renders React alone for every entry and lists any that are blank (a check on the benchmark, not on morph).
  --no-steps renders the fixed states only, as before the scripts existed.
  --keep writes each target's converted files to .benchmark/out/<target>/<id>/.

  Writes packages/morph/.benchmark/benchmark.json and prints a summary. Morph must be built (npm run build).
  Browsers are closed by morph after every component; at most --jobs components run at once.
*/
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const MORPH = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const BENCH = join(MORPH, 'benchmark');
const OUT = join(MORPH, '.benchmark');
const PASS = 0.99;

const arg = (name, fallback) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3) ?? fallback;
const only = arg('only', null)?.split(',');
const targets = arg('targets', 'vue,svelte,angular').split(',');
const jobs = Math.max(1, Math.min(2, Number(arg('jobs', '2'))));
const keep = process.argv.includes('--keep');
const reactOnly = process.argv.includes('--react');
const withSteps = !process.argv.includes('--no-steps');

// --morph=dist-<name> renders with another copy of the build (kept beside dist, so its packages resolve the same)
const morph = await import(pathToFileURL(join(MORPH, arg('morph', 'dist'), 'index.js')).href);
const verdictOf = await import(pathToFileURL(join(MORPH, arg('morph', 'dist'), 'verify', 'verdict.js')).href);
const manifest = JSON.parse(readFileSync(join(BENCH, 'manifest.json'), 'utf8'));
const entries = manifest.components.filter((e) => !only || only.includes(e.id));

const firstLine = (error) => String(error instanceof Error ? error.message : error).split('\n')[0].slice(0, 200);
const propsOf = (entry) => ({ ...(entry.props ?? {}), ...(entry.children ? { children: entry.children } : {}) });

/** React alone: is the benchmark component visible at rest, with its manifest props? */
async function reactCheck(entry) {
  const file = join(BENCH, entry.file);
  const compiled = await morph.compile(file, { targets: ['vue'], validate: false });
  const v = await morph.verify(file, { exportName: entry.export, props: propsOf(entry), fill: Boolean(entry.fill), targets: [], compiled });
  const idle = v.shots.find((s) => s.framework === 'react' && s.state === 'idle');
  return { id: entry.id, visible: Boolean(idle && idle.variance > 0 && idle.box.width > 0 && idle.box.height > 0), box: idle?.box, pageErrors: v.pageErrors.slice(0, 2) };
}

/** One component: compiled once, then rendered beside React (the same rules as the Antheo scorecard). */
async function score(entry) {
  const started = Date.now();
  const row = { id: entry.id, file: entry.file, component: entry.export, targets: {} };
  try {
    const file = join(BENCH, entry.file);
    const compiled = await morph.compile(file, { targets });
    if (keep) for (const tr of compiled.targets) for (const out of tr.files) {
      const p = join(OUT, 'out', tr.target, entry.id, out.path);
      mkdirSync(dirname(p), { recursive: true });
      writeFileSync(p, out.contents);
    }
    const renderable = [];
    const notes = {};
    for (const tr of compiled.targets) {
      const codes = [...new Set(tr.diagnostics.filter((d) => d.severity !== 'info').map((d) => d.code))];
      if ((tr.status === 'clean' || tr.status === 'partial') && tr.validated) {
        renderable.push(tr.target);
        if (tr.status === 'partial') notes[tr.target] = codes;
      }
      else row.targets[tr.target] = { verdict: 'blocked', status: tr.status, validated: tr.validated, codes, errorCodes: [...new Set(tr.diagnostics.filter((d) => d.severity === 'error').map((d) => d.code))], first: tr.diagnostics.find((d) => d.severity === 'error')?.message?.slice(0, 200) };
    }
    if (renderable.length) {
      const steps = withSteps && entry.steps?.length ? entry.steps : null;
      const run = (ts) => morph.verify(file, { exportName: entry.export, props: propsOf(entry), fill: Boolean(entry.fill), targets: ts, compiled, ...(steps ? { steps } : {}) });
      const pct = (m) => Number((m * 100).toFixed(2));
      const take = (v, ts) => {
        // a step React itself cannot carry out is the script's fault: kept apart, it says nothing about a target
        const scriptErrors = v.diagnostics.filter((d) => d.code === 'step-script').map((d) => d.message);
        if (scriptErrors.length) row.scriptErrors = [...new Set([...(row.scriptErrors ?? []), ...scriptErrors])];
        // with no React render there is no reference: every target says so, whatever its own run did
        const unmeasured = verdictOf.unmeasuredReason(v);
        for (const t of ts) {
          const comps = v.comparisons.filter((c) => c.target === t);
          const stepComps = (v.steps ?? []).filter((c) => c.target === t);
          const errors = v.diagnostics.filter((d) => d.target === t && d.severity === 'error').map((d) => `${d.code}: ${d.message}`);
          // the worst of the fixed states and the steps (steps only when the entry has a script)
          const all = [...comps, ...stepComps];
          const match = all.length ? Math.min(...all.map((c) => c.match)) : 0;
          const states = Object.fromEntries(comps.map((c) => [c.state, pct(c.match)]));
          const worst = stepComps.length ? stepComps.reduce((a, b) => (b.match < a.match ? b : a)) : null;
          const mismatches = stepComps.filter((c) => c.state.length).map((c) => `${c.step}: ${c.state.map((m) => `${m.fact} ${m.actual === null ? 'missing' : JSON.stringify(m.actual)} (React ${m.react === null ? 'missing' : JSON.stringify(m.react)})`).join('; ')}`);
          const stepInfo = steps
            ? {
                steps: Object.fromEntries(stepComps.map((c) => [c.step, pct(c.match)])),
                ...(worst ? { worstStep: { step: worst.step, match: pct(worst.match), ...(worst.failure ? { failure: worst.failure } : {}) } } : {}),
                ...(mismatches.length ? { stateMismatches: mismatches } : {}),
              }
            : {};
          const pageErrors = v.pageErrors.filter((e) => e.startsWith(`${t}:`));
          row.targets[t] = unmeasured ? { verdict: 'unmeasured', reason: unmeasured } : !comps.length || errors.length ? { verdict: 'broken', errors: [...errors, ...pageErrors].slice(0, 3), ...stepInfo } : { verdict: match >= PASS ? (notes[t] ? 'noted' : 'same') : 'close', ...(notes[t] ? { notes: notes[t] } : {}), match: pct(match), states, ...stepInfo, ...(pageErrors.length ? { pageErrors: pageErrors.slice(0, 2) } : {}) };
        }
      };
      try {
        take(await run(renderable), renderable);
      } catch {
        // one framework failing to render stops the run: each is rendered on its own, so it cannot sink the others
        for (const t of renderable) {
          try {
            take(await run([t]), [t]);
          } catch (error) {
            row.targets[t] = { verdict: 'broken', errors: [firstLine(error)] };
          }
        }
      }
    }
  } catch (error) {
    for (const t of targets) row.targets[t] ??= { verdict: 'broken', errors: [firstLine(error)] };
  } finally {
    row.seconds = Math.round((Date.now() - started) / 100) / 10;
  }
  return row;
}

/** Runs `fn` over the entries, at most `jobs` at once, printing a line for each. */
async function pool(fn, line) {
  const rows = [];
  let next = 0;
  await Promise.all(
    Array.from({ length: jobs }, async () => {
      while (next < entries.length) {
        const entry = entries[next++];
        const row = await fn(entry);
        rows.push(row);
        console.log(`${String(rows.length).padStart(3)}/${entries.length} ${entry.id}${line(row)}`);
      }
    }),
  );
  return rows.sort((a, b) => a.id.localeCompare(b.id));
}

const started = Date.now();

if (reactOnly) {
  const rows = await pool(reactCheck, (r) => `: ${r.visible ? 'visible' : 'BLANK'} ${r.box ? `${Math.round(r.box.width)}x${Math.round(r.box.height)}` : ''}${r.pageErrors.length ? ` ${r.pageErrors[0]}` : ''}`);
  const blank = rows.filter((r) => !r.visible);
  console.log(`\n${rows.length - blank.length}/${rows.length} render in React${blank.length ? `; blank: ${blank.map((r) => r.id).join(', ')}` : ''} (${Math.round((Date.now() - started) / 1000)}s)`);
  process.exit(blank.length ? 1 : 0);
}

const rows = await pool(score, (r) => ` (${r.seconds}s): ${targets.map((t) => `${t} ${r.targets[t]?.verdict ?? '?'}${r.targets[t]?.match !== undefined ? ` ${r.targets[t].match}` : ''}`).join(' · ')}`);
const VERDICTS = ['same', 'noted', 'close', 'broken', 'blocked', 'unmeasured'];
const summary = Object.fromEntries(targets.map((t) => [t, rows.reduce((acc, r) => ({ ...acc, [r.targets[t]?.verdict ?? 'missing']: (acc[r.targets[t]?.verdict ?? 'missing'] ?? 0) + 1 }), {})]));

// what stands in the way: blocking (error) codes per target (one count per component), and every render failure
const blocking = Object.fromEntries(targets.map((t) => {
  const counts = {};
  for (const r of rows) {
    const cell = r.targets[t];
    if (cell?.verdict !== 'blocked') continue;
    // errors only: a warning on a blocked component is a stated difference, not what blocks it
    for (const code of cell.errorCodes ?? []) (counts[code] ??= { code, components: 0, example: r.id }).components++;
    if (!cell.errorCodes?.length) (counts['(no error code)'] ??= { code: '(no error code)', components: 0, example: r.id }).components++;
  }
  return [t, Object.values(counts).sort((a, b) => b.components - a.components)];
}));
const failures = rows.flatMap((r) => targets.filter((t) => ['broken', 'close', 'unmeasured'].includes(r.targets[t]?.verdict)).map((t) => ({ id: r.id, target: t, ...r.targets[t] })));

const seconds = Math.round((Date.now() - started) / 1000);
mkdirSync(OUT, { recursive: true });
writeFileSync(
  join(OUT, arg('out', 'benchmark.json')),
  JSON.stringify({ generatedAt: new Date().toISOString(), morph: arg('morph', 'dist'), steps: withSteps, pass: PASS, targets, components: rows.length, minutes: Math.round(seconds / 6) / 10, summary, blocking, failures, rows }, null, 2),
);

console.log(`\n${rows.length} components in ${seconds}s\n`);
console.log(['target'.padEnd(8), ...VERDICTS.map((v) => v.padStart(10))].join(' '));
for (const t of targets) console.log([t.padEnd(8), ...VERDICTS.map((v) => String(summary[t][v] ?? 0).padStart(10))].join(' '));
for (const t of targets) {
  const top = blocking[t].slice(0, 8);
  if (top.length) console.log(`\n${t} blocked by: ${top.map((b) => `${b.code} ${b.components} (${b.example})`).join(', ')}`);
}
if (failures.length) {
  console.log('\nrender failures and near misses:');
  for (const f of failures) console.log(`  ${f.target.padEnd(8)} ${f.id}: ${f.verdict}${f.match !== undefined ? ` ${f.match}% ${JSON.stringify(f.states)}` : ''}${f.errors ? ` ${f.errors[0]}` : f.reason ? ` ${f.reason}` : ''}`);
}
// page errors do not change a verdict (the scorecard's rule), but a click that throws is worth seeing
const thrown = rows.flatMap((r) => targets.filter((t) => r.targets[t]?.pageErrors?.length).map((t) => `  ${t.padEnd(8)} ${r.id} (${r.targets[t].verdict}): ${r.targets[t].pageErrors[0].split('\n')[0].slice(0, 160)}`));
if (thrown.length) console.log(`\npage errors on rendered components:\n${thrown.join('\n')}`);
if (withSteps) {
  // per component and target: the worst step when it is under the bar or could not be carried out, and every step whose
  // DOM state differs from React's (even where the pixels agree)
  const lines = rows.flatMap((r) =>
    targets.flatMap((t) => {
      const cell = r.targets[t];
      if (!cell?.worstStep && !cell?.stateMismatches) return [];
      const worst = cell.worstStep && (cell.worstStep.match < PASS * 100 || cell.worstStep.failure) ? ` worst step "${cell.worstStep.step}" ${cell.worstStep.match}%${cell.worstStep.failure ? ` (${cell.worstStep.failure})` : ''}` : '';
      const state = cell.stateMismatches ? ` state: ${cell.stateMismatches.join(' | ')}` : '';
      return worst || state ? [`  ${t.padEnd(8)} ${r.id} (${cell.verdict}):${worst}${state}`.slice(0, 600)] : [];
    }),
  );
  console.log(lines.length ? `\nsteps that fall short of React:\n${lines.join('\n')}` : '\nevery scripted step matches React');
  const scripts = rows.filter((r) => r.scriptErrors?.length);
  if (scripts.length) console.log(`\nscript errors (React itself cannot carry out the step: fix the manifest):\n${scripts.map((r) => `  ${r.id}: ${r.scriptErrors.join(' | ')}`).join('\n')}`);
}
console.log(`\nwrote ${join(OUT, arg('out', 'benchmark.json'))}`);
