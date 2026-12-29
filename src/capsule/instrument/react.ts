import type * as t from '@babel/types';
import { parseSource } from '../../analyzer/parse.js';
import { Edits, calledFrom, declarationAt, functionIn, plainExpression } from './edits.js';
import type { SpotOwner } from './plan.js';
import type { Instrumented } from './index.js';

const FROM = 'morph:capsule/react';

/** React: `useState(false)` becomes `$held($capsule, 'open', useState(() => $capsule.first('open', () => $start(false))))`. */
export function instrumentReact(code: string, file: string, owners: readonly SpotOwner[]): Instrumented {
  const ast = parseSource(code, file);
  const edits = new Edits(code);
  const skipped: Instrumented['skipped'] = [];
  for (const owner of owners) {
    const body = functionIn(ast, edits.offset(owner.at), edits.offset({ line: owner.at.endLine, column: owner.at.endColumn }));
    if (!body) {
      skipped.push({ owner: owner.as, name: '', why: 'its function was not found' });
      continue;
    }
    enterFunction(edits, body, owner);
    for (const spot of owner.spots) {
      const found = declarationAt(ast, edits.offset(spot.at));
      const call = plainExpression(found?.of.init) as t.CallExpression | null;
      const name = JSON.stringify(spot.as);
      const hook = calledFrom(call, ast, 'react');
      const [first, second, third] = call?.arguments ?? [];
      if (hook === 'useState' && call) {
        if (first) edits.around(first, `() => $capsule.first(${name}, () => $start(`, '))');
        else edits.insert((call.end as number) - 1, `() => $capsule.first(${name}, () => undefined)`);
        edits.around(call, `$held($capsule, ${name}, `, ')');
      } else if (hook === 'useReducer' && call && second) {
        // the packed state goes in as the first one; a third argument works out the first from the second, once
        if (third) edits.around(third, `($first: any) => $capsule.first(${name}, () => (`, ')($first))');
        else edits.insert(second.end as number, `, ($first: any) => $capsule.first(${name}, () => $first)`);
        edits.around(call, `$reduced($capsule, ${name}, `, ')');
      } else if (hook === 'useRef' && call) {
        edits.around(call, `$box($capsule, ${name}, `, ')');
      } else {
        skipped.push({ owner: owner.as, name: spot.as, why: 'it is declared in a way that is not followed' });
      }
    }
  }
  edits.insert(afterDirectives(ast), `import { component as $component, hook as $hook, held as $held, reduced as $reduced, box as $box, start as $start } from ${JSON.stringify(FROM)};\n`);
  return { code: edits.toString(), skipped };
}

function enterFunction(edits: Edits, fn: t.Function, { kind, as }: SpotOwner): void {
  const name = JSON.stringify(as);
  const [open, close] = kind === 'component' ? [`const $capsule = $component(${name}); return $capsule.show((() => {`, '})());'] : [`const $capsule = $hook(${name});`, ''];
  if (fn.body.type === 'BlockStatement') {
    const from = fn.body.directives.at(-1)?.end ?? (fn.body.start as number) + 1;
    edits.insert(from, ` ${open}`);
    if (close) edits.insert((fn.body.end as number) - 1, `\n${close}`);
    return;
  }
  // an arrow that is one expression: what is between the arrow and its end is wrapped with its own brackets
  const from = edits.code.lastIndexOf('=>', fn.body.start as number) + 2;
  edits.insert(from, kind === 'component' ? ` { const $capsule = $component(${name}); return $capsule.show(` : ` { const $capsule = $hook(${name}); return (`);
  edits.insert(fn.end as number, '); }');
}

function afterDirectives(ast: t.File): number {
  const last = ast.program.directives.at(-1);
  return last ? (last.end as number) : 0;
}
