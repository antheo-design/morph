import type { StandIn } from '../phone.js';
import { flashList, safeArea, webView } from './community.js';
import { expo, expoModulesCore, expoRouter } from './expo.js';
import { gestureHandler } from './gestures.js';
import { codegenNativeCommands, codegenNativeComponent } from './native.js';
import { reactNative } from './react-native.js';
import { reanimated } from './reanimated/index.js';
import { skia } from './skia.js';
import { svg } from './svg.js';
import { worklets } from './worklets.js';

/**
 * The packages the render check answers itself, by name. Every other one is loaded as it is installed. A package with
 * native code of its own works when that code comes in through `requireNativeComponent`, `codegenNativeComponent` or
 * Expo's modules: its views then stand in the tree, and what it asks of its modules is recorded (native.ts).
 */
export const STAND_INS: Readonly<Record<string, StandIn>> = {
  '@shopify/flash-list': flashList,
  '@shopify/react-native-skia': skia,
  expo,
  'expo-modules-core': expoModulesCore,
  'expo-router': expoRouter,
  'react-native': reactNative,
  'react-native/Libraries/Utilities/codegenNativeCommands': codegenNativeCommands,
  'react-native/Libraries/Utilities/codegenNativeComponent': codegenNativeComponent,
  'react-native-gesture-handler': gestureHandler,
  'react-native-reanimated': reanimated,
  'react-native-safe-area-context': safeArea,
  'react-native-svg': svg,
  'react-native-webview': webView,
  'react-native-worklets': worklets,
};
