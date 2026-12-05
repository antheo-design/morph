import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
import { REKA_CSS_VARIABLES, VUE_RADIX } from '../../src/targets/vue/radix/index.js';
import { RADIX_PACKAGES } from '../../src/ir/radix.js';
import { PACKAGE_ROOT } from '../helpers.js';

/**
 * Vue's map of Radix (targets/vue/radix) checked against the installed type declarations, so it cannot rot or hold a
 * guess: every reka-ui part it names is exported, every prop it maps to is a prop of that part, every event a listener of
 * it (`update:open` → `onUpdate:open` in its props), every rest-props type it casts to (`DialogContentProps`) exported;
 * and on the React side every Radix part it maps is a part of that Radix package and every React prop and callback it
 * maps is a prop of that part.
 */

/** `dropdown-menu` → `DropdownMenu`: the unified radix-ui package's export. */
const pascal = (pkg: string): string => pkg.replace(/(^|-)([a-z])/g, (_, _dash: string, c: string) => c.toUpperCase());

interface Probe {
  checker: ts.TypeChecker;
  file: ts.SourceFile;
  /** the type of a declared constant of the probe file */
  typeOf(name: string): ts.Type;
  exported: Set<string>;
}

function probe(): { p: Probe; remove: () => void } {
  // inside the package, so the probe resolves its node_modules
  const dir = mkdtempSync(join(PACKAGE_ROOT, '.radix-map-probe-'));
  const lines = ["import type * as React from 'react';", "import * as Reka from 'reka-ui';", "import * as Radix from 'radix-ui';", 'export type Keep = [typeof Reka, typeof Radix];'];
  let i = 0;
  for (const [pkg, parts] of Object.entries(VUE_RADIX)) {
    for (const [part, map] of Object.entries(parts)) {
      const reka = `reka${i}`;
      const react = `react${i}`;
      i++;
      lines.push(`declare const ${reka}: typeof Reka.${map.name};`);
      lines.push(`declare const ${react}: React.ComponentProps<typeof Radix.${pascal(pkg)}.${part}>;`);
    }
  }
  const path = join(dir, 'probe.ts');
  writeFileSync(path, lines.join('\n') + '\n');
  const program = ts.createProgram([path], { strict: true, noEmit: true, skipLibCheck: true, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX });
  const checker = program.getTypeChecker();
  const file = program.getSourceFile(path);
  assert.ok(file);
  const decls = new Map<string, ts.VariableDeclaration>();
  for (const stmt of file.statements) if (ts.isVariableStatement(stmt)) for (const d of stmt.declarationList.declarations) if (ts.isIdentifier(d.name)) decls.set(d.name.text, d);
  const rekaImport = file.statements.find((s): s is ts.ImportDeclaration => ts.isImportDeclaration(s) && ts.isStringLiteral(s.moduleSpecifier) && s.moduleSpecifier.text === 'reka-ui');
  assert.ok(rekaImport);
  const rekaModule = checker.getSymbolAtLocation(rekaImport.moduleSpecifier);
  assert.ok(rekaModule, 'reka-ui resolves');
  const exported = new Set(checker.getExportsOfModule(rekaModule).map((s) => s.name));
  const p: Probe = {
    checker,
    file,
    exported,
    typeOf(name) {
      const d = decls.get(name);
      assert.ok(d, name);
      return checker.getTypeAtLocation(d.name);
    },
  };
  return { p, remove: () => rmSync(dir, { recursive: true, force: true }) };
}

/** A Vue component's props, listeners included (`onUpdate:open`): its instance's `$props`, or a generic one's first parameter. */
function vueProps(p: Probe, type: ts.Type): Set<string> {
  const ctor = type.getConstructSignatures()[0];
  if (ctor) {
    const props = ctor.getReturnType().getProperty('$props');
    assert.ok(props, 'a component instance has $props');
    return new Set(p.checker.getTypeOfSymbolAtLocation(props, p.file).getProperties().map((s) => s.name));
  }
  const call = type.getCallSignatures()[0];
  const first = call?.parameters[0];
  assert.ok(first, 'a generic component takes its props first');
  return new Set(p.checker.getApparentType(p.checker.getTypeOfSymbolAtLocation(first, p.file)).getProperties().map((s) => s.name));
}

