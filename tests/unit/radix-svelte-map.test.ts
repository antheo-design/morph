/**
 * Svelte's map of Radix (src/targets/svelte/radix) checked against the installed type declarations, so it cannot hold a
 * guess or rot: every bits-ui part it names is exported by bits-ui's namespace, every bits-ui prop and callback it maps
 * to is a prop of that part, every Radix prop and callback it maps from is a prop of the Radix part, an element part
 * takes bits-ui's `child` snippet, a synthesised part's values are what the parent's `children` snippet is given (or
 * props both parents take), and every CSS custom property it aliases is one bits-ui sets. A refused package has no map.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
import { BITS_PACKAGES, BITS_REFUSED, CSS_VARIABLES, SVELTE_CORES, svelteRadix } from '../../src/targets/svelte/radix/index.js';
import { RADIX_PACKAGES } from '../../src/ir/radix.js';
import { PACKAGE_ROOT } from '../helpers.js';

interface Probe {
  /** bits-ui: namespace → part → its props (by name) */
  bits: Map<string, Map<string, Map<string, ts.Type>>>;
  /** Radix: package → export → its props (by name) */
  radix: Map<string, Map<string, Set<string>>>;
  /** the props a Snippet type's caller gives, by name, with their types as text */
  snippetParams: (type: ts.Type) => Map<string, string>;
}

