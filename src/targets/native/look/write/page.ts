import * as t from '@babel/types';
import { generate } from '../../../../analyzer/parse.js';
import type { NativeConversion } from '../../plan.js';
import { NATIVE_RUNTIME } from '../../runtime.generated.js';
import type { Look } from '../engine.js';
import { lineHeight, TEXT, TEXT_DEFAULTS } from '../native/text.js';
import { isCode, PLATFORM, same, type NativeValue } from '../native/values.js';
import { bodyOf } from '../read/tree.js';
import { atRest, World } from '../world.js';
import { literal } from './sheet.js';

const PIECE = 'text-page';

/**
 * What text looks like on the project's page where no component says it: the colour, the font and the size its style
 * sheets give `body` and `html`. The helper that hands text style down starts from it.
 */
export function writePage(conversion: NativeConversion, look: Look): void {
  const helper = NATIVE_RUNTIME[PIECE];
  if (!helper) return;
  const [head = '', plain = ''] = helper.code.split(/^(?=export const page\b)/m);
  const made = pageOf(look);
  if (made.replace(/\s+/g, '') === plain.replace(/\s+/g, '')) return;
  conversion.replaceHelper(PIECE, `${made.includes('Platform.') ? head.replace('import type { TextStyle }', 'import { Platform, type TextStyle }') : head}${made}\n`);
}

function pageOf(look: Look): string {
  const style = (dark: boolean): { style: Map<string, NativeValue>; leading: number | null } => {
    const r = look.read(bodyOf(look.conversion), World.open.settledBy((question) => (question.kind === 'dark' ? dark : atRest(question))));
    const line = lineHeight(r);
    const said = [...TEXT].map(([name, property]) => [name, property(r)] as const);
    return { style: new Map(said.filter((entry): entry is [string, NativeValue] => entry[1] !== undefined && JSON.stringify(entry[1]) !== TEXT_DEFAULTS[entry[0]])), leading: line && 'factor' in line ? line.factor : null };
  };
  const [light, dark] = [style(false), style(true)];
  const changed = new Map([...dark.style].filter(([name, value]) => !same(value, light.style.get(name))));
  const object = (entries: ReadonlyMap<string, NativeValue>): t.Expression => t.objectExpression([...entries].map(([name, value]) => t.objectProperty(t.identifier(name), isCode(value) ? withPlatform(value.code) : literal(value))));
  const page = t.objectExpression([
    t.objectProperty(t.identifier('style'), object(light.style)),
    ...(changed.size ? [t.objectProperty(t.identifier('dark'), object(changed))] : []),
    ...(light.leading === null ? [] : [t.objectProperty(t.identifier('leading'), t.numericLiteral(light.leading))]),
  ]);
  return `export const page: Page = ${generate(page, { jsescOption: { quotes: 'single' } }).code};`;
}

export function withPlatform(code: t.Expression): t.Expression {
  const copy = t.cloneNode(code);
  t.traverseFast(copy, (n) => {
    if (t.isIdentifier(n, { name: PLATFORM })) n.name = 'Platform';
  });
  return copy;
}
