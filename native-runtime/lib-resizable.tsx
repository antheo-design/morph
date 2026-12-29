import { createContext, use, useCallback, useId, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type Ref } from 'react';
import { PanResponder, View, type StyleProp, type ViewStyle } from 'react-native';
import { viewProps } from './element-props';
import { resolved, type PartProps } from './lib-part';
import { IDLE } from './lib-state';
import { resized, sharesOf } from './lib-shares';
import { Content } from './text-content';

/** `react-resizable-panels`: panels that share a group by percentages, moved by dragging the line between two. */

interface Limits {
  id: string;
  defaultSize: number | null;
  minSize: number;
  maxSize: number;
}

/** A panel, or a line between two, in the place where it stands. */
type Member = { panel: Limits } | { line: string };

interface Panels {
  horizontal: boolean;
  /** says where a member stands: all of them do in the order they stand, each time the group renders */
  enter: (member: Member) => void;
  /** a member came; what it returns is called when it goes */
  join: (id: string) => () => void;
  shareOf: (id: string) => number | null;
  /** the panel before a line */
  before: (line: string) => number;
  drag: () => (before: number, by: number) => void;
  /** gives a panel a size, which the one beside it makes room for */
  give: (id: string, size: number, free?: boolean) => void;
  length: { current: number };
}

const Around = createContext<Panels | null>(null);

export interface GroupProps extends PartProps {
  orientation?: 'horizontal' | 'vertical';
  direction?: 'horizontal' | 'vertical';
  onLayoutChange?: (layout: number[]) => void;
  onLayoutChanged?: (layout: number[]) => void;
  /** hears the sizes in percent, as the group of the web tells them */
  onLayout?: ((layout: number[]) => void) & PartProps['onLayout'];
  autoSaveId?: string;
}

interface Standing {
  panels: readonly Limits[];
  lines: readonly { id: string; before: number }[];
}

const same = (a: Standing, b: Standing): boolean => JSON.stringify(a) === JSON.stringify(b);

function standingOf(members: readonly Member[]): Standing {
  const [panels, lines]: [Limits[], { id: string; before: number }[]] = [[], []];
  // one that rendered by itself since has said it twice: its last place is the one it has now
  const last = members.filter((member, i) => !members.slice(i + 1).some((later) => keyOf(later) === keyOf(member)));
  for (const member of last) {
    if ('panel' in member) panels.push(member.panel);
    else lines.push({ id: member.line, before: panels.length - 1 });
  }
  return { panels, lines };
}

const keyOf = (member: Member): string => ('panel' in member ? member.panel.id : member.line);

export function Group({ children, orientation, direction, style, onLayoutChange, onLayoutChanged, autoSaveId: _save, onLayout, ...props }: GroupProps): ReactNode {
  const horizontal = (orientation ?? direction ?? 'horizontal') === 'horizontal';
  const [{ panels, lines }, stand] = useState<Standing>({ panels: [], lines: [] });
  const [moved, setMoved] = useState<{ of: string; shares: readonly number[] } | null>(null);
  const [version, again] = useState(0);
  const length = useRef(0);
  // effects run in the order the elements stand, so after each render the members are here in that order
  const entered = useRef<Member[]>([]);
  const [there] = useState(() => new Set<string>());
  useLayoutEffect(() => {
    const now = standingOf(entered.current);
    entered.current = [];
    // one panel that rendered by itself says nothing of the others
    if (now.panels.length + now.lines.length === there.size) stand((old) => (same(old, now) ? old : now));
  });
  // a panel that came or went starts the sizes again from what each was given
  const of = panels.map((p) => p.id).join(' ');
  const shares = moved?.of === of ? moved.shares : sharesOf(panels.map((p) => p.defaultSize));
  const latest = useRef({ panels, shares, of, onLayoutChange, onLayoutChanged, onLayout });
  useLayoutEffect(() => {
    latest.current = { panels, shares, of, onLayoutChange, onLayoutChanged, onLayout };
  });
  const move = useCallback((next: number[]) => {
    const now = latest.current;
    now.shares = next;
    setMoved({ of: now.of, shares: next });
    now.onLayoutChange?.(next);
    now.onLayoutChanged?.(next);
    (now.onLayout as ((layout: number[]) => void) | undefined)?.(next);
  }, []);
  const drag = useCallback(() => {
    const from = [...latest.current.shares];
    return (before: number, by: number) => move(resized(from, latest.current.panels, before, by));
  }, [move]);
  const give = useCallback(
    (id: string, size: number, free = false) => {
      const { panels: all, shares: now } = latest.current;
      const index = all.findIndex((p) => p.id === id);
      const old = now[index];
      if (old === undefined) return;
      const limits = free ? all.map((p, i) => (i === index ? { ...p, minSize: Math.min(size, p.minSize) } : p)) : all;
      const isLast = index === all.length - 1;
      move(resized(now, limits, isLast ? index - 1 : index, isLast ? old - size : size - old));
    },
    [move],
  );
  const enter = useCallback((member: Member) => void entered.current.push(member), []);
  const join = useCallback(
    (id: string) => {
      there.add(id);
      again((n) => n + 1);
      return () => {
        there.delete(id);
        again((n) => n + 1);
      };
    },
    [there],
  );
  const value = useMemo((): Panels => {
    // with each version the members render, and so say again where they stand
    void version;
    return { horizontal, enter, join, drag, give, length, shareOf: (id) => shares[panels.findIndex((p) => p.id === id)] ?? null, before: (line) => lines.find((l) => l.id === line)?.before ?? 0 };
  }, [horizontal, enter, join, drag, give, shares, panels, lines, version]);
  return (
    <Around value={value}>
      <View
        {...viewProps(props)}
        onLayout={(event) => {
          length.current = horizontal ? event.nativeEvent.layout.width : event.nativeEvent.layout.height;
        }}
        style={[{ width: '100%' }, resolved(style, { ...IDLE, horizontal, vertical: !horizontal }) as StyleProp<ViewStyle>, { flexDirection: horizontal ? 'row' : 'column' }]}
      >
        <Content>{children}</Content>
      </View>
    </Around>
  );
}

