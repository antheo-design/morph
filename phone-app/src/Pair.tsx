import { useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { addressOf, type Status } from './laptop';
import { useLook } from './look';

export interface PairProps {
  /** the laptop's address when the app knows it: the app came from there */
  host: string | null;
  port: number;
  status: Status;
  pair: (address: string, code: string) => void;
  /** goes on without a laptop */
  skip: () => void;
}

/** Asks for the code on the laptop's screen. The address is asked for only when the app cannot know it. */
export function Pair({ host, port, status, pair, skip }: PairProps) {
  const look = useLook();
  const [code, setCode] = useState('');
  const [address, setAddress] = useState(host ?? '');
  const [own, setOwn] = useState(host === null);
  const [wrong, setWrong] = useState<string | null>(null);
  const asking = status.at === 'asking';
  const said = wrong ?? (status.at === 'away' ? status.why : null);

  const go = (digits: string): void => {
    if (asking || digits.length !== 6) return;
    const to = addressOf(address, port);
    setWrong(to ? null : 'The address is the numbers Morph shows beside the code, such as 192.168.1.7.');
    if (!to) return setOwn(true);
    setCode('');
    pair(to, digits);
  };

  return (
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={styles.page}>
      <View style={styles.form}>
        <Text accessibilityRole="header" style={[styles.title, { color: look.text }]}>
          Type the code on your laptop
        </Text>
        <TextInput
          accessibilityLabel="Code"
          autoComplete="one-time-code"
          autoFocus
          caretHidden={code.length === 6}
          keyboardType="number-pad"
          maxLength={6}
          onChangeText={(typed) => {
            const digits = typed.replace(/\D/g, '');
            setCode(digits);
            if (digits.length === 6) go(digits);
          }}
          placeholder="000000"
          placeholderTextColor={look.quiet}
          style={[styles.code, { backgroundColor: look.field, color: look.text }]}
          textContentType="oneTimeCode"
          value={code}
        />
        {own ? (
          <TextInput
            accessibilityLabel="Laptop address"
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="numbers-and-punctuation"
            onChangeText={setAddress}
            placeholder="192.168.1.7"
            placeholderTextColor={look.quiet}
            style={[styles.address, { backgroundColor: look.field, color: look.text }]}
            value={address}
          />
        ) : (
          <Pressable accessibilityRole="button" onPress={() => setOwn(true)} style={styles.link}>
            <Text style={[styles.small, { color: look.quiet }]}>Laptop at {host}. Change</Text>
          </Pressable>
        )}
        <Text accessibilityLiveRegion="polite" style={[styles.small, { color: asking ? look.quiet : look.wrong }]}>
          {asking ? 'Connecting…' : (said ?? ' ')}
        </Text>
      </View>
      <Pressable accessibilityRole="button" onPress={skip} style={styles.link}>
        <Text style={[styles.small, { color: look.quiet }]}>Use it without the laptop</Text>
      </Pressable>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, padding: 24, justifyContent: 'space-between' },
  form: { flex: 1, justifyContent: 'center', gap: 16 },
  title: { fontSize: 22, fontWeight: '600', letterSpacing: -0.3 },
  code: { height: 64, borderRadius: 14, paddingHorizontal: 20, fontSize: 30, fontWeight: '600', letterSpacing: 8, fontVariant: ['tabular-nums'] },
  address: { height: 48, borderRadius: 12, paddingHorizontal: 16, fontSize: 15 },
  link: { minHeight: 48, justifyContent: 'center', alignSelf: 'flex-start' },
  small: { fontSize: 13, lineHeight: 18 },
});
