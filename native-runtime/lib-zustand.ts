import AsyncStorage from '@react-native-async-storage/async-storage';
import { createJSONStorage, persist as keep } from 'zustand/middleware';

/** `zustand/middleware`, whose `persist` keeps a store in the phone's storage where a browser has localStorage. */
export * from 'zustand/middleware';

type Create = (config: unknown, options: object) => unknown;

export const persist = ((config: unknown, options: object) => (keep as unknown as Create)(config, { storage: createJSONStorage(() => AsyncStorage), ...options })) as unknown as typeof keep;