test('radix map (Vue): every part, prop and event exists in reka-ui and in Radix', () => {
  const { p, remove } = probe();
  try {
    let i = 0;
    let checked = 0;
    for (const [pkg, parts] of Object.entries(VUE_RADIX)) {
      for (const [part, map] of Object.entries(parts)) {
        const at = `${pkg} ${part} → ${map.name}`;
        assert.equal(map.from, 'reka-ui', at);
        assert.ok(p.exported.has(map.name), `${at}: reka-ui exports ${map.name}`);
        const reka = vueProps(p, p.typeOf(`reka${i}`));
        const react = p.typeOf(`react${i}`);
        i++;
        // Accordion's props are a union (type 'single' | 'multiple'): a prop of either member counts
        const members = react.isUnion() ? react.types : [react];
        const hasReact = (name: string): boolean => members.some((m) => p.checker.getPropertyOfType(p.checker.getApparentType(m), name) !== undefined);
        for (const [reactProp, target] of Object.entries(map.props)) {
          assert.ok(hasReact(reactProp), `${at}: Radix ${part} has the prop ${reactProp}`);
          if (typeof target === 'string') assert.ok(reka.has(target), `${at}: reka-ui's ${map.name} has the prop ${target}`);
          checked++;
        }
        for (const [handler, event] of Object.entries(map.events)) {
          assert.ok(hasReact(handler), `${at}: Radix ${part} has the callback ${handler}`);
          const listener = `on${event.charAt(0).toUpperCase()}${event.slice(1)}`;
          assert.ok(reka.has(listener), `${at}: reka-ui's ${map.name} emits ${event}`);
          checked++;
        }
        if (map.asChild) {
          assert.ok(hasReact('asChild'), `${at}: Radix ${part} takes asChild`);
          assert.ok(reka.has('asChild'), `${at}: reka-ui's ${map.name} takes as-child`);
        }
        // the rest props of a wrapper spread onto the part are typed as reka's props of it
        const propsType = map.propsType ?? `${map.name}Props`;
        if (map.name !== 'Slot') assert.ok(p.exported.has(propsType), `${at}: reka-ui exports ${propsType}`);
        // a guarded payload is typed by reka's emits type of the part
        if (map.definedPayload?.length) assert.ok(p.exported.has(`${map.name}Emits`), `${at}: reka-ui exports ${map.name}Emits`);
        for (const handler of map.definedPayload ?? []) assert.ok(handler in map.events, `${at}: ${handler} is a mapped callback`);
      }
    }
    assert.ok(checked > 120, `checked ${checked} props and events`);
  } finally {
    remove();
  }
});

test('radix map (Vue): every package but Slot (converted by asChild instead), each in reka-ui', () => {
  assert.deepEqual(Object.keys(VUE_RADIX).sort(), RADIX_PACKAGES.filter((p) => p !== 'slot').sort());
});

test('radix map (Vue): every --reka- CSS variable the map renames to is one reka-ui sets', () => {
  const code: string[] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir)) {
      const path = join(dir, entry);
      if (statSync(path).isDirectory()) walk(path);
      else if (entry.endsWith('.js')) code.push(readFileSync(path, 'utf8'));
    }
  };
  walk(join(PACKAGE_ROOT, 'node_modules', 'reka-ui', 'dist'));
  const all = code.join('\n');
  for (const suffix of REKA_CSS_VARIABLES) assert.ok(all.includes(`--reka-${suffix}`), `reka-ui sets --reka-${suffix}`);
  const radix = readFileSync(join(PACKAGE_ROOT, 'node_modules', '@radix-ui', 'react-select', 'dist', 'index.mjs'), 'utf8');
  assert.ok(radix.includes('--radix-select-trigger-width'), 'Radix sets the variable the map renames');
});
