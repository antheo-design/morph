import { createContext, use, type ReactNode } from 'react';
import { ScrollView, type StyleProp, type ViewStyle } from 'react-native';
import { viewProps } from './element-props';
import { Part, resolved, type PartProps } from './lib-part';
import { IDLE } from './lib-state';
import { Content } from './text-content';

type Shows = 'auto' | 'always' | 'scroll' | 'hover';
const Bars = createContext<Shows>('hover');

/** Radix ScrollArea: a ScrollView, which draws its own scroll bar. A phone shows that while a finger scrolls; Android can let it stay. */
export function Root({ type = 'hover', scrollHideDelay: _delay, ...props }: PartProps & { type?: Shows; scrollHideDelay?: number }): ReactNode {
  return <Bars value={type}><Part {...props} base={{ overflow: 'hidden' }} /></Bars>;
}

export function Viewport({ children, style, textStyle, ...props }: PartProps): ReactNode {
  const shows = use(Bars);
  return (
    <ScrollView {...viewProps(props)} persistentScrollbar={shows === 'auto' || shows === 'always'} keyboardShouldPersistTaps="handled" nestedScrollEnabled style={[{ flexGrow: 0, width: '100%' }, resolved(style, IDLE) as StyleProp<ViewStyle>]}>
      <Content style={resolved(textStyle, IDLE)}>{children}</Content>
    </ScrollView>
  );
}

export function Scrollbar(_props: PartProps & { orientation?: 'horizontal' | 'vertical'; forceMount?: boolean }): ReactNode {
  return null;
}

export const ScrollAreaThumb = Scrollbar;
export const ScrollAreaCorner = Scrollbar;
export const Thumb = Scrollbar;
export const Corner = Scrollbar;

// the names Radix also gives them
export { Root as ScrollArea, Viewport as ScrollAreaViewport, Scrollbar as ScrollAreaScrollbar };
