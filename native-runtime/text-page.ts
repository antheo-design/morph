import type { TextStyle } from 'react-native';

/** What text looks like on a page where nothing says otherwise. A project whose style sheet says something of `body` gets its own. */
export interface Page {
  style: TextStyle;
  /** what is different in dark mode */
  dark?: TextStyle;
  /** the height of a line as a share of the size of its text */
  leading?: number;
}

export const page: Page = { style: { color: '#000000', fontSize: 16, lineHeight: 24 }, leading: 1.5 };