function probe(): Probe {
  const dir = mkdtempSync(join(PACKAGE_ROOT, '.radix-map-'));
  try {
    const namespaces = [...new Set(Object.values(BITS_PACKAGES).map((p) => p.ns))];
    const pkgs = Object.keys(BITS_PACKAGES);
    const lines = [`import { ${namespaces.join(', ')} } from 'bits-ui';`, ...pkgs.map((p, i) => `import * as R${i} from '@radix-ui/react-${p}';`), `export const all = { ${namespaces.join(', ')}, ${pkgs.map((_, i) => `R${i}`).join(', ')} };`];
    const file = join(dir, 'probe.ts');
    writeFileSync(file, lines.join('\n'));
    const program = ts.createProgram([file], { strict: true, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, skipLibCheck: true, noEmit: true });
    const checker = program.getTypeChecker();
    const source = program.getSourceFile(file);
    assert.ok(source, 'the probe was read');
    const bits = new Map<string, Map<string, Map<string, ts.Type>>>();
    const radix = new Map<string, Map<string, Set<string>>>();
    const propsOf = (type: ts.Type, at: ts.Node, index: number): Map<string, ts.Type> | null => {
      const call = type.getCallSignatures()[0];
      const param = call?.getParameters()[index];
      if (!param) return null;
      const props = checker.getTypeOfSymbolAtLocation(param, at);
      // a union of props (Accordion: type 'single' | 'multiple'): a prop of any member
      const members = props.isUnion() ? props.types : [props];
      return new Map(members.flatMap((m) => m.getProperties()).map((p) => [p.name, checker.getTypeOfSymbolAtLocation(p, at)]));
    };
    for (const stmt of source.statements) {
      if (!ts.isImportDeclaration(stmt) || !stmt.importClause?.namedBindings) continue;
      const bindings = stmt.importClause.namedBindings;
      if (ts.isNamedImports(bindings)) {
        for (const spec of bindings.elements) {
          const parts = new Map<string, Map<string, ts.Type>>();
          for (const part of checker.getTypeAtLocation(spec.name).getProperties()) {
            // a Svelte component: (internals, props)
            const type = checker.getTypeOfSymbolAtLocation(part, stmt);
            const props = propsOf(type, stmt, 1);
            if (props) parts.set(part.name, props);
          }
          bits.set(spec.name.text, parts);
        }
      } else {
        const index = Number(bindings.name.text.slice(1));
        const pkg = pkgs[index] ?? '';
        const symbol = checker.getSymbolAtLocation(bindings.name);
        assert.ok(symbol, `@radix-ui/react-${pkg} resolves`);
        const parts = new Map<string, Set<string>>();
        for (const e of checker.getExportsOfModule(checker.getAliasedSymbol(symbol))) {
          // a React component: (props)
          const props = propsOf(checker.getTypeOfSymbolAtLocation(e, stmt), stmt, 0);
          if (props && /^[A-Z]/.test(e.name)) parts.set(e.name, new Set(props.keys()));
        }
        radix.set(pkg, parts);
      }
    }
    // a Svelte Snippet<[Params]>: the names and types of the one object its caller gives
    const snippetParams = (type: ts.Type): Map<string, string> => {
      const call = checker.getNonNullableType(type).getCallSignatures()[0];
      const first = call?.getParameters()[0];
      if (!first) return new Map();
      let arg = checker.getTypeOfSymbolAtLocation(first, source);
      // `...args: [Params]`: the tuple's first element
      const element = checker.isTupleType(arg) ? arg.getProperty('0') : undefined;
      if (element) arg = checker.getTypeOfSymbolAtLocation(element, source);
      return new Map(arg.getProperties().map((p) => [p.name, checker.typeToString(checker.getTypeOfSymbolAtLocation(p, source))]));
    };
    return { bits, radix, snippetParams };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const found = probe();

/** Every text file of bits-ui's dist, for the custom properties it sets. */
function bitsSource(): string {
  const out: string[] = [];
  const walk = (d: string): void => {
    for (const name of readdirSync(d)) {
      const p = join(d, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.(js|svelte)$/.test(name)) out.push(readFileSync(p, 'utf8'));
    }
  };
  walk(join(PACKAGE_ROOT, 'node_modules', 'bits-ui', 'dist'));
  return out.join('\n');
}

test('radix-svelte map: the packages mapped are Radix packages ir/radix knows; a refused one has no map', () => {
  for (const pkg of Object.keys(BITS_PACKAGES)) assert.ok((RADIX_PACKAGES as readonly string[]).includes(pkg), pkg);
  for (const pkg of Object.keys(BITS_REFUSED)) {
    assert.ok((RADIX_PACKAGES as readonly string[]).includes(pkg), pkg);
    assert.equal(pkg in BITS_PACKAGES, false, `${pkg} is refused and has no map`);
  }
});

for (const [pkg, { ns, parts }] of Object.entries(BITS_PACKAGES)) {
  test(`radix-svelte map: ${pkg} parts, props and callbacks exist on both sides`, () => {
    const bitsNs = found.bits.get(ns);
    assert.ok(bitsNs, `bits-ui exports ${ns}`);
    const radixPkg = found.radix.get(pkg);
    assert.ok(radixPkg, `@radix-ui/react-${pkg} is installed`);
    for (const [part, map] of Object.entries(parts)) {
      if (map.core) {
        // written by morph, as bits-ui has no part for it
        assert.equal(map.from, 'morph', `${pkg} ${part}`);
        assert.ok(radixPkg.get(part), `${pkg} ${part}: Radix exports ${part}`);
        continue;
      }
      assert.equal(map.from, 'bits-ui');
      const [nsName, member] = map.name.split('.');
      assert.equal(nsName, ns, `${pkg} ${part}: ${map.name} is in ${ns}`);
      const bitsProps: Map<string, ts.Type> | undefined = bitsNs.get(member ?? '');
      assert.ok(bitsProps, `${pkg} ${part}: bits-ui exports ${map.name}`);
      const radixProps: Set<string> | undefined = radixPkg.get(part);
      assert.ok(radixProps, `${pkg} ${part}: Radix exports ${part}`);
      for (const [from, to] of Object.entries(map.props)) {
        assert.ok(radixProps.has(from), `${pkg} ${part}: Radix's ${part} takes ${from}`);
        if (typeof to === 'string' && !map.synth && !map.synthIn) assert.ok(bitsProps.has(to), `${pkg} ${part}: bits-ui's ${map.name} takes ${to} (for ${from})`);
        if (typeof to !== 'string') assert.ok(to.why.length > 10, `${pkg} ${part}: the drop of ${from} says why`);
      }
      for (const [from, to] of Object.entries(map.events)) {
        assert.ok(radixProps.has(from), `${pkg} ${part}: Radix's ${part} takes ${from}`);
        assert.ok(bitsProps.has(to), `${pkg} ${part}: bits-ui's ${map.name} takes ${to} (for ${from})`);
      }
      if (map.indeterminate) assert.ok(bitsProps.has(map.indeterminate), `${pkg} ${part}: bits-ui's ${map.name} takes ${map.indeterminate}`);
      // a prop given Radix's default: a prop of the part on both sides, under the same name
      for (const name of Object.keys(map.defaults ?? {})) {
        assert.ok(radixProps.has(name) && bitsProps.has(name) && map.props[name] === name, `${pkg} ${part}: ${name} is a prop of Radix's ${part} and bits-ui's ${map.name}, mapped as itself (default)`);
      }
      for (const name of map.differsWith?.props ?? []) assert.ok(radixProps.has(name), `${pkg} ${part}: Radix's ${part} takes ${name} (differsWith)`);
      if (map.synth?.fromProps) {
        // the values are the parent's props, as Radix's parent takes them and bits-ui's parent takes them
        const parentMap = parts[map.synth.parent];
        const parent: Map<string, ts.Type> | undefined = bitsNs.get(parentMap?.name.split('.')[1] ?? '');
        const radixParent: Set<string> | undefined = radixPkg.get(map.synth.parent);
        assert.deepEqual(Object.keys(map.synth.fromProps), map.synth.params, `${pkg} ${part}: every parameter has Radix's default`);
        for (const p of map.synth.params) {
          assert.ok(radixParent?.has(p), `${pkg} ${part}: Radix's ${map.synth.parent} takes ${p}`);
          assert.ok(parent?.has(p) && parentMap?.props[p] === p, `${pkg} ${part}: bits-ui's ${parentMap?.name} takes ${p}, mapped as itself`);
        }
        assert.ok(radixProps.has('asChild'), `${pkg} ${part} is a Radix element part`);
        continue;
      }
      if (map.synthIn) {
        // each parent's `children` snippet is given the values the synthesised element reads there
        for (const [parentPart, spec] of Object.entries(map.synthIn)) {
          assert.equal(spec.parent, parentPart, `${pkg} ${part}: the spec for ${parentPart} names it`);
          const parent: Map<string, ts.Type> | undefined = bitsNs.get(parts[parentPart]?.name.split('.')[1] ?? '');
          const children: ts.Type | undefined = parent?.get('children');
          assert.ok(children, `${pkg} ${part}: the parent ${parentPart} takes a children snippet`);
          const given: Map<string, string> = found.snippetParams(children);
          for (const p of spec.params) assert.equal(given.get(p), 'boolean', `${pkg} ${part}: ${parentPart}'s children snippet is given ${p}: boolean (${[...given].join(', ')})`);
          assert.ok(radixPkg.get(parentPart), `${pkg} ${part}: Radix exports ${parentPart}`);
        }
        assert.ok(radixProps.has('asChild'), `${pkg} ${part} is a Radix element part`);
        continue;
      }
      if (map.synth) {
        // the parent's `children` snippet is given the values the synthesised element reads
        const parent: Map<string, ts.Type> | undefined = bitsNs.get(parts[map.synth.parent]?.name.split('.')[1] ?? '');
        const children: ts.Type | undefined = parent?.get('children');
        assert.ok(children, `${pkg} ${part}: the parent ${map.synth.parent} takes a children snippet`);
        const given: Map<string, string> = found.snippetParams(children);
        for (const p of map.synth.params) assert.equal(given.get(p), 'boolean', `${pkg} ${part}: ${map.synth.parent}'s children snippet is given ${p}: boolean (${[...given].join(', ')})`);
        assert.ok(radixProps.has('asChild'), `${pkg} ${part} is a Radix element part`);
        continue;
      }
      if (map.element) {
        // an element part takes bits-ui's child snippet, or (ScrollArea.Viewport) bits-ui's part has none and asChild is refused
        if (map.asChild !== undefined) {
          assert.equal(map.asChild, 'child');
          assert.ok(bitsProps.has('child'), `${pkg} ${part}: bits-ui's ${map.name} takes the child snippet`);
        } else assert.ok(!bitsProps.has('child'), `${pkg} ${part}: bits-ui's ${map.name} takes no child snippet (asChild refused)`);
        assert.ok(radixProps.has('asChild'), `${pkg} ${part}: Radix's ${part} renders an element (takes asChild)`);
      } else {
        assert.equal(map.asChild, undefined);
        assert.ok(!bitsProps.has('child'), `${pkg} ${part}: bits-ui's ${map.name} renders no element of its own`);
      }
    }
  });
}

test('radix-svelte map: every CSS custom property aliased is one Radix sets and one bits-ui sets', () => {
  const bits = bitsSource();
  const radix = Object.keys(BITS_PACKAGES)
    .map((pkg) => readFileSync(join(PACKAGE_ROOT, 'node_modules', '@radix-ui', `react-${pkg}`, 'dist', 'index.mjs'), 'utf8'))
    .join('\n');
  const popper = readFileSync(join(PACKAGE_ROOT, 'node_modules', '@radix-ui', 'react-popper', 'dist', 'index.mjs'), 'utf8');
  let count = 0;
  // the parts' aliases (a subset of the table) and the table svelteRadix.cssVariable reads; a package morph writes
  // itself (M3: SVELTE_CORES, collapsible) sets Radix's own names, kept as they are
  const aliases = Object.entries(BITS_PACKAGES)
    .filter(([pkg]) => !Object.hasOwn(SVELTE_CORES, pkg))
    .flatMap(([, { parts }]) => Object.values(parts).flatMap((map) => Object.entries(map.cssVars ?? {})));
  const cores = Object.values(SVELTE_CORES).flatMap(({ core }) => Object.values(core.files)).join('\n');
  for (const [from, to] of [...aliases, ...CSS_VARIABLES]) {
    assert.ok(radix.includes(from) || popper.includes(from), `Radix sets ${from}`);
    if (from === to) assert.ok(cores.includes(from), `a core sets ${from}`);
    else assert.ok(bits.includes(to), `bits-ui sets ${to}`);
    assert.equal(svelteRadix.cssVariable(from), to);
    count++;
  }
  // exactly: Accordion's and NavigationMenu's two aliases each, Collapsible's two names its core sets, and five
  // floating-content names for each of Popover, Tooltip, DropdownMenu, HoverCard, ContextMenu and Menubar
  assert.equal(aliases.length, 4, 'the parts alias four custom properties');
  assert.equal(CSS_VARIABLES.size, 36, 'the table holds the four aliases, the core\'s two names and six sets of five floating-content names');
  assert.equal(count, 40, `custom properties checked: ${count}`);
  assert.equal(svelteRadix.cssVariable('--radix-toast-swipe-move-x'), undefined, 'one bits-ui does not set has no name');
});