/** Makes a panel or a line one of its group. */
function useMember(member: Member): Panels | null {
  const group = use(Around);
  const join = group?.join;
  const id = keyOf(member);
  useLayoutEffect(() => join?.(id), [join, id]);
  useLayoutEffect(() => group?.enter(member));
  return group;
}

export interface ImperativePanelHandle {
  getId: () => string;
  getSize: () => number;
  resize: (size: number) => void;
  collapse: () => void;
  expand: (minSize?: number) => void;
  isCollapsed: () => boolean;
  isExpanded: () => boolean;
}

export type PanelProps = Omit<PartProps, 'ref'> & { defaultSize?: number | string; minSize?: number | string; maxSize?: number | string; collapsible?: boolean; collapsedSize?: number | string; order?: number; ref?: Ref<ImperativePanelHandle> };
export type SeparatorProps = PartProps & { withHandle?: boolean };

const percent = (value: number | string): number => Number.parseFloat(String(value));

export function Panel({ children, style, textStyle, defaultSize, minSize = 0, maxSize = 100, id: named, collapsible: _collapsible, collapsedSize = 0, order: _order, ref, ...props }: PanelProps): ReactNode {
  const own = useId();
  const id = named ?? own;
  const wanted = defaultSize === undefined ? null : percent(defaultSize);
  const least = percent(minSize);
  const folded = percent(collapsedSize);
  const group = useMember({ panel: { id, defaultSize: wanted, minSize: least, maxSize: percent(maxSize) } });
  const share = group?.shareOf(id) ?? wanted ?? 50;
  // the size it had before it was folded, to go back to
  const open = useRef(share);
  useImperativeHandle(
    ref,
    (): ImperativePanelHandle => ({
      getId: () => id,
      getSize: () => share,
      resize: (size) => group?.give(id, size),
      collapse: () => {
        if (share > folded) open.current = share;
        group?.give(id, folded, true);
      },
      expand: (size) => {
        if (share <= folded) group?.give(id, Math.max(open.current, size ?? least), true);
      },
      isCollapsed: () => share <= folded,
      isExpanded: () => share > folded,
    }),
    [group, id, share, least, folded],
  );
  return (
    <View {...viewProps(props)} style={[resolved(style, IDLE) as StyleProp<ViewStyle>, { flexGrow: share, flexShrink: 1, flexBasis: 0, overflow: 'hidden' }]}>
      <Content style={resolved(textStyle, IDLE)}>{children}</Content>
    </View>
  );
}

export function Separator({ children, style, textStyle, disabled = false, withHandle: _handle }: SeparatorProps): ReactNode {
  const id = useId();
  const group = useMember({ line: id });
  const latest = useRef(group);
  useLayoutEffect(() => {
    latest.current = group;
  });
  const responder = useMemo(() => {
    let move: ((before: number, by: number) => void) | null = null;
    return PanResponder.create({
      onStartShouldSetPanResponder: () => !disabled,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: () => {
        move = latest.current?.drag() ?? null;
      },
      onPanResponderMove: (_event, gesture) => {
        const around = latest.current;
        if (!around?.length.current) return;
        move?.(around.before(id), ((around.horizontal ? gesture.dx : gesture.dy) / around.length.current) * 100);
      },
    });
  }, [disabled, id]);
  return (
    <View
      {...responder.panHandlers}
      role="separator"
      accessible
      hitSlop={16}
      style={[group?.horizontal ? { width: 1, alignSelf: 'stretch' } : { height: 1, alignSelf: 'stretch' }, { alignItems: 'center', justifyContent: 'center', backgroundColor: '#e5e7eb' }, resolved(style, { ...IDLE, horizontal: !group?.horizontal, vertical: !!group?.horizontal }) as StyleProp<ViewStyle>]}
    >
      <Content style={resolved(textStyle, IDLE)}>{children}</Content>
    </View>
  );
}

export const PanelGroup = Group;
export const PanelResizeHandle = Separator;
export type { GroupProps as PanelGroupProps, SeparatorProps as PanelResizeHandleProps };
