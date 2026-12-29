import Constants from 'expo-constants';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import Animated, { useAnimatedStyle, useReducedMotion, useSharedValue, withSpring, withTiming } from 'react-native-reanimated';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { differences } from './src/capsule/compare';
import type { Capsule } from './src/capsule/types';
import { Handle } from './src/Handle';
import { useLook } from './src/look';
import { Pair } from './src/Pair';
import { shown } from './src/shown';
import { Stage, type StageRef } from './src/Stage';
import { useLaptop } from './src/useLaptop';

const KEEP_UP = 400;
const LANDS = { damping: 22, stiffness: 240 };

/** While the app is developed it is served by the laptop, so that is where the laptop is. */
const HOST = Constants.expoConfig?.hostUri?.replace(/:\d+$/, '') ?? null;
const PORT = Number(Constants.expoConfig?.extra?.morphPort);

export default function App() {
  const look = useLook();
  const { height } = useWindowDimensions();
  const still = useReducedMotion();
  const stage = useRef<StageRef>(null);
  /** the state both sides know of */
  const known = useRef<Capsule | null>(null);
  const [alone, setAlone] = useState(false);
  const [there, setThere] = useState(false);
  const [stayed, setStayed] = useState<string | null>(null);
  /** how far the component is above its place */
  const up = useSharedValue(0);
  const place = useAnimatedStyle(() => ({ transform: [{ translateY: still ? 0 : -up.value }], opacity: still ? 1 - Math.min(1, up.value / height) : 1 }));

  const land = (): void => {
    setThere(false);
    up.value = still ? withTiming(0) : withSpring(0, LANDS);
  };
  const { laptop, status } = useLaptop((capsule, sent) => {
    known.current = capsule;
    if (!sent) return void stage.current?.follow(capsule).then(() => (known.current = stage.current?.pack() ?? null));
    stage.current?.open(capsule);
    up.value = height;
    land();
  });
  const paired = status.at === 'paired';

  // what a person does here shows on the laptop
  useEffect(() => {
    if (!paired || there) return;
    const timer = setInterval(() => {
      const now = stage.current?.pack();
      if (!now || (known.current && !differences(known.current, now).length)) return;
      known.current = now;
      laptop.send(now, false);
    }, KEEP_UP);
    return () => clearInterval(timer);
  }, [laptop, paired, there]);

  const send = useCallback(() => {
    const now = stage.current?.pack();
    if (!now || !laptop.send(now, true)) return void (up.value = withTiming(0));
    known.current = now;
    setThere(true);
    up.value = withTiming(height, { duration: 260 });
  }, [height, laptop, up]);

  const asks = !alone && (status.at === 'away' || status.at === 'asking');
  return (
    <GestureHandlerRootView style={{ flex: 1, backgroundColor: look.page }}>
      <SafeAreaProvider>
        <StatusBar style="auto" />
        <SafeAreaView style={styles.fill}>
          {asks ? (
            <Pair host={HOST} port={PORT} status={status} pair={(address, code) => laptop.pair(address, code)} skip={() => setAlone(true)} />
          ) : (
            <>
              <Animated.View accessibilityElementsHidden={there} importantForAccessibility={there ? 'no-hide-descendants' : 'auto'} pointerEvents={there ? 'none' : 'auto'} style={[styles.fill, place]}>
                <ScrollView contentContainerStyle={styles.stage} keyboardShouldPersistTaps="handled">
                  <Stage ref={stage} left={(what) => setStayed(what.length ? `${what.length} part${what.length === 1 ? '' : 's'} of its state did not fit here: ${what.map((w) => w.name).join(', ')}` : null)} />
                </ScrollView>
              </Animated.View>
              {there && (
                <View pointerEvents="none" style={styles.gone}>
                  <Text style={[styles.title, { color: look.text }]}>{shown.name} is on the laptop</Text>
                </View>
              )}
              {stayed && !there && <Text style={[styles.note, { color: look.quiet }]}>{stayed}</Text>}
              <Handle up={up} status={status} there={there} send={send} back={land} connect={() => setAlone(false)} />
            </>
          )}
        </SafeAreaView>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  stage: { flexGrow: 1, alignItems: 'center', justifyContent: 'center', padding: 20 },
  gone: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center' },
  title: { fontSize: 17, fontWeight: '600' },
  note: { fontSize: 13, lineHeight: 18, paddingHorizontal: 20, paddingBottom: 8 },
});
