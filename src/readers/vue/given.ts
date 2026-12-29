import * as t from '@babel/types';
import { copy, freshName } from '../../form/rename.js';
import type { FormHook } from '../../form/types.js';
import type { Cell, Key, Meaning } from '../../form/live/meaning.js';
import { capitalize } from './names.js';
import type { Site } from './site.js';
import { id, member, propertyName } from '../../form/live/tree.js';

type Param = FormHook['params'][number];

/**
 * The refs a composable takes, `useMenu(open: Ref<boolean>)`. In the form it takes their values, so for each one it
 * writes, whoever calls it gives a function that sets it as well: `useMenu(open, setOpen)`, and `{ open, setOpen }` where
 * the ref is in an object. Which these are shows only when the composable was read.
 */
export class GivenRefs {
  /** for each parameter, the refs written in it (`''`: the parameter itself) with what their setters are called */
  readonly asked: Map<string, string>[] = [];
  /** the names setters have here, where a pattern takes them out of an object */
  private readonly locals = new Map<string, string>();

  constructor(private readonly s: Site) {}

  /** A parameter with a name of its own. `others`: the members the object has. */
  whole(index: number, name: string, meaning: Meaning, others: Iterable<string>): Meaning {
    const taken = new Set(others);
    return withWrites(meaning, (path) => {
      const [key] = path;
      if (path.length > 1 || (key !== undefined && typeof key !== 'string')) return { by: 'nobody', why: 'it was given to this composable deep inside an object' };
      if (key === undefined) return { by: 'giver', at: [], setter: () => id(this.ask(index, '', () => this.s.table.claim(`set${capitalize(name)}`, 'prop'))) };
      return { by: 'giver', at: [key], setter: () => member(id(name), this.ask(index, key, () => fresh(`set${capitalize(key)}`, taken))) };
    });
  }

  /** A member that a pattern takes out of the parameter, under a name of its own. */
  member(index: number, key: string, local: string, meaning: Meaning, others: Iterable<string>): Meaning {
    const taken = new Set(others);
    return withWrites(meaning, (path) => {
      if (path.length) return { by: 'nobody', why: 'it was given to this composable deep inside an object' };
      return {
        by: 'giver',
        at: [],
        setter: () => {
          const name = this.ask(index, key, () => fresh(`set${capitalize(key)}`, taken));
          const at = `${index} ${name}`;
          if (!this.locals.has(at)) this.locals.set(at, this.s.table.claim(`set${capitalize(local)}`, 'prop'));
          return id(this.locals.get(at)!);
        },
      };
    });
  }

  private ask(index: number, key: string, name: () => string): string {
    const asked = (this.asked[index] ??= new Map<string, string>());
    if (!asked.has(key)) asked.set(key, name());
    return asked.get(key)!;
  }

  /** The parameter as the form has it, with what was asked for. `held`: the type of the value a ref in it holds. */
  beside(index: number, param: Param, held: (key: string) => t.TSType | null): Param[] {
    const asked = this.asked[index];
    if (!asked?.size) return [param];
    const target = t.isAssignmentPattern(param) ? param.left : param;
    const itself = asked.get('');
    if (itself !== undefined) {
      const setter = id(itself);
      setter.typeAnnotation = this.s.typescript ? t.tsTypeAnnotation(setterType(held(''))) : null;
      if (t.isAssignmentPattern(param) || (t.isIdentifier(target) && target.optional)) setter.optional = this.s.typescript;
      return [param, setter];
    }
    if (t.isObjectPattern(target)) {
      const more = [...asked.values()].map((name) => {
        const local = this.locals.get(`${index} ${name}`)!;
        return t.objectProperty(propertyName(name), id(local), false, name === local);
      });
      const rest = target.properties.findIndex((p) => t.isRestElement(p));
      target.properties.splice(rest < 0 ? target.properties.length : rest, 0, ...more);
    }
    if ('typeAnnotation' in target && t.isTSTypeAnnotation(target.typeAnnotation)) target.typeAnnotation = t.tsTypeAnnotation(withSetterTypes(target.typeAnnotation.typeAnnotation, asked, held));
    return [param];
  }
}

/** `Menu & { setOpen: (next: boolean) => void }` */
export function withSetterTypes(type: t.TSType, setters: ReadonlyMap<string, string>, held: (key: string) => t.TSType | null): t.TSType {
  const members = [...setters].map(([key, name]) => t.tsPropertySignature(propertyName(name), t.tsTypeAnnotation(setterType(held(key)))));
  return t.tsIntersectionType([copy(type), t.tsTypeLiteral(members)]);
}

function setterType(held: t.TSType | null): t.TSType {
  const next = id('next');
  next.typeAnnotation = t.tsTypeAnnotation(held ? copy(held) : t.tsAnyKeyword());
  return t.tsFunctionType(null, [next], t.tsTypeAnnotation(t.tsVoidKeyword()));
}

function fresh(base: string, taken: Set<string>): string {
  const name = freshName(base, taken);
  taken.add(name);
  return name;
}

/** The same meaning, with each ref in it that can be written asking for its setter. */
function withWrites(m: Meaning, write: (path: readonly Key[]) => Cell['write']): Meaning {
  if (m.is === 'ref' && m.cell.write.by === 'cell' && m.cell.kind !== 'element') return { ...m, cell: { ...m.cell, write: write(m.path ?? []) } };
  if (m.is === 'place') return { ...m, cell: { ...m.cell, write: { by: 'nobody', why: 'it belongs to whoever calls this composable' } } };
  if (m.is === 'object') return { ...m, members: new Map([...m.members].map(([key, inner]) => [key, withWrites(inner, write)])) };
  return m;
}
