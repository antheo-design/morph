import { useState, type ReactElement, type ReactNode, type Ref } from 'react';
import { Pressable, Text, View, type HostInstance, type StyleProp, type ViewStyle } from 'react-native';
import { resolved, type PartProps } from './lib-part';
import { IDLE, useControlled } from './lib-state';
import { dayName, monthGrid, monthName, picked, sameDay, weekDays, weekNumber, type Picked, type Range } from './lib-month';
import type { ButtonAttributes } from './element-types';
import { Content } from './text-content';
import { useTextStyle } from './text-scope';

/**
 * `react-day-picker`: a month of days. `mode`, the selection, the month shown and the days that are disabled work as
 * there; its own class names and replaced components are not applied, the grid draws itself.
 */

export type DateRange = Range;
type Matcher = Date | Date[] | boolean | ((day: Date) => boolean) | { before: Date; after?: undefined } | { after: Date; before?: undefined } | { from: Date; to: Date };

/** What a component of its own is called with; see `components`. */
interface Replaced {
  className?: string;
  style?: StyleProp<ViewStyle>;
  children?: ReactNode;
}

/** The components an app puts in place of the ones there. The grid here draws itself, so they are taken and not called. */
export interface Components {
  Root?: (props: Replaced & { rootRef?: Ref<HostInstance> }) => ReactNode;
  Chevron?: (props: Replaced & { orientation?: 'up' | 'down' | 'left' | 'right' }) => ReactNode;
  DayButton?: (props: DayButtonProps) => ReactNode;
  WeekNumber?: (props: Replaced) => ReactNode;
  [name: string]: ((props: never) => ReactNode) | undefined;
}

export interface DayPickerProps {
  mode?: 'single' | 'multiple' | 'range';
  selected?: Picked;
  defaultSelected?: Picked;
  onSelect?: ((selected: never) => void) | undefined;
  month?: Date;
  defaultMonth?: Date;
  onMonthChange?: (month: Date) => void;
  disabled?: Matcher | Matcher[];
  showOutsideDays?: boolean;
  /** the number of each week in front of it */
  showWeekNumber?: boolean;
  weekStartsOn?: number;
  required?: boolean;
  style?: PartProps['style'];
  textStyle?: PartProps['textStyle'];
  className?: string;
  classNames?: Record<string, string | undefined>;
  components?: Components;
  formatters?: Record<string, ((date: Date) => string) | undefined>;
  captionLayout?: 'label' | 'dropdown' | 'dropdown-months' | 'dropdown-years';
  numberOfMonths?: number;
  min?: number;
  max?: number;
  startMonth?: Date;
  endMonth?: Date;
  footer?: ReactNode;
  [data: `data-${string}`]: unknown;
}

function matches(matcher: Matcher, day: Date): boolean {
  if (typeof matcher === 'boolean') return matcher;
  if (typeof matcher === 'function') return matcher(day);
  if (matcher instanceof Date) return sameDay(matcher, day);
  if (Array.isArray(matcher)) return matcher.some((one) => sameDay(one, day));
  if ('from' in matcher) return day >= matcher.from && day <= matcher.to;
  return 'before' in matcher && matcher.before ? day < matcher.before : !!matcher.after && day > matcher.after;
}

