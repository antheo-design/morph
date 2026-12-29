import { parse } from '@babel/parser';
import * as t from '@babel/types';
import { allNames, copy, freshName } from '../../form/rename.js';
import { unwrap } from '../../form/scope.js';
import { isUndefined, keyOf, standsAt } from '../../form/live/tree.js';
import type { Report } from './report.js';
import { VUE_NAME } from './vue-names.js';

/**
 * Functions of a library that are a few lines of Vue, written out where they are called, so the rest of the reader sees
 * only Vue. Each says what the library does today, line by line; an option with no lines here leaves the call as it is,
 * and the reader reports it.
 */
export function withLibraryWork(statements: t.Statement[], imported: (name: string) => { from: string; imported: string } | null, report: Report): t.Statement[] {
  const taken = new Set(allNames(...statements));
  return statements.flatMap((s) => {
    const [d, more] = t.isVariableDeclaration(s, { kind: 'const' }) ? s.declarations : [];
    const call = d?.init ? unwrap(d.init) : null;
    if (!d || more || !t.isIdentifier(d.id) || !t.isCallExpression(call) || !t.isIdentifier(call.callee)) return [s];
    const from = imported(call.callee.name);
    if (!from || !isWrittenOut(from.from, from.imported)) return [s];
    const lines = model(d.id, call, taken);
    if (!lines) return [s];
    report.leftOut(s);
    return lines.map((x) => placed(x, call));
  });
}

/** The functions this file has the lines of. */
export const isWrittenOut = (from: string, imported: string): boolean => from === '@vueuse/core' && imported === 'useVModel';

/** `useVModel(props, 'open', emits, { passive: true, defaultValue: props.defaultOpen })` of @vueuse/core. */
function model(name: t.Identifier, call: t.CallExpression, taken: Set<string>): t.Statement[] | null {
  const [props, key, emit, given] = call.arguments;
  if (!t.isIdentifier(props) || !t.isIdentifier(emit) || call.arguments.length > 4) return null;
  const known = !key || isUndefined(key) ? 'modelValue' : t.isStringLiteral(key) ? key.value : null;
  const options = given ? optionsOf(given) : new Map<string, t.Expression>();
  if (!known || !t.isValidIdentifier(known, false) || !options) return null;
  for (const [option, value] of options) {
    if (!['passive', 'defaultValue', 'eventName', 'deep', 'clone'].includes(option)) return null;
    if ((option === 'deep' || option === 'clone') && !t.isBooleanLiteral(value, { value: false })) return null;
    if (option === 'eventName' && !t.isStringLiteral(value)) return null;
  }
  const fresh = (base: string): t.Identifier => {
    const free = freshName(base, taken);
    taken.add(free);
    return t.identifier(free);
  };
  const eventName = options.get('eventName');
  const parts = {
    NAME: t.identifier(name.name),
    PROPS: t.identifier(props.name),
    EMIT: t.identifier(emit.name),
    EVENT: t.stringLiteral(t.isStringLiteral(eventName) ? eventName.value : `update:${known}`),
    UPDATING: fresh('updating'),
    START: fresh('startValue'),
    PASSIVE: fresh('passive'),
    OWN: fresh('ownValue'),
    HELD: options.get('passive') ?? null,
    KEY: known,
    DEFAULT: options.get('defaultValue') ?? null,
  };
  const passive = options.get('passive');
  const now = parts.DEFAULT ? 'PROPS.KEY !== undefined ? PROPS.KEY : START' : 'PROPS.KEY';
  const start = parts.DEFAULT ? 'const START = DEFAULT;' : '';
  if (passive && !t.isBooleanLiteral(passive)) {
    // `passive: props.open === undefined`: told once whether the parent holds the value, and one of the two from then on
    return written(
      `const PASSIVE = HELD;
      ${start}
      const OWN = VUE_ref(${now});
      let UPDATING = false;
      VUE_watch(() => PROPS.KEY, (value) => {
        if (PASSIVE && !UPDATING) {
          UPDATING = true;
          OWN.value = value;
          VUE_nextTick(() => { UPDATING = false; });
        }
      });
      VUE_watch(OWN, (value) => {
        if (!UPDATING && value !== PROPS.KEY) EMIT(EVENT, value);
      });
      const NAME = VUE_computed({
        get: () => (PASSIVE ? OWN.value : ${now}),
        set: (value) => {
          if (PASSIVE) OWN.value = value;
          else EMIT(EVENT, value);
        },
      });`,
      parts,
    );
  }
  if (t.isBooleanLiteral(passive, { value: true })) {
    return written(
      `const NAME = VUE_ref(${parts.DEFAULT ? 'PROPS.KEY !== undefined ? PROPS.KEY : DEFAULT' : 'PROPS.KEY'});
      let UPDATING = false;
      VUE_watch(() => PROPS.KEY, (value) => {
        if (!UPDATING) {
          UPDATING = true;
          NAME.value = value;
          VUE_nextTick(() => { UPDATING = false; });
        }
      });
      VUE_watch(NAME, (value) => {
        if (!UPDATING && value !== PROPS.KEY) EMIT(EVENT, value);
      });`,
      parts,
    );
  }
  return written(`${start} const NAME = VUE_computed({ get: () => ${now}, set: (value) => { EMIT(EVENT, value); } });`, parts);
}

function optionsOf(given: t.Node): Map<string, t.Expression> | null {
  const node = unwrap(given);
  if (!t.isObjectExpression(node)) return null;
  const out = new Map<string, t.Expression>();
  for (const p of node.properties) {
    const key = t.isObjectProperty(p) ? keyOf(p) : null;
    if (key === null || !t.isObjectProperty(p) || !t.isExpression(p.value)) return null;
    out.set(key, unwrap(p.value));
  }
  return out;
}

/** Lines of Vue with the parts of one call put in: capitals name a part, `VUE_ref` is Vue's own `ref`. */
function written(lines: string, parts: Record<string, t.Expression | string | null>): t.Statement[] {
  const { program } = parse(lines, { sourceType: 'module' });
  const visit = (node: t.Node): t.Node => {
    if (t.isIdentifier(node)) {
      if (node.name.startsWith('VUE_')) return t.identifier(VUE_NAME + node.name.slice(4));
      const part = parts[node.name];
      if (typeof part === 'string') return t.identifier(part);
      return part ? copy(part) : node;
    }
    for (const field of t.VISITOR_KEYS[node.type] ?? []) {
      const inner = (node as unknown as Record<string, unknown>)[field];
      if (Array.isArray(inner)) (node as unknown as Record<string, unknown>)[field] = inner.map((x: t.Node | null) => x && visit(x));
      else if (inner) (node as unknown as Record<string, unknown>)[field] = visit(inner as t.Node);
    }
    // these are lines of the library, so nothing in them stands anywhere in the file but the call itself
    node.loc = null;
    node.start = null;
    node.end = null;
    return node;
  };
  return program.body.map((s) => visit(s) as t.Statement);
}

/** Gives every node without a place the place of the call, so that messages point there. */
function placed<N extends t.Node>(node: N, call: t.Node): N {
  t.traverseFast(node, (n) => {
    if (!n.loc) standsAt(n, call);
  });
  return node;
}
