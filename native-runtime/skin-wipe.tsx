import { StyleSheet, View } from 'react-native';
import Animated from 'react-native-reanimated';

/** The box an element is seen through while the sides it is cut at move: before and after, all of it shows, and what it draws beside itself. */
export function Wipe({ style }: { style: any }) {
  return (
    <View style={styles.fill}>
      <Animated.View style={[styles.box, style]} />
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flexGrow: 1 },
  box: { position: 'absolute', top: '-100%', right: '-100%', bottom: '-100%', left: '-100%', backgroundColor: '#000000' },
});
