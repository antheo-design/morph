import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import ts from 'typescript';
import { NG_GATED, NG_RADIX, NG_REFUSED, angularRadix } from '../../src/targets/angular/radix/index.js';
import { NG_CORES, NG_CORE_PREFIX } from '../../src/targets/angular/radix/cores/index.js';
import { RADIX_PACKAGES } from '../../src/ir/radix.js';
import { PACKAGE_ROOT } from '../helpers.js';

/**
 * Angular's map of Radix (targets/angular/radix) checked against the installed type declarations, so it cannot name
 * something that is not there: every radix-ng directive it names is exported by its entry point, selected by the attribute
 * it writes (on the element Radix renders, where the selector names one), exported under the name its template reference
 * uses; every input it binds is an input of that directive (by its public name), every output an output whose payload is
 * the type the map says; every state expression reads public members; and on the React side every Radix prop and
 * callback it maps is a prop of that Radix part.
 */

const pascal = (pkg: string): string => pkg.replace(/(^|-)([a-z])/g, (_, _dash: string, c: string) => c.toUpperCase());
const RADIX_NG = join(PACKAGE_ROOT, 'node_modules', '@radix-ng', 'primitives');

/** The top-level arguments of the generic after `start` (`<A, "b", { … }, …>`), as written. */
function genericArgs(text: string, start: number): string[] {
  const open = text.indexOf('<', start);
  const out: string[] = [];
  let depth = 0;
  let from = open + 1;
  for (let i = open + 1; i < text.length; i++) {
    const c = text[i];
    if (c === '<' || c === '{' || c === '[' || c === '(') depth++;
    else if (c === '>' || c === '}' || c === ']' || c === ')') {
      if (depth === 0) {
        out.push(text.slice(from, i).trim());
        return out;
      }
      depth--;
    } else if (c === ',' && depth === 0) {
      out.push(text.slice(from, i).trim());
      from = i + 1;
    }
  }
  return out;
}

/**
 * M3: a directive of morph's own Radix core (`morph:slider`), read from the source the core writes: its `@Directive`
 * selector and exportAs, its signal inputs (by public name: an alias where it has one) and outputs.
 */
