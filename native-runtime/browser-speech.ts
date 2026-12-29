import * as Speech from 'expo-speech';

/** `new SpeechSynthesisUtterance(text)`. */
export class SpeechSynthesisUtterance {
  rate = 1;
  pitch = 1;
  volume = 1;
  lang = '';
  voice: { voiceURI: string } | null = null;
  onstart: (() => void) | null = null;
  onend: (() => void) | null = null;
  onerror: ((event: { error: string }) => void) | null = null;

  constructor(public text = '') {}
}

let waiting = 0;

/** `window.speechSynthesis`. */
export const speechSynthesis = {
  get speaking(): boolean {
    return waiting > 0;
  },
  speak(utterance: SpeechSynthesisUtterance): void {
    waiting++;
    const done = (): void => {
      waiting = Math.max(0, waiting - 1);
      utterance.onend?.();
    };
    Speech.speak(utterance.text, {
      rate: utterance.rate,
      pitch: utterance.pitch,
      volume: utterance.volume,
      language: utterance.lang || undefined,
      voice: utterance.voice?.voiceURI,
      onStart: () => utterance.onstart?.(),
      onDone: done,
      onStopped: done,
      onError: (error) => {
        waiting = Math.max(0, waiting - 1);
        utterance.onerror?.({ error: error.message });
      },
    });
  },
  /** the voices are not listed here: each language has the phone's own */
  getVoices(): { voiceURI: string; name: string; lang: string }[] {
    return [];
  },
  cancel(): void {
    waiting = 0;
    void Speech.stop();
  },
  // Android cannot pause speech; iOS can
  pause(): void {
    void Speech.pause().catch(() => {});
  },
  resume(): void {
    void Speech.resume().catch(() => {});
  },
};
