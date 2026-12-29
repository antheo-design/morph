import * as t from '@babel/types';
import { changesInside, replaces, type Named } from '../../form/live/uses.js';
import { isMember, memberKey } from '../../form/live/tree.js';
import { inScope, unwrap } from '../../form/scope.js';
import { walkCode } from '../../form/walk.js';
import { THIS } from './expressions.js';

/** One place that reads or writes a member of the class, or a name a function declares. */
export interface Use extends Named {
  /** in the template, and there in a listener */
  template: boolean;
  handler: boolean;
}

export interface TemplatePiece {
  node: t.Node;
  locals: ReadonlySet<string>;
  handler: boolean;
}

/** Every use of the members of a class (`this.x`, and `x` in its template) or of the names a function declares. */
export class Uses {
  private readonly all = new Map<string, Use[]>();

  constructor(
    statements: readonly t.Node[],
    pieces: Iterable<TemplatePiece>,
    /** whether names are members of a class */
    members: boolean,
  ) {
    for (const s of statements) this.collect(s, members, { template: false, handler: false, locals: new Set() });
    for (const p of pieces) this.collect(p.node, false, { template: true, handler: p.handler, locals: p.locals });
  }

  of(name: string): readonly Use[] {
    return this.all.get(name) ?? [];
  }

  /** Whether the name itself gets another value somewhere. */
  isReplaced(name: string): boolean {
    return this.of(name).some(replaces);
  }

  /** Whether something inside the value is changed where it stands. */
  isChanged(name: string): boolean {
    return this.of(name).some(changesInside);
  }

  private collect(root: t.Node, members: boolean, how: { template: boolean; handler: boolean; locals: ReadonlySet<string> }): void {
    const above: t.Node[] = [];
    const put = (name: string, node: t.Node, around: t.Node[]): void => void this.all.set(name, [...(this.all.get(name) ?? []), { node: node as t.Identifier, above: around, template: how.template, handler: how.handler }]);
    walkCode(root, {
      enter(node) {
        // `this.x`, in a template too
        if (isMember(node) && t.isIdentifier(unwrap(node.object), { name: THIS })) {
          const key = memberKey(node);
          if (key !== null) put(key, node, [...above]);
        }
        above.unshift(node);
      },
      leave() {
        above.shift();
      },
      name(node, place) {
        if (members || place.role === 'declare' || !t.isIdentifier(node) || node.name === THIS || inScope(place.scope, node.name) || how.locals.has(node.name)) return;
        put(node.name, node, above.slice(1));
      },
    });
  }
}
