import * as t from '@babel/types';
import { parse } from 'svelte/compiler';
import { parseSource } from '../../analyzer/parse.js';
import { Edits, declarationAt, functionIn, plainExpression } from './edits.js';
import type { Instrumented } from './index.js';
import type { SpotOwner } from './plan.js';
import { plainVariable } from './vue.js';

const FROM = 'morph:capsule/svelte';
const IMPORT = `import { component as component__, hook as hook__ } from ${JSON.stringify(FROM)};\n`;

/** Svelte: `$state(false)` becomes `$state(capsule__.first('open', () => (false)))`, read and set by two functions. */
export function instrumentSvelte(code: string, file: string, owners: readonly SpotOwner[]): Instrumented {
  const edits = new Edits(code);
  const skipped: Instrumented['skipped'] = [];
  if (!file.endsWith('.svelte')) {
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
  const owner = owners.find((o) => o.kind === 'component');
  if (!owner) return { code, skipped };
  const { instance } = parse(code, { filename: file, modern: true });
  const enter = `${IMPORT}const capsule__ = component__(${JSON.stringify(owner.as)});\n`;
  if (!instance) return { code: `<script lang="ts">\n${enter}</script>{@render capsule__.mark()}${code}`, skipped };
  const { start, end } = instance.content as unknown as { start: number; end: number };
  edits.insert(start, `\n${enter}`);
  const typescript = instance.attributes.some((a) => a.name === 'lang');
  spots(edits, parseSource(code.slice(start, end), `${file}.${typescript ? 'ts' : 'js'}`), start, owner, start, skipped);
  edits.insert(instance.end, '{@render capsule__.mark()}');
  return { code: edits.toString(), skipped };
}

function spots(edits: Edits, ast: t.File, base: number, owner: SpotOwner, start: number, skipped: Instrumented['skipped']): void {
  for (const spot of owner.spots) {
    const found = declarationAt(ast, edits.offset(spot.at) - base);
    const init = plainExpression(found?.of.init);
    const name = JSON.stringify(spot.as);
    if (t.isCallExpression(init) && isState(init.callee) && found && t.isIdentifier(found.of.id)) {
      const own = found.of.id.name;
      const [arg] = init.arguments;
      if (spot.kind !== 'box') {
        if (arg) edits.around({ start: (arg.start as number) + base, end: (arg.end as number) + base }, `capsule__.first(${name}, () => (`, '))');
        else edits.insert((init.end as number) + base - 1, `capsule__.first(${name}, () => undefined)`);
      }
      const write = found.statement.kind === 'const' ? '' : `, (given__) => { ${own} = given__ as never; }`;
      edits.insert(start, ` capsule__.cell(${name}, () => ${own}${write});\n`);
    } else if (!plainVariable(edits, spot, found, start)) {
      skipped.push({ owner: owner.as, name: spot.as, why: 'it is declared in a way that is not followed' });
    }
  }
}

/** `$state` and `$state.raw`. */
function isState(callee: t.CallExpression['callee']): boolean {
  return t.isIdentifier(callee, { name: '$state' }) || (t.isMemberExpression(callee) && t.isIdentifier(callee.object, { name: '$state' }) && t.isIdentifier(callee.property, { name: 'raw' }));
}
