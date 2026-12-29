import type { Phone, StandIn } from '../phone.js';
import type { PropKind } from '../prop-kinds.js';
import type { Exports, Props } from '../react.js';
import { RenderError } from '../errors.js';
import { checkStyle, resolveStyle } from '../styles.js';
import { animated } from './animated.js';
import { coreTable, pressOf } from './core-props.js';
import { codegenNativeCommands, kindOf, nativeView, turboModules } from './native.js';

type Handler = ((event: object) => unknown) | undefined;

function components(phone: Phone): Exports {
  const { React } = phone;
  const h = React.createElement;

  const TextInside = React.createContext(false);
  const Text = (props: Props): unknown => {
    const inside = React.useContext(TextInside);
    const shown = phone.view(inside ? 'RCTVirtualText' : 'RCTText', { $kind: 'Text', $press: pressOf(props) }, coreTable(phone, 'Text'), props, props['children']);
    return inside ? shown : h(TextInside.Provider, { value: true }, shown);
  };
  /** A view inside text ends it: React Native asks for Text again in there. */
  const outsideText = (...children: unknown[]): unknown => h(TextInside.Provider, { value: false }, ...children);
  const View = (props: Props): unknown => phone.view('RCTView', { $kind: 'View' }, coreTable(phone, 'View'), props, outsideText(props['children']));

  const Pressable = (props: Props): unknown => {
    const [pressed, setPressed] = React.useState(false);
    const { children, style, disabled, accessibilityState } = props;
    const state = { pressed, hovered: false, focused: false };
    const $press = pressOf(props, {
      down: (event) => {
        setPressed(true);
        return (props['onPressIn'] as Handler)?.(event);
      },
      up: (event) => {
        setPressed(false);
        return (props['onPressOut'] as Handler)?.(event);
      },
    });
    const { $as, ...rest } = props;
    const own = { ...rest, accessible: props['accessible'] ?? true, style: typeof style === 'function' ? (style as (s: object) => unknown)(state) : style, ...(disabled === undefined || disabled === null ? {} : { accessibilityState: { ...(accessibilityState as object), disabled } }) };
    return phone.view('RCTView', { $kind: typeof $as === 'string' ? $as : 'Pressable', $press }, coreTable(phone, 'Pressable'), own, outsideText(typeof children === 'function' ? (children as (s: object) => unknown)(state) : children));
  };

  /** The older Touchable components: a pressable that fades or darkens. */
  const touchable = (kind: string, more: readonly string[]) => {
    const Touchable = (props: Props): unknown => {
      const table = new Map([...coreTable(phone, 'Pressable'), ...more.map((name): [string, PropKind] => [name, { kinds: new Set(['any']), words: new Set() }])]);
      if (kind !== 'TouchableWithoutFeedback') return phone.view('RCTView', { $kind: kind, $press: pressOf(props) }, table, { ...props, accessible: props['accessible'] ?? true }, outsideText(props['children']));
      const only = React.Children.only(props['children']) as { props: Props };
      return React.cloneElement(only, { ...Object.fromEntries(Object.entries(props).filter(([n]) => n !== 'children')), $press: pressOf(props) });
    };
    return Touchable;
  };

  const TextInput = (props: Props): unknown => {
    const ref = React.useRef<{ focus(): void } | null>(null);
    React.useLayoutEffect(() => {
      if (props['autoFocus'] === true) ref.current?.focus();
    }, []);
    const joined = (element: { focus(): void } | null): void => {
      ref.current = element;
      const given = props['ref'];
      if (typeof given === 'function') (given as (e: unknown) => void)(element);
      else if (given) (given as { current: unknown }).current = element;
    };
    return phone.view(props['multiline'] === true ? 'RCTMultilineTextInputView' : 'RCTSinglelineTextInputView', { $kind: 'TextInput', $press: { disabled: props['editable'] === false, longAfter: null } }, coreTable(phone, 'TextInput'), { ...props, ref: joined }, props['children']);
  };
  /** Which field has the focus, for the whole app. */
  TextInput.State = {
    currentlyFocusedInput: (): object | null => {
      const field = phone.focused === null ? null : phone.host.find(phone.focused)?.node;
      return field && /TextInput/.test(field.view) ? phone.element(field) : null;
    },
    focusTextInput: (field?: { focus(): void } | null): void => field?.focus(),
    blurTextInput: (field?: { blur(): void } | null): void => field?.blur(),
  };

  const Image = (props: Props): unknown => {
    const { source, src } = props;
    const given = source ?? src;
    if (typeof given === 'object' && given !== null && !Array.isArray(given) && 'uri' in given && typeof given.uri !== 'string') throw new RenderError('prop', `source of <Image> is an object whose uri is ${typeof given.uri}, where it takes text.`);
    if (typeof source === 'string') throw new RenderError('prop', "source of <Image> is text, where it takes { uri: '…' } or a required picture.");
    return phone.view('RCTImageView', { $kind: 'Image' }, coreTable(phone, 'Image'), props);
  };
  const size = { width: 100, height: 100 };
  const { Promise } = phone.realm;
  Object.assign(Image, {
    // a required picture is a number to the code, and its bundler knows its address
    resolveAssetSource: (source: unknown) => (typeof source === 'number' ? { uri: `asset:${source}`, scale: 1, ...size } : source),
    getSize: (_uri: string, done?: (width: number, height: number) => void) => (done ? phone.soon(() => done(size.width, size.height)) : Promise.resolve(size)),
    prefetch: (uri: string) => Promise.resolve(phone.ask('react-native', 'Image.prefetch', [uri], () => true)),
    queryCache: () => Promise.resolve({}),
  });
  const ImageBackground = (props: Props): unknown => phone.view('RCTView', { $kind: 'ImageBackground' }, coreTable(phone, 'ImageBackground'), props, props['children']);

  const ScrollView = (props: Props): unknown => phone.view('RCTScrollView', { $kind: 'ScrollView' }, coreTable(phone, 'ScrollView'), props, outsideText(props['refreshControl'], props['children']));

  const Switch = (props: Props): unknown => {
    const { value, onChange, onValueChange } = props;
    const press = (): void => {
      const next = value !== true;
      (onChange as Handler)?.({ nativeEvent: { value: next } });
      phone.handle(() => (onValueChange as ((v: boolean) => unknown) | undefined)?.(next));
    };
    return phone.view('RCTSwitch', { $kind: 'Switch', $press: { disabled: props['disabled'] === true, longAfter: null, press } }, coreTable(phone, 'Switch'), { accessible: true, ...props });
  };

  const ActivityIndicator = (props: Props): unknown => phone.view('RCTActivityIndicatorView', { $kind: 'ActivityIndicator' }, coreTable(phone, 'ActivityIndicator'), props);

  const Button = (props: Props): unknown => {
    if (typeof props['title'] !== 'string') throw new RenderError('prop', `title of <Button> is ${typeof props['title']}, where it takes text.`);
    return h(Pressable, { accessibilityRole: 'button', disabled: props['disabled'], onPress: props['onPress'], testID: props['testID'], accessibilityLabel: props['accessibilityLabel'] }, h(Text, null, props['title']));
  };

  const Modal = (props: Props): unknown => {
    const open = props['visible'] !== false;
    const shown = React.useRef(false);
    React.useEffect(() => {
      if (open && !shown.current) phone.soon(() => (props['onShow'] as Handler)?.({ nativeEvent: {} }));
      if (!open && shown.current) phone.soon(() => (props['onDismiss'] as (() => unknown) | undefined)?.());
      shown.current = open;
    });
    if (!open) return null;
    const close = props['onRequestClose'] as Handler;
    return phone.view('RCTModalHostView', { $kind: 'Modal', $back: close ? () => close({ nativeEvent: {} }) : undefined }, coreTable(phone, 'Modal'), props, outsideText(props['children']));
  };

  type Row = { item: unknown; index: number };
  /** An element, a component, or nothing: how the lists take their headers. */
  const slot = (what: unknown, props: object = {}): unknown => (what === null || what === undefined ? null : React.isValidElement(what) ? what : h(what, props));
  const LIST_ONLY = new Set(['data', 'renderItem', 'keyExtractor', 'sections', 'renderSectionHeader', 'renderSectionFooter', 'ListHeaderComponent', 'ListFooterComponent', 'ListEmptyComponent', 'ItemSeparatorComponent', 'SectionSeparatorComponent', 'ListItemComponent', 'numColumns', 'columnWrapperStyle', 'extraData', 'initialNumToRender', 'maxToRenderPerBatch', 'windowSize', 'getItemLayout', 'getItem', 'getItemCount', 'onEndReached', 'onEndReachedThreshold', 'onStartReached', 'onStartReachedThreshold', 'onViewableItemsChanged', 'viewabilityConfig', 'viewabilityConfigCallbackPairs', 'inverted', 'initialScrollIndex', 'updateCellsBatchingPeriod', 'refreshing', 'onRefresh', 'progressViewOffset', 'stickySectionHeadersEnabled', 'ListHeaderComponentStyle', 'ListFooterComponentStyle', 'debug', 'disableVirtualization', 'CellRendererComponent', 'legacyImplementation', 'strictMode', 'removeClippedSubviews', 'onScrollToIndexFailed']);

  /**
   * A place in a list. React Native draws each one in a class (CellRenderer), which calls renderItem in its own render:
   * so a hook in renderItem is an invalid hook call, and one in ListItemComponent is right.
   */
  class Cell extends React.Component {
    render(): unknown {
      return (this.props['draw'] as () => unknown)();
    }
  }

  /** Every row of a list, where a phone draws the ones on the screen first. */
  const rows = (props: Props, items: readonly unknown[], from: number): unknown[] => {
    const render = (props['renderItem'] ?? null) as ((row: Row & { separators: object }) => unknown) | null;
    if (!render && !props['ListItemComponent']) throw new RenderError('prop', 'A list is given no renderItem.');
    const keyOf = props['keyExtractor'] as ((item: unknown, index: number) => string) | undefined;
    return items.map((item, i) => {
      const index = from + i;
      const row = { item, index, separators: { highlight: () => {}, unhighlight: () => {}, updateProps: () => {} } };
      const named = item as { key?: unknown; id?: unknown } | null;
      const key = keyOf ? keyOf(item, index) : String(named?.key ?? named?.id ?? index);
      if (typeof key !== 'string') throw new RenderError('prop', `keyExtractor of a list gives ${typeof key}, where it must give text.`);
      const draw = (): unknown => h(React.Fragment, null, props['ListItemComponent'] ? h(props['ListItemComponent'], row) : render?.(row), index < from + items.length - 1 ? slot(props['ItemSeparatorComponent']) : null);
      return h(Cell, { key, draw });
    });
  };
  const listProps = (props: Props): Props => Object.fromEntries(Object.entries(props).filter(([name]) => !LIST_ONLY.has(name)));

  const FlatList = (props: Props): unknown => {
    const data = props['data'] as readonly unknown[] | null | undefined;
    if (data && typeof data.length !== 'number') throw new RenderError('prop', 'data of <FlatList> is no list.');
    const items = data ? Array.from(data) : [];
    const across = Number(props['numColumns'] ?? 1);
    const cells = rows(props, items, 0);
    const lines = across > 1 ? Array.from({ length: Math.ceil(cells.length / across) }, (_, i) => h(View, { key: i, style: [{ flexDirection: 'row' }, props['columnWrapperStyle']] }, ...cells.slice(i * across, (i + 1) * across))) : cells;
    return h(ScrollView, listProps(props), slot(props['ListHeaderComponent']), items.length ? lines : slot(props['ListEmptyComponent']), slot(props['ListFooterComponent']));
  };
  const SectionList = (props: Props): unknown => {
    const sections = (props['sections'] ?? []) as { data: readonly unknown[]; key?: string; renderItem?: unknown }[];
    const header = props['renderSectionHeader'] as ((at: object) => unknown) | undefined;
    const footer = props['renderSectionFooter'] as ((at: object) => unknown) | undefined;
    const around = (draw: ((at: object) => unknown) | undefined, section: object): unknown => (draw ? h(Cell, { draw: () => draw({ section }) }) : null);
    return h(ScrollView, listProps(props), slot(props['ListHeaderComponent']), sections.length ? sections.map((section, i) => h(React.Fragment, { key: section.key ?? i }, around(header, section), rows({ ...props, renderItem: section.renderItem ?? props['renderItem'] }, section.data, 0), around(footer, section))) : slot(props['ListEmptyComponent']), slot(props['ListFooterComponent']));
  };

  const RefreshControl = (props: Props): unknown => {
    if (typeof props['refreshing'] !== 'boolean') throw new RenderError('prop', 'refreshing of <RefreshControl> must be true or false.');
    return phone.view('RCTRefreshControl', { $kind: 'RefreshControl' }, coreTable(phone, 'View'), Object.fromEntries(Object.entries(props).filter(([n]) => coreTable(phone, 'View').has(n))));
  };
  /** Wrappers that are views with a few props of their own. */
  const wrapper = (kind: string, more: readonly string[]) => {
    const Wrapper = (props: Props): unknown => phone.view('RCTView', { $kind: kind }, coreTable(phone, 'View'), Object.fromEntries(Object.entries(props).filter(([name]) => !more.includes(name))), outsideText(props['children']));
    return Wrapper;
  };

  return {
    View, Text, Pressable, TextInput, Image, ImageBackground, ScrollView, Switch, ActivityIndicator, Button, Modal, FlatList, SectionList, VirtualizedList: FlatList, RefreshControl,
    TouchableOpacity: touchable('TouchableOpacity', ['activeOpacity']),
    TouchableHighlight: touchable('TouchableHighlight', ['activeOpacity', 'underlayColor', 'onShowUnderlay', 'onHideUnderlay']),
    TouchableWithoutFeedback: touchable('TouchableWithoutFeedback', []),
    TouchableNativeFeedback: Object.assign(touchable('TouchableNativeFeedback', ['background', 'useForeground']), { Ripple: () => ({}), SelectableBackground: () => ({}), SelectableBackgroundBorderless: () => ({}), canUseNativeForeground: () => true }),
    SafeAreaView: wrapper('SafeAreaView', []),
    KeyboardAvoidingView: wrapper('KeyboardAvoidingView', ['behavior', 'keyboardVerticalOffset', 'enabled', 'contentContainerStyle']),
    InputAccessoryView: wrapper('InputAccessoryView', ['nativeID', 'backgroundColor']),
    StatusBar: Object.assign(() => null, { currentHeight: 47, setBarStyle: () => {}, setHidden: () => {}, setBackgroundColor: () => {}, setTranslucent: () => {}, pushStackEntry: () => ({}), popStackEntry: () => {}, replaceStackEntry: () => ({}) }),
    unstable_TextAncestorContext: TextInside,
  };
}

