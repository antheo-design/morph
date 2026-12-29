import type { NativeMachine } from '../plan.js';
import { PACKAGE_RANGES } from './packages.js';

/** What output is written for when nothing else is asked: Expo Go on SDK 58. */
export const DEFAULT_MACHINE: NativeMachine = { sdk: 58, reactNative: '0.88', build: 'expo-go', level: 'stable', androidApi: 24, os: ['ios', 'android'] };

/** The range a project installs a package at; '*' for one Expo does not pin (the project's own dependency). */
export function packageRange(name: string): string {
  return PACKAGE_RANGES[name] ?? '*';
}
