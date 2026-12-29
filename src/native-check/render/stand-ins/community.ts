import type { StandIn } from '../phone.js';
import type { Exports, Props } from '../react.js';
import { RenderError } from '../errors.js';
import { coreTable } from './core-props.js';

/** The room a phone with a notch keeps free at its edges. */
const INSETS = { top: 47, right: 0, bottom: 34, left: 0 };

/** react-native-safe-area-context, as under the SafeAreaProvider an app has at its root (Expo Router puts one there). */
export const safeArea: StandIn = (phone) => {
  const { React } = phone;
  const Insets = React.createContext(INSETS);
  const frame = (): object => ({ x: 0, y: 0, ...phone.settings.window });
  const SafeAreaView = (props: Props): unknown => {
    const { edges, mode, ...rest } = props;
    void mode;
    const insets = React.useContext(Insets);
    const sides = Array.isArray(edges) ? (edges as (keyof typeof INSETS)[]) : (Object.keys(typeof edges === 'object' && edges !== null ? edges : insets) as (keyof typeof INSETS)[]);
    const room = Object.fromEntries(sides.map((side) => [`padding${side[0]?.toUpperCase() ?? ''}${side.slice(1)}`, insets[side]]));
    return phone.view('RNCSafeAreaView', { $kind: 'SafeAreaView' }, coreTable(phone, 'View'), { ...rest, style: [rest['style'], room] }, props['children']);
  };
  const Provider = (props: Props): unknown => React.createElement(Insets.Provider, { value: (props['initialMetrics'] as { insets?: typeof INSETS } | null | undefined)?.insets ?? INSETS }, props['children']);
  return {
    SafeAreaProvider: Provider, SafeAreaView, SafeAreaInsetsContext: Insets, initialWindowMetrics: { insets: INSETS, frame: frame() },
    SafeAreaListener: ({ children }: Props) => children,
    useSafeAreaInsets: () => React.useContext(Insets), useSafeAreaFrame: frame,
  } satisfies Exports;
};

/** react-native-webview: a page stands in the tree by its source, and nothing of it runs. */
export const webView: StandIn = (phone) => {
  const { React } = phone;
  const COMMANDS = ['postMessage', 'injectJavaScript', 'reload', 'stopLoading', 'goBack', 'goForward', 'requestFocus', 'clearCache', 'clearHistory'];
  const WebView = (props: Props): unknown => {
    const { ref, source, ...rest } = props;
    if (source !== undefined && (typeof source !== 'object' || source === null || !('uri' in source || 'html' in source))) throw new RenderError('prop', 'source of <WebView> takes { uri: … } or { html: … }.');
    React.useImperativeHandle(ref, () => Object.fromEntries(COMMANDS.map((name) => [name, (...args: unknown[]) => phone.called('react-native-webview', name, args)])));
    const table = new Map(coreTable(phone, 'View'));
    for (const name of Object.keys(props)) if (!table.has(name)) table.set(name, { kinds: new Set(['any']), words: new Set() });
    return phone.view('RNCWebView', { $kind: 'WebView' }, table, { ...rest, source });
  };
  return { WebView, default: WebView };
};

/** @shopify/flash-list: a list whose rows are measured on a phone. Here every row is drawn, as in a FlatList. */
export const flashList: StandIn = (phone) => {
  const { FlatList } = phone.package('react-native');
  const OWN = new Set(['estimatedItemSize', 'estimatedListSize', 'estimatedFirstItemOffset', 'getItemType', 'overrideItemLayout', 'drawDistance', 'masonry', 'optimizeItemArrangement', 'maintainVisibleContentPosition', 'onLoad', 'onCommitLayoutEffect', 'maxItemsInRecyclePool', 'overrideProps', 'stickyHeaderIndices', 'stickyHeaderConfig']);
  const FlashList = (props: Props): unknown => phone.React.createElement(FlatList, Object.fromEntries(Object.entries(props).filter(([name]) => !OWN.has(name))));
  return { FlashList };
};
