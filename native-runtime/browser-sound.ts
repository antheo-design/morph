import type * as Sound from 'react-native-audio-api';

/**
 * The browser's Web Audio, by react-native-audio-api. That package is in no Expo Go, so it is asked for where the app
 * starts: without it there is no AudioContext, as in a browser that has none.
 */
function installed(): typeof Sound.AudioContext | undefined {
  try {
    return (require('react-native-audio-api') as typeof Sound).AudioContext;
  } catch {
    return undefined;
  }
}

export const AudioContext = installed();
export type AudioContext = Sound.AudioContext;
export type BaseAudioContext = Sound.BaseAudioContext;
export type AudioNode = Sound.AudioNode;
export type AudioParam = Sound.AudioParam;
export type AudioBuffer = Sound.AudioBuffer;
export type AudioBufferSourceNode = Sound.AudioBufferSourceNode;
export type AnalyserNode = Sound.AnalyserNode;
export type BiquadFilterNode = Sound.BiquadFilterNode;
export type ConvolverNode = Sound.ConvolverNode;
export type DelayNode = Sound.DelayNode;
export type GainNode = Sound.GainNode;
export type OscillatorNode = Sound.OscillatorNode;
export type StereoPannerNode = Sound.StereoPannerNode;
export type WaveShaperNode = Sound.WaveShaperNode;
export type BiquadFilterType = Sound.BiquadFilterNode['type'];
export type OscillatorType = Sound.OscillatorNode['type'];
