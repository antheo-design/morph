import { Alert } from 'react-native';

/** `window.confirm`. A phone's question does not stop the code, so the answer is waited for. */
export function confirm(message?: unknown): Promise<boolean> {
  return new Promise((answer) => {
    Alert.alert(
      String(message ?? ''),
      undefined,
      [
        { text: 'Cancel', style: 'cancel', onPress: () => answer(false) },
        { text: 'OK', onPress: () => answer(true) },
      ],
      { cancelable: true, onDismiss: () => answer(false) },
    );
  });
}
