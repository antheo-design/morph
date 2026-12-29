import * as t from '@babel/types';
import { isMember, memberKey } from '../../form/live/tree.js';
import { copy } from '../../form/rename.js';
import { inScope } from '../../form/scope.js';
import type { NameKind } from '../../form/types.js';
import { walkCode } from '../../form/walk.js';
import { SCRIPT, type Site } from './site.js';
import { runsAtOnce } from './uses.js';

const STAYS = new Set<NameKind>(['element', 'box', 'id']);

/** Whether working an expression out reads something that can have another value later. */
export function readsState(node: t.Node, s: Site): boolean {
  let found = false;
  walkCode(copy(node), {
    enter(n, place) {
      if (found || (t.isFunction(n) && !runsAtOnce(n, place.parent))) return false;
      if ((!t.isIdentifier(n) && !isMember(n)) || (t.isIdentifier(n) && inScope(place.scope, n.name))) return undefined;
      // `{ size: 1 }`: a key is no name
      if (t.isObjectProperty(place.parent) && place.key === 'key' && !place.parent.computed) return undefined;
      const m = s.code.meaning(n, SCRIPT, place.scope);
      if (!m) return undefined;
      if (m.is === 'place') found = !STAYS.has(m.cell.kind);
      // a function of the component may read anything
      else if (m.is === 'plain') found = s.table.kinds.get(m.name) === 'function';
      else if (m.is === 'attrs' || m.is === 'slot' || m.is === 'getter') found = true;
      else if (m.is === 'object' && !(isMember(place.parent) && memberKey(place.parent) !== null)) found = [...m.members.values()].some((x) => x.is === 'place');
      return found || isMember(n) ? false : undefined;
    },
  });
  return found;
}
