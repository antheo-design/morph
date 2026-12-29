import { useState, type ComponentType } from 'react';
import { View } from 'react-native';
import { useAnimatedReaction, type SharedValue } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { flatOf } from './skin-box';
import { both, FilterView, limitsOf, ROOM, swift, touchesOf, useRoom, type Fits } from './skin-filter';
import { leftOf, useFilterNow, withoutFilter } from './skin-filter-run';
import { listOf, splitMoving } from './skin-split';

/** The `filter` that Motion moves: SwiftUI is told of it at each frame, and has no style that Reanimated could write to. */
export interface Softness {
  cell: SharedValue<any> | undefined;
  /** what it is before anything has moved */
  first: unknown;
}

function useCell({ cell, first }: Softness): string | null {
  const [now, set] = useState<unknown>(first);
  useAnimatedReaction(
    () => (cell ? cell.value : null),
    (value, before) => {
      if (value !== before && value !== null) scheduleOnRN(set, value);
    },
    [cell],
  );
  return cell && typeof now === 'string' ? now : null;
}

/**
 * For `createMotion(Text, { soft: softly('both') })`: on iOS the element stands in a box that Motion moves, with a view
 * of SwiftUI between the two that draws its filter. Android draws a filter as it is, so the element is left alone there.
 * `fits` names the sides that are as long as what is in it, and `fills` those that what is around it may make longer.
 */
export const softly =
  (fits?: Fits, fills?: Fits) =>
  (Host: ComponentType<any>): ComponentType<any> => {
    if (!swift) return Host;
    function Soft({ softness, style, children, ref, onLayout, ...rest }: { softness: Softness; [prop: string]: any }) {
      // the last of them is what Motion moves, all of it on the box
      const given = listOf(style);
      const moved = given.pop();
      const said = useFilterNow(given);
      const filter = useCell(softness) ?? said;
      const { isTight, least, onAround, onInside } = useRoom(fits, fills, children);
      const { around, own } = splitMoving(given.map((entry) => withoutFilter(entry, leftOf(filter))));
      const touches = touchesOf(rest['pointerEvents'] ?? flatOf(given)['pointerEvents']);
      return (
        <View ref={ref} pointerEvents={touches} onLayout={both(onAround, onLayout)} style={[fits && ROOM, ...around, moved]}>
          <FilterView filter={filter} fits={fits} isTight={isTight} pointerEvents={touches}>
            <Host {...rest} {...(onInside ? { onLayout: onInside } : null)} style={[...own, { filter: leftOf(filter) }, fits ? { ...limitsOf(around), ...least } : FILL]}>
              {children}
            </Host>
          </FilterView>
        </View>
      );
    }
    Soft.displayName = `Soft(${Host.displayName ?? Host.name ?? 'Component'})`;
    return Soft;
  };

const FILL = { flex: 1 } as const;
