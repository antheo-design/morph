import { useColorScheme } from 'react-native';

export interface Look {
  page: string;
  field: string;
  text: string;
  quiet: string;
  strong: string;
  onStrong: string;
  wrong: string;
}

const LIGHT: Look = { page: '#ffffff', field: '#f2f2f3', text: '#18181b', quiet: '#6b6b74', strong: '#18181b', onStrong: '#ffffff', wrong: '#b42318' };
const DARK: Look = { page: '#111113', field: '#222225', text: '#f4f4f5', quiet: '#a0a0ab', strong: '#f4f4f5', onStrong: '#18181b', wrong: '#ff8a7a' };

export const useLook = (): Look => (useColorScheme() === 'dark' ? DARK : LIGHT);
