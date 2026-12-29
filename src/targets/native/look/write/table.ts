import * as t from '@babel/types';
import { traverse } from '../../../../analyzer/parse.js';
import type { NativeContext } from '../../plan.js';
import { givesWay, jsxNameOf } from '../../tree.js';

/** The attribute a part of a table carries until every pass has said what it is, by the helper that lays it out. */
export const MEASURED = { table: 'measuredTable', row: 'measuredRow', cell: 'measuredCell' } as const;
const HELPERS: Readonly<Record<string, string>> = { [MEASURED.table]: 'MeasuredTable', [MEASURED.row]: 'MeasuredRow', [MEASURED.cell]: 'MeasuredCell' };

/** Tables, their rows and their cells become what measures the columns, and stay what they were in that (`of`). */
export function writeTables(ctx: NativeContext): void {
  traverse(ctx.ast, {
    JSXElement: {
      exit({ node }) {
        const { openingElement } = node;
        const mark = openingElement.attributes.find((a): a is t.JSXAttribute => t.isJSXAttribute(a) && t.isJSXIdentifier(a.name) && a.name.name in HELPERS);
        if (!mark) return;
        openingElement.attributes = openingElement.attributes.filter((a) => a !== mark);
        const name = jsxNameOf(openingElement.name);
        givesWay(node, name, ctx.helper('look-table', HELPERS[String((mark.name as t.JSXIdentifier).name)] ?? ''), 'measured');
      },
    },
  });
}
