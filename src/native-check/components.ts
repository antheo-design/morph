import { table } from './table.js';
import type { PackageComponent } from './uses.js';

/**
 * What a package's component does with the children it is given:
 *   view   it puts them in a native view, which does not draw text ("Text strings must be rendered within a <Text>")
 *   text   it is text, so strings and numbers belong in it
 *   pass   it adds no view of its own: the children land in whatever is around it
 */
export type TakesChildren = 'view' | 'text' | 'pass';

const VIEWS = table<readonly string[]>({
  'react-native': ['View', 'Pressable', 'ScrollView', 'SafeAreaView', 'KeyboardAvoidingView', 'ImageBackground', 'Modal', 'TouchableOpacity', 'TouchableHighlight', 'TouchableWithoutFeedback', 'TouchableNativeFeedback', 'DrawerLayoutAndroid', 'InputAccessoryView', 'Image', 'FlatList', 'SectionList', 'RefreshControl'],
  'react-native-reanimated': ['View', 'ScrollView', 'Image', 'FlatList'],
  'react-native-gesture-handler': ['GestureHandlerRootView', 'GestureDetector', 'Pressable', 'ScrollView', 'RectButton', 'BorderlessButton', 'BaseButton', 'TouchableOpacity', 'TouchableHighlight', 'TouchableWithoutFeedback'],
  'react-native-safe-area-context': ['SafeAreaView', 'SafeAreaProvider'],
  'react-native-svg': ['default', 'Svg', 'G', 'Defs', 'ClipPath', 'Mask', 'Pattern', 'Symbol', 'Marker', 'LinearGradient', 'RadialGradient', 'ForeignObject', 'Path', 'Rect', 'Circle', 'Ellipse', 'Line', 'Polygon', 'Polyline'],
  '@shopify/react-native-skia': ['Canvas', 'Group', 'Fill', 'Rect', 'RoundedRect', 'Circle', 'Path', 'Paint', 'Mask', 'Text', 'Box'],
  '@react-native-masked-view/masked-view': ['default'],
  'react-native-keyboard-controller': ['KeyboardAwareScrollView', 'KeyboardAvoidingView', 'KeyboardStickyView', 'KeyboardProvider'],
  'expo-blur': ['BlurView', 'BlurTargetView'],
  'expo-linear-gradient': ['LinearGradient'],
  'expo-glass-effect': ['GlassView', 'GlassContainer'],
  'expo-image': ['ImageBackground'],
});

const TEXTS = table<readonly string[]>({
  'react-native': ['Text', 'TextInput'],
  'react-native-reanimated': ['Text'],
  'react-native-gesture-handler': ['Text', 'TextInput'],
  'react-native-svg': ['Text', 'TSpan', 'TextPath'],
});

const PASSES = table<readonly string[]>({
  react: ['Fragment', 'Suspense', 'StrictMode', 'Profiler', 'Activity', 'ViewTransition'],
  'react-native-reanimated': ['LayoutAnimationConfig', 'ReducedMotionConfig'],
});

/** What a package component does with its children; null for one this table does not know. */
export function takesChildren({ module, name }: PackageComponent): TakesChildren | null {
  if (TEXTS[module]?.includes(name)) return 'text';
  if (VIEWS[module]?.includes(name)) return 'view';
  return PASSES[module]?.includes(name) ? 'pass' : null;
}

/** The packages whose components draw native elements, for the props only a browser calls. */
const NATIVE_PACKAGES = new Set([...Object.keys(VIEWS), 'lucide-react-native', 'expo-image', 'expo-video']);

/** Whether a package component is a native element (or forwards its props to one). */
export function isNativeElement({ module }: PackageComponent): boolean {
  return NATIVE_PACKAGES.has(module);
}
