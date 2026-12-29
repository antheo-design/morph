import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

/**
 * Stand-ins for React Native's components that a helper can be rendered with in Node: each is an element of its name with
 * its style on it, and a Text tells what is inside it that it is in one, as React Native's does.
 */

type Style = Record<string, unknown>;
type Styles = Style | readonly Styles[] | false | null | undefined;

/** What a list of styles comes to, later ones over earlier ones. */
export function flattened(style: Styles): Style {
  if (!style) return {};
  return Array.isArray(style) ? Object.assign({}, ...(style as readonly Styles[]).map(flattened)) : (style as Style);
}

export interface Phone {
  dark?: boolean;
  width?: number;
  height?: number;
  rtl?: boolean;
  os?: 'ios' | 'android';
}

export function phone({ dark = false, width = 390, height = 844, rtl = false, os = 'ios' }: Phone = {}): Record<string, unknown> & { Text: React.ComponentType<Record<string, unknown>>; View: React.ComponentType<Record<string, unknown>> } {
  const Inside = React.createContext(false);
  const host = (name: string) => ({ children, style, onLayout: _onLayout, ...props }: { children?: React.ReactNode; style?: Styles; onLayout?: unknown }): React.ReactNode => {
    const flat = Object.fromEntries(Object.entries(flattened(style)).filter(([, v]) => v !== undefined));
    return React.createElement(name, { ...props, ...(Object.keys(flat).length ? { look: JSON.stringify(flat) } : {}) }, children);
  };
  const Plain = host('Text');
  return {
    Text: (props) => React.createElement(Inside.Provider, { value: true }, React.createElement(Plain, props)),
    View: host('View'),
    TextInput: host('TextInput'),
    Pressable: host('Pressable'),
    ScrollView: host('ScrollView'),
    unstable_TextAncestorContext: Inside,
    StyleSheet: { create: (styles: object) => styles, flatten: flattened, absoluteFill: { position: 'absolute', inset: 0 } },
    useColorScheme: () => (dark ? 'dark' : 'light'),
    useWindowDimensions: () => ({ width, height }),
    I18nManager: { isRTL: rtl },
    Platform: { OS: os, select: (by: Record<string, unknown>) => by[os] ?? by.default },
  };
}

/** What an element renders, as markup with each style as `look={…}`. */
export const rendered = (element: React.ReactNode): string => renderToStaticMarkup(element).replace(/ look="([^"]*)"/g, (_, look: string) => ` look=${look.replaceAll('&quot;', '"').replaceAll('&#x27;', "'").replaceAll('&amp;', '&')}`);

/** The same without the styles: which element stands in which. */
export const outline = (element: React.ReactNode): string => rendered(element).replace(/ look=\{.*?\}(?=[ >])/g, '');