export function DayPicker({ mode, selected, defaultSelected, onSelect, month, defaultMonth, onMonthChange, disabled, showOutsideDays = true, showWeekNumber, weekStartsOn = 0, required, min, max, numberOfMonths = 1, startMonth, endMonth, footer, style }: DayPickerProps): ReactNode {
  const [own, setOwn] = useState<Picked>(defaultSelected);
  // with `onSelect` the owner holds what is selected, also when that is nothing
  const chosen = onSelect ? selected : (selected ?? own);
  const [shown, show] = useControlled(month, defaultMonth ?? firstOf(chosen) ?? new Date(), onMonthChange);
  const text = useTextStyle();
  const off = (day: Date): boolean => (Array.isArray(disabled) && !disabled.every((one) => one instanceof Date) ? (disabled as Matcher[]).some((one) => matches(one, day)) : disabled !== undefined && matches(disabled as Matcher, day));
  const press = (day: Date): void => {
    if (!mode) return;
    const next = picked(mode, chosen, day, { required, min, max });
    setOwn(next);
    (onSelect as ((value: Picked) => void) | undefined)?.(next);
  };
  const months = Array.from({ length: Math.max(1, numberOfMonths) }, (_, i) => new Date(shown.getFullYear(), shown.getMonth() + i, 1));
  const monthsFrom = (from: Date, to: Date): number => (to.getFullYear() - from.getFullYear()) * 12 + to.getMonth() - from.getMonth();
  const canTurn = (by: number): boolean => (by < 0 ? !startMonth || monthsFrom(startMonth, shown) > 0 : !endMonth || monthsFrom(shown, endMonth) >= months.length);
  const turn = (by: number): void => show(new Date(shown.getFullYear(), shown.getMonth() + by, 1));
  const state = (day: Date): 'chosen' | 'between' | null => {
    if (!chosen) return null;
    if (chosen instanceof Date) return sameDay(chosen, day) ? 'chosen' : null;
    if (Array.isArray(chosen)) return chosen.some((one) => sameDay(one, day)) ? 'chosen' : null;
    if ((chosen.from && sameDay(chosen.from, day)) || (chosen.to && sameDay(chosen.to, day))) return 'chosen';
    return chosen.from && chosen.to && day > chosen.from && day < chosen.to ? 'between' : null;
  };
  const today = new Date();
  const button = (label: string, name: string, by: number): ReactElement => (
    <Pressable role="button" aria-label={name} disabled={!canTurn(by)} hitSlop={8} onPress={() => turn(by)} style={{ width: 36, height: 36, alignItems: 'center', justifyContent: 'center', opacity: canTurn(by) ? 1 : 0.4 }}>
      <Text style={[text, { fontSize: 18 }]}>{label}</Text>
    </Pressable>
  );
  const grid = (month: Date, index: number): ReactElement => (
    <View key={month.getTime()}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        {index === 0 ? button('\u2039', 'Previous month', -1) : <View style={{ width: 36 }} />}
        <Text role="heading" style={[text, { fontWeight: '600' }]}>{monthName(month)}</Text>
        {index === months.length - 1 ? button('\u203a', 'Next month', 1) : <View style={{ width: 36 }} />}
      </View>
      <View style={{ flexDirection: 'row' }}>
        {showWeekNumber ? <View style={{ width: 36 }} /> : null}
        {weekDays(weekStartsOn).map((name) => (
          <Text key={name} style={[text, { width: 36, textAlign: 'center', fontSize: 12, opacity: 0.6 }]}>{name}</Text>
        ))}
      </View>
      {monthGrid(month, weekStartsOn).map((week) => (
        <View key={week[0]?.getTime()} style={{ flexDirection: 'row' }}>
          {showWeekNumber ? <Text style={[text, { width: 36, lineHeight: 36, textAlign: 'center', fontSize: 12, opacity: 0.6 }]}>{weekNumber(week)}</Text> : null}
          {week.map((day) => {
            const outside = day.getMonth() !== month.getMonth();
            // beside another month a day of it would stand there twice
            if (outside && (!showOutsideDays || months.length > 1)) return <View key={day.getTime()} style={{ width: 36, height: 36 }} />;
            const is = state(day);
            const unable = off(day);
            return (
              <Pressable
                key={day.getTime()}
                role="button"
                aria-label={dayName(day)}
                aria-selected={is !== null}
                disabled={unable}
                onPress={() => press(day)}
                style={{ width: 36, height: 36, borderRadius: 6, alignItems: 'center', justifyContent: 'center', backgroundColor: is === 'chosen' ? '#18181b' : is === 'between' || sameDay(day, today) ? '#f4f4f5' : 'transparent' }}
              >
                <Text style={[text, { fontSize: 14, opacity: unable || outside ? 0.4 : 1 }, is === 'chosen' ? { color: '#fafafa' } : is === 'between' || sameDay(day, today) ? { color: '#18181b' } : null]}>{day.getDate()}</Text>
              </Pressable>
            );
          })}
        </View>
      ))}
    </View>
  );
  return (
    <View style={[{ alignSelf: 'flex-start', padding: 12, flexDirection: 'row', flexWrap: 'wrap', gap: 16 }, resolved(style, IDLE) as StyleProp<ViewStyle>]}>
      {months.map(grid)}
      {footer ? <View style={{ width: '100%' }}><Content>{footer}</Content></View> : null}
    </View>
  );
}

function firstOf(chosen: Picked): Date | undefined {
  if (!chosen || chosen instanceof Date) return chosen;
  return Array.isArray(chosen) ? chosen[0] : chosen.from;
}

/** Nothing of the grid takes a class name. */
export function getDefaultClassNames(): Record<string, string> {
  return {};
}

/** What a day is drawn with. An app hands it on to a button of its own, so its style is a plain one and asks for no state. */
export interface DayButtonProps extends ButtonAttributes {
  day: { date: Date };
  modifiers: Record<string, boolean>;
}

/** The days are drawn by the grid, so a replaced day button is never asked for. */
export function DayButton(_props: DayButtonProps): ReactNode {
  return null;
}
