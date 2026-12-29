import type { DOMProps } from 'expo/dom';
import { useCallback, useEffect, useMemo, useRef, type ComponentType, type ReactNode } from 'react';
import { StyleSheet, useColorScheme, useWindowDimensions, View } from 'react-native';
import { pack, unpack, type Crossed, type Run } from './web-crossing';

/** What a page of a web view is given: the props of its component, written as text, and a way to run a function of the app. */
export interface PageProps {
  given: string;
  scheme: 'light' | 'dark';
  run: (path: string, args: string) => Promise<string>;
  dom?: DOMProps;
}

export interface WebPartProps {
  /** the page, a file with `'use dom'` */
  page: ComponentType<PageProps>;
  /** the props of the component in it */
  given: object;
  /**
   * How tall it is. `content`: as tall as what it shows. `fill`: as tall as what is around it leaves (`h-full`). `cover`: it
   * lies over what is around it (`absolute inset-0`). `screen`: as tall as the screen.
   */
  size?: 'content' | 'fill' | 'cover' | 'screen';
  /** settings of the web view, over the ones here */
  dom?: DOMProps;
}

const styles = StyleSheet.create({ fill: { flex: 1 }, asTallAsItsContent: { flex: 0, width: '100%' }, clear: { backgroundColor: 'transparent' } });

/** A part of the app that a phone has no native views for: it runs in a web view, as it did on the web. */
export function WebPart({ page: Page, given, size = 'content', dom }: WebPartProps): ReactNode {
  const scheme = useColorScheme() === 'dark' ? 'dark' : 'light';
  const { height } = useWindowDimensions();

  const functions = new Map<string, Run>();
  const written = JSON.stringify(pack(given, (run, path) => functions.set(path, run)));
  // the page always runs the functions of the newest render
  const newest = useRef(functions);
  useEffect(() => {
    newest.current = functions;
  });
  const run = useCallback(async (path: string, args: string) => {
    const result = await newest.current.get(path)?.(...(unpack(JSON.parse(args) as Crossed) as unknown[]));
    return JSON.stringify(pack(result));
  }, []);

  const byContent = size === 'content';
  // the page is only told of a render when something it was given is different
  const page = useMemo(
    () => <Page given={written} scheme={scheme} run={run} dom={{ matchContents: byContent, scrollEnabled: false, containerStyle: byContent ? styles.asTallAsItsContent : styles.fill, style: styles.clear, ...dom }} />,
    [Page, written, scheme, run, byContent, dom],
  );
  return <View style={size === 'fill' ? styles.fill : size === 'cover' ? StyleSheet.absoluteFill : size === 'screen' ? { height } : undefined}>{page}</View>;
}
