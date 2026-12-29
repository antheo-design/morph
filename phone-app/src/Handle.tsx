import { Pressable, StyleSheet, Text, View } from 'react-native';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import { withSpring, type SharedValue } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import type { Status } from './laptop';
import { useLook } from './look';

export interface HandleProps {
  /** how far the component is above its place, which the finger moves */
  up: SharedValue<number>;
  status: Status;
  /** the component is on the laptop */
  there: boolean;
  send: () => void;
  back: () => void;
  connect: () => void;
}

/** A swipe this far, or this fast, sends the component away. */
const FAR = 90;
const FAST = 700;

/** The bar under the component: swiped up, it sends the component to the laptop. A press does the same. */
export function Handle({ up, status, there, send, back, connect }: HandleProps) {
  const look = useLook();
  const paired = status.at === 'paired';
  const swipe = usePanGesture({
    enabled: paired && !there,
    activeOffsetY: [-8, 8],
    onUpdate: (event) => {
      'worklet';
      up.value = Math.max(0, -event.translationY);
    },
    onDeactivate: (event) => {
      'worklet';
      if (!event.canceled && (-event.translationY > FAR || -event.velocityY > FAST)) scheduleOnRN(send);
      else up.value = withSpring(0);
    },
  });
  const [text, press] = there ? ['Bring it back', back] : paired ? ['Swipe up to send it to the laptop', send] : status.at === 'lost' ? ['Looking for the laptop…', null] : ['Connect to the laptop', connect];
  return (
    <GestureDetector gesture={swipe}>
      <View collapsable={false}>
        <Pressable accessibilityLabel={paired && !there ? 'Send it to the laptop' : text} accessibilityRole="button" disabled={!press} onPress={press ?? undefined} style={styles.bar}>
          {paired && !there && <View style={[styles.grip, { backgroundColor: look.quiet }]} />}
          <Text style={[styles.text, { color: there || (!paired && press) ? look.text : look.quiet }]}>{text}</Text>
        </Pressable>
      </View>
    </GestureDetector>
  );
}

const styles = StyleSheet.create({
  bar: { minHeight: 64, alignItems: 'center', justifyContent: 'center', gap: 10 },
  grip: { width: 36, height: 4, borderRadius: 2, opacity: 0.5 },
  text: { fontSize: 13, fontWeight: '500' },
});