function apis(phone: Phone): Exports {
  const { React, settings } = phone;
  const say = (name: string) => (...args: unknown[]): void => phone.called('react-native', name, args);
  const { Promise } = phone.realm;
  const answer = (name: string, usual: unknown) => (...args: unknown[]): Promise<unknown> => Promise.resolve(phone.ask('react-native', name, args, () => usual));
  /** A value of the phone that can change while a component stands. */
  const watched = <T>(event: string, read: () => T): T => React.useSyncExternalStore((changed) => phone.listen(event, changed as (v: never) => void).remove, read);

  const sizes = (): { width: number; height: number; scale: number; fontScale: number } => ({ ...settings.window, scale: settings.scale, fontScale: settings.fontScale });
  let known = sizes();
  const size = (): typeof known => {
    const now = sizes();
    if (JSON.stringify(now) !== JSON.stringify(known)) known = now;
    return known;
  };

  const Platform = {
    OS: settings.platform,
    Version: settings.platform === 'ios' ? '26.0' : 36,
    isPad: false, isTV: false, isVision: false, isTesting: true,
    constants: {},
    select: (by: Record<string, unknown>) => (settings.platform in by ? by[settings.platform] : 'native' in by ? by['native'] : by['default']),
  };

  const fill = Object.freeze({ position: 'absolute', left: 0, right: 0, top: 0, bottom: 0 });
  const StyleSheet = {
    create: (sheets: Record<string, Record<string, unknown>>) => {
      for (const [name, sheet] of Object.entries(sheets)) {
        if (typeof sheet !== 'object' || sheet === null) throw new RenderError('prop', `The style ${name} is ${typeof sheet}, where StyleSheet.create takes an object.`);
        checkStyle(`the style sheet's ${name}`, sheet, (property) => phone.ignored.add(`style.${property}`));
      }
      return sheets;
    },
    flatten: (style: unknown) => (style === null || style === undefined || style === false ? undefined : resolveStyle(style)),
    compose: (a: unknown, b: unknown) => (a && b ? [a, b] : (a ?? b)),
    absoluteFill: fill,
    hairlineWidth: 1 / settings.scale,
    setStyleAttributePreprocessor: () => {},
  };

  const Alert = {
    alert: (title: string, message?: string, buttons?: { text?: string; onPress?: (value?: string) => unknown; style?: string }[], options?: object) => {
      if (typeof title !== 'string') throw new RenderError('prop', `Alert.alert is given a title that is ${typeof title}, where it takes text.`);
      phone.called('react-native', 'Alert.alert', [title, message, buttons, options]);
    },
    prompt: say('Alert.prompt'),
  };

  const Keyboard = {
    dismiss: () => {
      phone.called('react-native', 'Keyboard.dismiss', []);
      const input = phone.focused === null ? null : phone.host.find(phone.focused)?.node;
      if (input) phone.soon(() => phone.blur(input));
    },
    addListener: (event: string, listener: (value: never) => void) => phone.listen(event, listener),
    removeAllListeners: () => {},
    isVisible: () => phone.focused !== null,
    metrics: () => undefined,
    scheduleLayoutAnimation: () => {},
  };

  /** PanResponder: the older gesture API, answered through the responder props it gives out. */
  const PanResponder = {
    create: (config: Record<string, ((event: object, gesture: object) => unknown) | undefined>) => {
      const gesture = { stateID: 1, moveX: 0, moveY: 0, x0: 0, y0: 0, dx: 0, dy: 0, vx: 0, vy: 0, numberActiveTouches: 1 };
      let last = 0;
      /** Where the finger is now, worked out as React Native does it, before the handler hears of it. */
      const follow = (name: string, { pageX, pageY, timestamp }: { pageX: number; pageY: number; timestamp: number }): void => {
        if (name === 'onPanResponderGrant') Object.assign(gesture, { x0: pageX, y0: pageY, moveX: pageX, moveY: pageY, dx: 0, dy: 0, vx: 0, vy: 0 });
        if (name === 'onPanResponderMove') {
          const time = Math.max(1, timestamp - last);
          Object.assign(gesture, { vx: (pageX - gesture.moveX) / time, vy: (pageY - gesture.moveY) / time, moveX: pageX, moveY: pageY, dx: pageX - gesture.x0, dy: pageY - gesture.y0 });
        }
        last = timestamp;
      };
      const pass = (name: string) => (event: { nativeEvent: { pageX: number; pageY: number; timestamp: number } }) => {
        follow(name, event.nativeEvent);
        return config[name]?.(event, { ...gesture });
      };
      return { panHandlers: { onStartShouldSetResponder: pass('onStartShouldSetPanResponder'), onMoveShouldSetResponder: pass('onMoveShouldSetPanResponder'), onResponderGrant: pass('onPanResponderGrant'), onResponderMove: pass('onPanResponderMove'), onResponderRelease: pass('onPanResponderRelease'), onResponderTerminate: pass('onPanResponderTerminate'), onResponderTerminationRequest: pass('onPanResponderTerminationRequest') }, getInteractionHandle: () => null };
    },
  };

  /** A scheme the app sets covers up what the phone is set to, and changes of that are not heard until it is taken back. */
  let ownScheme: 'light' | 'dark' | null = null;
  const scheme = (): 'light' | 'dark' => ownScheme ?? settings.colorScheme;

  return {
    Platform, StyleSheet, Alert, Keyboard, PanResponder,
    Dimensions: { get: () => size(), addEventListener: (_: string, listener: (value: never) => void) => phone.listen('dimensions', listener), set: () => {} },
    PixelRatio: { get: () => settings.scale, getFontScale: () => settings.fontScale, getPixelSizeForLayoutSize: (n: number) => Math.round(n * settings.scale), roundToNearestPixel: (n: number) => Math.round(n * settings.scale) / settings.scale },
    Appearance: { getColorScheme: scheme, setColorScheme: (own: 'light' | 'dark' | 'unspecified' | 'auto') => {
      const before = scheme();
      ownScheme = own === 'light' || own === 'dark' ? own : null;
      if (scheme() !== before) phone.emit('appearance', { colorScheme: scheme() });
    }, addChangeListener: (listener: (value: never) => void) => phone.listen('appearance', (value: { colorScheme: string }) => value.colorScheme === scheme() && listener(value as never)) },
    AccessibilityInfo: {
      isReduceMotionEnabled: () => Promise.resolve(settings.reduceMotion),
      isScreenReaderEnabled: () => Promise.resolve(settings.screenReader),
      isBoldTextEnabled: () => Promise.resolve(false),
      isGrayscaleEnabled: () => Promise.resolve(false),
      isInvertColorsEnabled: () => Promise.resolve(false),
      isReduceTransparencyEnabled: () => Promise.resolve(false),
      prefersCrossFadeTransitions: () => Promise.resolve(false),
      isAccessibilityServiceEnabled: () => Promise.resolve(settings.screenReader),
      isHighTextContrastEnabled: () => Promise.resolve(false),
      isDarkerSystemColorsEnabled: () => Promise.resolve(false),
      getRecommendedTimeoutMillis: (ms: number) => Promise.resolve(ms),
      addEventListener: (event: string, listener: (value: never) => void) => phone.listen(`accessibility ${event}`, listener),
      announceForAccessibility: say('AccessibilityInfo.announceForAccessibility'),
      announceForAccessibilityWithOptions: say('AccessibilityInfo.announceForAccessibility'),
      setAccessibilityFocus: say('AccessibilityInfo.setAccessibilityFocus'),
      sendAccessibilityEvent: say('AccessibilityInfo.sendAccessibilityEvent'),
    },
    AppState: { get currentState() { return settings.appState; }, isAvailable: true, addEventListener: (event: string, listener: (value: never) => void) => phone.listen(`app ${event}`, listener) },
    BackHandler: { addEventListener: (_: string, listener: (value: never) => void) => phone.listen('back', listener), exitApp: say('BackHandler.exitApp') },
    Linking: { openURL: answer('Linking.openURL', true), canOpenURL: () => Promise.resolve(true), openSettings: answer('Linking.openSettings', undefined), getInitialURL: () => Promise.resolve(null), addEventListener: (_: string, listener: (value: never) => void) => phone.listen('url', listener), sendIntent: answer('Linking.sendIntent', undefined) },
    Share: { share: answer('Share.share', { action: 'sharedAction' }), sharedAction: 'sharedAction', dismissedAction: 'dismissedAction' },
    Vibration: { vibrate: say('Vibration.vibrate'), cancel: say('Vibration.cancel') },
    ToastAndroid: { show: say('ToastAndroid.show'), showWithGravity: say('ToastAndroid.show'), showWithGravityAndOffset: say('ToastAndroid.show'), SHORT: 0, LONG: 1, TOP: 0, BOTTOM: 1, CENTER: 2 },
    ActionSheetIOS: { showActionSheetWithOptions: say('ActionSheetIOS.showActionSheetWithOptions'), showShareActionSheetWithOptions: say('ActionSheetIOS.showShareActionSheetWithOptions'), dismissActionSheet: say('ActionSheetIOS.dismissActionSheet') },
    LayoutAnimation: { configureNext: say('LayoutAnimation.configureNext'), create: () => ({}), easeInEaseOut: say('LayoutAnimation.configureNext'), linear: say('LayoutAnimation.configureNext'), spring: say('LayoutAnimation.configureNext'), Types: {}, Properties: {}, Presets: {} },
    LogBox: { ignoreLogs: () => {}, ignoreAllLogs: () => {} },
    I18nManager: { isRTL: false, doLeftAndRightSwapInRTL: true, allowRTL: () => {}, forceRTL: () => {}, swapLeftAndRightInRTL: () => {}, getConstants: () => ({ isRTL: false, doLeftAndRightSwapInRTL: true }) },
    AppRegistry: { registerComponent: () => 'app' },
    UIManager: { setLayoutAnimationEnabledExperimental: () => {}, hasViewManagerConfig: () => false, getViewManagerConfig: () => null },
    PlatformColor: (...names: string[]) => ({ semantic: names }),
    DynamicColorIOS: (by: object) => ({ dynamic: by }),
    processColor: colourReader(phone, () => settings.platform === 'android'),
    findNodeHandle: (element: { isConnected?: boolean } | null) => (element ? 1 : null),
    useWindowDimensions: () => watched('dimensions', size),
    useColorScheme: () => watched('appearance', scheme),
  };
}

