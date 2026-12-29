import { useSyncExternalStore, type ReactNode } from 'react';
import { Pressable, type HostInstance } from 'react-native';
import { elementOf, page, view } from './sdk-page';

/**
 * Layers of UI SDK: what is open over the rest and closes with a press outside it. On a page the window hears every press.
 * On a phone a touch is told to the views it is on, so the outermost elements around a layer tell the page of it
 * (`touchPage`, `liftPage`). Beyond those an open layer has something behind it to press.
 */

interface Layer {
  el?: unknown;
  active(): boolean;
}

// where the core keeps the layers that are open, which it shares between copies of itself
const layers = (): Layer[] => (globalThis as Record<symbol, { stack?: Layer[] } | undefined>)[Symbol.for('ui-sdk.layers@2')]?.stack ?? [];

/** Whether a part is an open layer, asked again when one opens or closes. */
export function useLayer(part: { el?: unknown }): boolean {
  return useSyncExternalStore(page.watch, () => !!part.el && layers().some((layer) => layer.el === part.el && layer.active()));
}

// far past the edges of any screen
const REACH = { position: 'absolute', top: -4000, bottom: -4000, left: -4000, right: -4000 } as const;

interface Touch {
  readonly target: HostInstance;
  readonly nativeEvent: unknown;
}

/** On the elements around everything a component with layers draws: a finger that comes down in them comes down on the page. */
export function touchPage({ target, nativeEvent }: Touch): void {
  page.touch(elementOf(target), nativeEvent as { timestamp?: number });
}

/** The same for a finger that is lifted. A scroll takes the finger away before that, so it closes nothing. */
export function liftPage({ target, nativeEvent }: Touch): void {
  page.lift(elementOf(target), nativeEvent as { timestamp?: number });
}

/** Under an open layer: a press on it is a press on the page around the layer, and the layer says what that does. */
export function Outside(): ReactNode {
  const isHeard = useSyncExternalStore(page.watch, () => view.listens('pointerdown', 'click'));
  if (!isHeard) return null;
  return <Pressable testID="outside-press" accessible={false} style={REACH} onPressIn={({ nativeEvent }) => page.touch(page.body, nativeEvent)} onPress={({ nativeEvent }) => page.lift(page.body, nativeEvent)} />;
}
