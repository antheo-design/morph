import { createContext, use, useEffect, useId, useState, useSyncExternalStore, type ReactElement, type ReactNode } from 'react';
import { Modal, StyleSheet, View } from 'react-native';
import { Content } from './text-content';
import { TextScope, useTextStyle } from './text-scope';

/** What stands over the app, in the order it came. */
class Shown {
  private entries: readonly { id: string; node: ReactElement }[] = [];
  private readonly listeners = new Set<() => void>();

  readonly list = (): readonly { id: string; node: ReactElement }[] => this.entries;
  readonly listen = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };

  put(id: string, node: ReactElement): void {
    const known = this.entries.some((entry) => entry.id === id);
    this.set(known ? this.entries.map((entry) => (entry.id === id ? { id, node } : entry)) : [...this.entries, { id, node }]);
  }

  remove(id: string): void {
    this.set(this.entries.filter((entry) => entry.id !== id));
  }

  private set(entries: Shown['entries']): void {
    this.entries = entries;
    for (const listener of this.listeners) listener();
  }
}

const Host = createContext<Shown | null>(null);

export interface OverlayHostProps {
  children?: ReactNode;
}

/** Goes around the app once. What is `fixed` on the web is drawn over everything in it. */
export function OverlayHost({ children }: OverlayHostProps): ReactNode {
  const [shown] = useState(() => new Shown());
  return (
    <Host value={shown}>
      <View style={styles.app}>
        <Content>{children}</Content>
        <Layers shown={shown} />
      </View>
    </Host>
  );
}

function Layers({ shown }: { shown: Shown }): ReactNode {
  const entries = useSyncExternalStore(shown.listen, shown.list, shown.list);
  return entries.map(({ id, node }) => (
    <View key={id} pointerEvents="box-none" style={StyleSheet.absoluteFill}>
      {node}
    </View>
  ));
}

export interface OverlayProps {
  children?: ReactNode;
  /** it covers the whole screen, so nothing under it can be touched while it is there */
  cover?: boolean;
}

/**
 * `position: fixed`: a place on the screen and not in the box around it. What covers the screen is a Modal, which needs
 * no host. Anything smaller has to leave the rest of the app in reach, which a Modal does not: OverlayHost draws it.
 */
export function Overlay({ children, cover = false }: OverlayProps): ReactNode {
  if (cover) {
    return (
      <Modal transparent statusBarTranslucent navigationBarTranslucent animationType="none" onRequestClose={ignore}>
        <Content>{children}</Content>
      </Modal>
    );
  }
  return <Hosted>{children}</Hosted>;
}

function Hosted({ children }: OverlayProps): ReactNode {
  const host = use(Host);
  const id = useId();
  const text = useTextStyle();
  // the host is not inside the components around this place, so the text style they hand down is taken along
  useEffect(() => host?.put(id, <TextScope style={text}>{children}</TextScope>));
  useEffect(() => () => host?.remove(id), [host, id]);
  useEffect(() => {
    if (__DEV__ && !host) console.warn('Something here stands over the whole app on the web. Put <OverlayHost> of morph-native/look-overlay around the app; until then it is placed in the box it is in.');
  }, [host]);
  return host ? null : <Content>{children}</Content>;
}

/** Android asks for this: its back button does nothing to a box that covers the screen, as on the web. */
const ignore = (): void => undefined;

const styles = StyleSheet.create({
  app: { flex: 1 },
});