function coreDeclaration(from: string, name: string): { selector: string; exportAs: string[]; inputs: Set<string>; outputs: Set<string> } {
  const files = NG_CORES[from.slice(NG_CORE_PREFIX.length)] ?? {};
  const text = Object.values(files)[0] ?? '';
  const at = text.indexOf(`export class ${name} `);
  assert.ok(at >= 0, `${from} declares ${name}`);
  const decorator = text.lastIndexOf('@Directive(', at);
  const head = text.slice(decorator, at);
  const next = text.indexOf('@Directive(', at);
  const body = text.slice(at, next < 0 ? undefined : next);
  return {
    selector: /selector: '([^']+)'/.exec(head)?.[1] ?? '',
    exportAs: [...head.matchAll(/exportAs: '([^']+)'/g)].map((m) => m[1] ?? ''),
    inputs: new Set([...body.matchAll(/readonly (\w+) = input<[^;]*?(?:\{ alias: '([^']+)' \})?\);/g)].map((m) => m[2] ?? m[1] ?? '')),
    outputs: new Set([...body.matchAll(/readonly (\w+) = output</g)].map((m) => m[1] ?? '')),
  };
}

/** A directive's declaration in its entry point's `.d.ts`: selector, exportAs, input public names, output names. */
function directiveDeclaration(from: string, name: string): { selector: string; exportAs: string[]; inputs: Set<string>; outputs: Set<string> } {
  if (from.startsWith(NG_CORE_PREFIX)) return coreDeclaration(from, name);
  const entry = from.replace('@radix-ng/primitives/', '');
  const text = readFileSync(join(RADIX_NG, 'types', `radix-ng-primitives-${entry}.d.ts`), 'utf8');
  assert.match(text, new RegExp(`export declare (abstract )?class ${name}\\b`), `${from} declares ${name}`);
  // (a generic directive is declared with its type arguments: `RdxRadioGroupDirective<any>`)
  const at = text.search(new RegExp(`ɵɵDirectiveDeclaration<${name}(<[^>]*>)?,`));
  assert.ok(at >= 0, `${name} is a directive`);
  const [, selector = '', exportAs = '', inputs = '', outputs = ''] = genericArgs(text, at);
  const own = {
    selector: selector.replace(/^"|"$/g, ''),
    exportAs: [...exportAs.matchAll(/"([^"]+)"/g)].map((m) => m[1] ?? ''),
    inputs: new Set([...inputs.matchAll(/"alias": "([^"]+)"/g)].map((m) => m[1] ?? '')),
    outputs: new Set([...outputs.matchAll(/"([^"]+)": "[^"]+"/g)].map((m) => m[1] ?? '')),
  };
  // a directive inherits the inputs and outputs of an abstract directive it extends in the same file
  // (`RdxToggleGroup extends RdxToggleGroupBase`, whose declaration holds `multiple`, `controlledValue`, `onValueChange`)
  const base = new RegExp(`export declare class ${name} extends (?:i\\w+\\.)?(\\w+)`).exec(text)?.[1];
  // (or in another entry point of the library: `RdxPopoverPositioner extends RdxPopperContentWrapper`)
  const baseFrom = base && text.includes(`ɵɵDirectiveDeclaration<${base},`) ? from : base ? entryDeclaring(base) : null;
  if (base && baseFrom) {
    const inherited = directiveDeclaration(baseFrom, base);
    for (const x of inherited.inputs) own.inputs.add(x);
    for (const x of inherited.outputs) own.outputs.add(x);
  }
  return own;
}

/** The entry point whose type declarations declare a directive (null: none). */
function entryDeclaring(name: string): string | null {
  for (const file of readdirSync(join(RADIX_NG, 'types'))) {
    if (!file.endsWith('.d.ts')) continue;
    if (readFileSync(join(RADIX_NG, 'types', file), 'utf8').includes(`ɵɵDirectiveDeclaration<${name},`)) return `@radix-ng/primitives/${file.replace(/^radix-ng-primitives-|\.d\.ts$/g, '')}`;
  }
  return null;
}

test('radix map (Angular): every directive, selector, exportAs, input and output exists in @radix-ng/primitives', () => {
  let checked = 0;
  for (const [pkg, parts] of Object.entries(NG_RADIX)) {
    assert.ok((RADIX_PACKAGES as readonly string[]).includes(pkg), `${pkg} is a Radix package`);
    for (const [part, map] of Object.entries(parts)) {
      const at = `${pkg} ${part}`;
      assert.equal(map.asChild, undefined, `${at}: asChild is not mapped on Angular`);
      if (!map.directive) {
        // a plain part writes Radix's own element and maps no callback
        assert.ok(map.plainAttrs, `${at}: a part without a directive computes Radix's attributes`);
        assert.deepEqual(Object.keys(map.outputs), [], `${at}: a plain part maps no callback`);
        continue;
      }
      const d = directiveDeclaration(map.directive.from, map.directive.name);
      // `[rdxToggle]` or `label[rdxLabel]`: the attribute selects it, on the element Radix renders where it names one
      const selectors = d.selector.split(',').map((s) => s.trim());
      assert.ok(selectors.some((s) => s === `[${map.directive?.attribute}]` || s === `${map.tag}[${map.directive?.attribute}]`), `${at}: ${d.selector} selects <${map.tag} ${map.directive.attribute}>`);
      // (a directive with no exportAs: nothing names it in a template; its state, if any, is read from another part's)
      if (map.directive.exportAs) assert.ok(d.exportAs.includes(map.directive.exportAs), `${at}: exported as ${map.directive.exportAs} (${d.exportAs.join(', ')})`);
      else assert.ok(!map.state || map.stateFrom || map.hostOnly, `${at}: a directive with no exportAs reads its state from another part, or is injected (host form only)`);
      // a structural directive that mounts the part is selected on an <ng-template>
      if (map.presence) assert.match(directiveDeclaration(map.presence.from, map.presence.name).selector, new RegExp(`^ng-template\\[${map.presence.attribute}\\]$`), `${at}: ${map.presence.name} is on an ng-template`);
      // more directives on the same element (NgPartMap.also): each selected by its attribute on the part's element
      const also = new Map((map.also ?? []).map((x) => [x.name, directiveDeclaration(x.from, x.name)] as const));
      for (const x of map.also ?? []) {
        const sel = also.get(x.name)?.selector.split(',').map((s) => s.trim()) ?? [];
        assert.ok(sel.some((s) => s === `[${x.attribute}]` || s === `${map.tag}[${x.attribute}]`), `${at}: ${x.name} selects <${map.tag} ${x.attribute}>`);
      }
      // the outer element's directive (NgPartMap.outer): selected by its attribute, with every input the map gives it
      if (map.outer) {
        const o = directiveDeclaration(map.outer.directive.from, map.outer.directive.name);
        assert.ok(o.selector.split(',').some((s) => s.trim() === `[${map.outer?.directive.attribute}]`), `${at}: ${map.outer.directive.name} selects [${map.outer.directive.attribute}]`);
        for (const [react, prop] of Object.entries(map.outer.inputs)) assert.ok(prop.input && o.inputs.has(prop.input), `${at}: ${map.outer.directive.name} has the input ${prop.input ?? '(none)'} for ${react}`);
      }
      // a presence or portal directive on an <ng-template> part: the part's selector is `ng-template[...]`
      if (map.tag === 'ng-template') assert.match(d.selector, new RegExp(`^ng-template\\[${map.directive.attribute}\\]$`), `${at}: selected on an ng-template`);
      for (const [react, prop] of Object.entries(map.inputs)) {
        // (an input of another directive on the element: NgProp.on)
        const owner = prop.on ? also.get(prop.on) : d;
        assert.ok(owner, `${at}: ${prop.on ?? ''} is one of the part's directives`);
        assert.ok(prop.input && owner.inputs.has(prop.input), `${at}: ${prop.on ?? map.directive.name} has the input ${prop.input ?? '(none)'} for ${react}`);
        if (prop.extra) assert.ok(owner.inputs.has(prop.extra.input), `${at}: ${prop.on ?? map.directive.name} has the input ${prop.extra.input} for ${react}`);
        checked++;
      }
      for (const [react, out] of Object.entries(map.outputs)) {
        assert.ok(d.outputs.has(out.output), `${at}: ${map.directive.name} has the output ${out.output} for ${react}`);
        checked++;
      }
    }
  }
  assert.ok(checked > 0);
});

test('radix map (Angular): the types agree with radix-ng and Radix (payloads, state members, Radix props)', () => {
  const dir = mkdtempSync(join(PACKAGE_ROOT, '.angular-radix-map-probe-'));
  try {
    const lines = ["import type * as React from 'react';", "import type { OutputEmitterRef } from '@angular/core';", "import * as Radix from 'radix-ui';", 'type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;', 'export type Keep = typeof Radix;'];
    const typeText = (type: string | readonly string[]): string => (typeof type === 'string' ? type.replace(/\bindeterminate\b/, '"indeterminate"') : type.map((v) => JSON.stringify(v)).join(' | '));
    let i = 0;
    for (const [pkg, parts] of Object.entries(NG_RADIX)) {
      for (const [part, map] of Object.entries(parts)) {
        const react = `React.ComponentProps<typeof Radix.${pascal(pkg)}.${part}>`;
        // every Radix prop and callback the map names is a prop of the Radix part
        for (const key of [...Object.keys(map.inputs), ...Object.keys(map.outputs)]) lines.push(`export type R${i++} = ${react}['${key}'];`);
        // a callback's argument is the payload radix-ng emits, exactly
        for (const [key, out] of Object.entries(map.outputs)) lines.push(`export const P${i++}: Same<Parameters<NonNullable<${react}['${key}']>>[0], ${typeText(out.payload)}> = true;`);
        if (!map.directive) continue;
        lines.push(`import { ${map.directive.name} as D${i} } from '${map.directive.from}';`);
        const d = `d${i}`;
        lines.push(`declare const ${d}: D${i};`);
        // each output is an OutputEmitterRef of the payload
        // (or of an event object whose `pick` member is the payload)
        for (const out of Object.values(map.outputs)) {
          const emitted = `(typeof ${d}.${out.output} extends OutputEmitterRef<infer T> ? T : never)`;
          // (an output whose event the map adapts to Radix's argument, `event`: the type it emits, `emits`)
          lines.push(`export const O${i++}: Same<${out.pick ? `${emitted}['${out.pick}']` : emitted}, ${typeText(out.emits ?? out.payload)}> = true;`);
        }
        // each state expression reads public members of the directive (or of the part's it reads, stateFrom) and gives a
        // string
        const owner = map.stateFrom ? parts[map.stateFrom]?.directive : map.directive;
        assert.ok(owner, `${pkg} ${part}: the part its state reads has a directive`);
        const k = i++;
        lines.push(`import { ${owner.name} as E${k} } from '${owner.from}';`, `declare const e${k}: E${k};`);
        const e = `e${k}`;
        for (const src of Object.values(map.state ?? {})) lines.push(`export const S${i++}: string = ${src.replace(/\$/g, e)};`);
        i++;
      }
    }
    const path = join(dir, 'probe.ts');
    // (M3: a core's directives are imported from its files, written beside the probe)
    for (const files of Object.values(NG_CORES)) {
      for (const [file, contents] of Object.entries(files)) {
        mkdirSync(dirname(join(dir, file)), { recursive: true });
        writeFileSync(join(dir, file), contents);
      }
    }
    const probe = lines.map((l) => l.replace(/from '(morph:[a-z-]+)'/, (_, from: string) => `from './${Object.keys(NG_CORES[from.slice(NG_CORE_PREFIX.length)] ?? {})[0]?.replace(/\.ts$/, '') ?? ''}'`));
    writeFileSync(path, probe.join('\n') + '\n');
    const program = ts.createProgram([path], { strict: true, noEmit: true, skipLibCheck: true, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, types: [] });
    const errors = ts.getPreEmitDiagnostics(program).map((x) => ts.flattenDiagnosticMessageText(x.messageText, '\n'));
    assert.deepEqual(errors, [], lines.join('\n'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('radix map (Angular): a gated package keeps its map and is not claimed, with a reason that says what was measured', () => {
  for (const [pkg, why] of Object.entries(NG_GATED)) {
    assert.ok(Object.hasOwn(NG_RADIX, pkg), `${pkg} is gated but has no map`);
    assert.ok(!angularRadix.packages.has(pkg), `${pkg} is gated but claimed`);
    assert.match(why, /^mapped, browser proof not passed: /, pkg);
  }
  for (const pkg of angularRadix.packages) assert.ok(!Object.hasOwn(NG_GATED, pkg), pkg);
  // a refused package has no map, and says why
  for (const [pkg, why] of Object.entries(NG_REFUSED)) {
    assert.ok(!Object.hasOwn(NG_RADIX, pkg), `${pkg} is refused but has a map`);
    assert.equal(angularRadix.refusal?.(pkg), why);
  }
});
