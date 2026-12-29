import * as t from '@babel/types';
import { parseSource } from '../../analyzer/parse.js';
import { parseSfc } from '../../utils/vue-sfc.js';
import { Edits, calledFrom, declarationAt, functionIn, plainExpression } from './edits.js';
import type { Instrumented } from './index.js';
import type { Spot, SpotOwner } from './plan.js';

const FROM = 'morph:capsule/vue';
const IMPORT = `import { component as component__, hook as hook__, held as held__, object as object__ } from ${JSON.stringify(FROM)};\n`;

/** Vue: `ref(false)` becomes `held__(capsule__, 'open', ref(capsule__.first('open', () => (false))))`. */
export function instrumentVue(code: string, file: string, owners: readonly SpotOwner[]): Instrumented {
  const edits = new Edits(code);
  const skipped: Instrumented['skipped'] = [];
  if (!file.endsWith('.vue')) {
    const ast = parseSource(code, file);
    for (const owner of owners) {
      const fn = functionIn(ast, edits.offset(owner.at), edits.offset({ line: owner.at.endLine, column: owner.at.endColumn }));
      if (!fn || !t.isBlockStatement(fn.body)) {
        if (owner.spots.length) skipped.push({ owner: owner.as, name: '', why: 'its function was not found' });
        continue;
      }
      const from = (fn.body.start as number) + 1;
      edits.insert(from, ` const capsule__ = hook__(${JSON.stringify(owner.as)});`);
      spots(edits, ast, 0, owner, from, skipped);
    }
    edits.insert(0, IMPORT);
    return { code: edits.toString(), skipped };
  }
  const { descriptor } = parseSfc(code, { filename: file });
  const owner = owners.find((o) => o.kind === 'component');
  if (!owner) return { code, skipped };
  const setup = descriptor.scriptSetup;
  if (!setup) {
    // only a template: it holds nothing, but what it shows has to find its place in it
    if (!descriptor.script) return { code: `<script setup lang="ts">\n${IMPORT}component__(${JSON.stringify(owner.as)});\n</script>\n${code}`, skipped };
    return { code, skipped: [{ owner: owner.as, name: '', why: 'its state is not in a <script setup>' }] };
  }
  const from = setup.loc.start.offset;
  edits.insert(from, `\n${IMPORT}const capsule__ = component__(${JSON.stringify(owner.as)});\n`);
  const parse = (block: { content: string; lang?: string }): t.File => parseSource(block.content, `${file}.${block.lang === 'tsx' || block.lang === 'jsx' ? 'tsx' : 'ts'}`);
  spots(edits, parse(setup), from, owner, from, skipped, descriptor.script ? [parse(descriptor.script)] : []);
  return { code: edits.toString(), skipped };
}

/** `base`: where the parsed script starts in the file. `start`: where a statement at the top of the owner may stand. `beside`: the component's other script block. */
function spots(edits: Edits, ast: t.File, base: number, owner: SpotOwner, start: number, skipped: Instrumented['skipped'], beside: readonly t.File[] = []): void {
  const shift = (node: t.Node): { start: number; end: number } => ({ start: (node.start as number) + base, end: (node.end as number) + base });
  for (const spot of owner.spots) {
    const found = declarationAt(ast, edits.offset(spot.at) - base);
    const init = plainExpression(found?.of.init);
    const maker = calledFrom(init, [ast, ...beside], 'vue');
    const name = JSON.stringify(spot.as);
    const first = (node: t.Node): void => void (spot.kind !== 'box' && edits.around(shift(node), `capsule__.first(${name}, () => (`, '))'));
    if (t.isCallExpression(init) && (maker === 'ref' || maker === 'shallowRef')) {
      const [arg] = init.arguments;
      if (arg) first(arg);
      else if (spot.kind !== 'box') edits.insert(shift(init).end - 1, `capsule__.first(${name}, () => undefined)`);
      edits.around(shift(init), `held__(capsule__, ${name}, `, ')');
    } else if (t.isCallExpression(init) && (maker === 'reactive' || maker === 'shallowReactive') && init.arguments[0]) {
      first(init.arguments[0]);
      edits.around(shift(init), `object__(capsule__, ${name}, `, ')');
    } else if (!plainVariable(edits, spot, found, start)) {
      skipped.push({ owner: owner.as, name: spot.as, why: 'it is declared in a way that is not followed' });
    }
  }
}

/** `const last = { current: 0 }` and `let last = 0`: read and set by functions that stand at the top and run much later. */
export function plainVariable(edits: Edits, spot: Spot, found: ReturnType<typeof declarationAt>, start: number, scope = 'capsule__'): boolean {
  if (!found || !t.isIdentifier(found.of.id)) return false;
  const own = found.of.id.name;
  const init = plainExpression(found.of.init);
  const holder = t.isObjectExpression(init) && init.properties.some((p) => t.isObjectProperty(p) && t.isIdentifier(p.key, { name: 'current' }));
  if (!holder && found.statement.kind === 'const') return false;
  const place = holder ? `${own}.current` : own;
  edits.insert(start, ` ${scope}.cell(${JSON.stringify(spot.as)}, () => ${place}, (given__) => { ${place} = given__ as never; });\n`);
  return true;
}
