import type { ComponentType, ReactElement, Ref } from 'react';
import { View, type LayoutChangeEvent } from 'react-native';
import { flatOf } from './skin-box';
import { both, FilterView, limitsOf, ROOM, swift, touchesOf, useRoom, useTold, useTouched, type Fits, type Touched } from './skin-filter';
import { leftOf, useFilterNow, withoutFilter } from './skin-filter-run';
import { listOf, splitMoving } from './skin-split';

export interface MovingFilteredProps {
  /** the element: `Animated.View`, `Animated.Text`, `MovingPressable` */
  of: ComponentType<any>;
  /** a box that plays what the style says of how it changes: `Animated.View` */
  box?: ComponentType<any>;
  /** the element holds no other view, or takes touches: it stands inside, and the box plays all that moves it */
  inside?: boolean;
  /** which of its sides are as long as what is in it */
  fits?: Fits;
  /** which of those what is around it may make longer */
  fills?: Fits;
  /** code writes to its style */
  tells?: boolean;
  style?: object | null | undefined | false | ((state: Touched) => unknown);
  children?: any;
  ref?: Ref<any>;
  onLayout?: ((event: LayoutChangeEvent) => void) | undefined;
  [handler: `on${string}`]: ((...given: any[]) => any) | object | null | undefined;
  [prop: string]: any;
}

/**
 * A box with a `filter` that moves, or whose filter changes along a transition or in `@keyframes`. What is filtered goes
 * where the box goes, so it is inside what moves.
 */
export function MovingFiltered({ box, inside, fits, fills, tells, ...props }: MovingFilteredProps) {
  if (swift) return <Around box={box} inside={inside} fits={fits} fills={fills} tells={tells} {...props} />;
  const { of: Host, ...rest } = props as MovingFilteredProps;
  return <Host {...rest} />;
}

function Around({ of: Host, box: Box = View, inside, fits, fills, tells, style, children, ref, onLayout, ...rest }: MovingFilteredProps) {
  const asks = typeof style === 'function';
  const { state, told: touched } = useTouched(style, rest);
  const still = asks ? style(state) : style;
  const { told: written, box: outer, own: inner } = useTold(tells, ref);
  const said = useFilterNow(still);
  const filter = written ?? said;
  const { isTight, least, onAround, onInside } = useRoom(fits, fills, children);
  const left = leftOf(filter);
  // without its filter, more of an animation is of the box as a whole
  const split = (one: any): ReturnType<typeof splitMoving> => splitMoving(listOf(one).map((entry) => withoutFilter(entry, left)));
  const { around, own } = split(still);
  const touches = touchesOf(rest.pointerEvents ?? flatOf(still).pointerEvents);
  const places = [fits && ROOM, ...around, touches && { pointerEvents: touches }];
  const looks = (list: any[]): any[] => [...list, fits ? { ...limitsOf(around), ...least } : FILL];
  const filtered = (content: ReactElement): ReactElement => (
    <FilterView filter={filter} fits={fits} isTight={isTight} pointerEvents={touches}>
      {content}
    </FilterView>
  );
  const told = both(onAround, onLayout);
  if (inside)
    return (
      <Box ref={outer} style={places} onLayout={told}>
        {filtered(
          <Host ref={inner} {...rest} {...touched} {...(onInside ? { onLayout: onInside } : null)} style={asks ? (now: Touched) => looks(split(style(now)).own) : looks(own)}>
            {children}
          </Host>,
        )}
      </Box>
    );
  return (
    <Host ref={tells ? outer : ref} {...rest} {...touched} onLayout={told} style={places}>
      {filtered(
        <Box {...(onInside ? { onLayout: onInside } : null)} style={looks(own)}>
          {children}
        </Box>,
      )}
    </Host>
  );
}

const FILL = { flex: 1 } as const;