/** A colour as the number React Native hands on, read by its own parser: `0xaarrggbb`, with a sign on Android. What is no colour is undefined. */
function colourReader({ realm }: Phone, isSigned: () => boolean): (colour: unknown) => unknown {
  let read: ((colour: unknown) => number | null) | null = null;
  return (colour) => {
    if (colour === null || colour === undefined || typeof colour === 'object') return colour;
    if (!read) {
      const parser = realm.installed('@react-native/normalize-colors') as unknown as typeof read | { default: typeof read };
      read = typeof parser === 'function' ? parser : (parser?.default ?? null);
    }
    const made = read?.(colour) ?? null;
    if (made === null) return undefined;
    const turned = ((made << 24) | (made >>> 8)) >>> 0;
    return isSigned() ? turned | 0 : turned;
  };
}

/** What native code sends to JavaScript by name. */
const emitter = (phone: Phone): object => ({
  addListener: (event: string, listener: (value: never) => void) => phone.listen(`device ${event}`, listener),
  emit: (event: string, value: unknown) => phone.emit(`device ${event}`, value),
  removeAllListeners: () => {},
  listenerCount: (event: string) => phone.listenersOf(`device ${event}`).length,
});

/** React Native itself: its components, held to their own types, and the parts of the phone they reach. */
export const reactNative: StandIn = (phone) => {
  const modules = turboModules(phone);
  const views = components(phone);
  // few files use it, and it loads a part of React Native
  let moving: Exports | null = null;
  const lazily = (name: string) => ({ enumerable: true, get: () => (moving ??= animated(phone, views))[name] });
  const exports: Exports = {
    ...views, ...apis(phone),
    TurboModuleRegistry: modules,
    AssetRegistry: { registerAsset: () => 1, getAssetByID: (id: number) => ({ hash: String(id), name: `asset-${id}`, type: 'png', httpServerLocation: '/assets', scales: [1], width: 100, height: 100 }) },
    DeviceEventEmitter: emitter(phone),
    NativeEventEmitter: function NativeEventEmitter() {
      return emitter(phone);
    },
    NativeModules: new Proxy({}, { get: (_, name) => (typeof name === 'string' ? (modules.get(name) ?? undefined) : undefined) }),
    requireNativeComponent: (view: string) => nativeView(phone, view, kindOf(view)),
    codegenNativeComponent: (view: string) => nativeView(phone, view, kindOf(view)),
    codegenNativeCommands: codegenNativeCommands(phone)['default'],
    NativeComponentRegistry: { get: (view: string) => nativeView(phone, view, kindOf(view)) },
  };
  return Object.defineProperties(exports, Object.fromEntries(['Animated', 'Easing', 'useAnimatedValue', 'useAnimatedValueXY'].map((name) => [name, lazily(name)])));
};
