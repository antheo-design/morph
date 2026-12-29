import { useState, type ReactNode } from 'react';
import { StyleSheet, View, type DimensionValue } from 'react-native';
import { WebView } from 'react-native-webview';
import { viewProps } from './element-props';
import type { ElementAttributes } from './element-types';

export interface FrameAttributes extends Omit<ElementAttributes, 'children'> {
  src?: string;
  srcDoc?: string;
  name?: string;
  width?: number | string;
  height?: number | string;
  allow?: string;
  allowFullScreen?: boolean;
  loading?: 'eager' | 'lazy';
  sandbox?: string;
  referrerPolicy?: string;
  onLoad?: () => unknown;
}

/** `560` and `'560'` are points, `'100%'` is a share of what is around it. */
function length(value: number | string | undefined, otherwise: number): DimensionValue {
  if (value === undefined) return otherwise;
  return typeof value === 'string' && value.endsWith('%') ? (value as `${number}%`) : Number.parseFloat(String(value));
}

/** An `<iframe>`: a page of the web inside the app, 300 by 150 unless it is told its size, as in the browser. */
export function Frame({ src, srcDoc, width, height, allowFullScreen, title, onLoad, ...props }: FrameAttributes): ReactNode {
  const { style, ...shared } = viewProps(props);
  if (src === undefined && srcDoc === undefined) return null;
  const loaded = (): void => void onLoad?.();
  return (
    <View aria-label={title} {...shared} style={[{ width: length(width, 300), height: length(height, 150) }, style]}>
      <WebView source={srcDoc === undefined ? { uri: src as string } : { html: srcDoc }} allowsFullscreenVideo={allowFullScreen} allowsInlineMediaPlayback onLoad={loaded} style={StyleSheet.absoluteFill} />
    </View>
  );
}

/** Tells the app how tall the page is, now and whenever that changes. */
const MEASURE = `
  const tell = () => window.ReactNativeWebView.postMessage(String(document.body.scrollHeight));
  new ResizeObserver(tell).observe(document.body);
  tell();
  true;
`;

export interface HtmlProps extends Omit<ElementAttributes, 'children'> {
  html: string;
  /** rules for the page, such as the colour and the font the app's text has around it */
  css?: string;
}

/** Markup that is only known as a string (`dangerouslySetInnerHTML`), shown in a web view as tall as what is in it. */
export function Html({ html, css = '', ...props }: HtmlProps): ReactNode {
  const [height, setHeight] = useState(1);
  const page = `<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><style>html{font-family:-apple-system,Roboto,sans-serif}body{margin:0;overflow:hidden}${css}</style><body>${html}</body>`;
  const { style, ...shared } = viewProps(props);
  return (
    <View {...shared} style={[{ height }, style]}>
      <WebView source={{ html: page }} injectedJavaScript={MEASURE} onMessage={({ nativeEvent }) => setHeight(Number(nativeEvent.data) || 1)} scrollEnabled={false} style={styles.page} />
    </View>
  );
}

const styles = StyleSheet.create({ page: { flex: 1, backgroundColor: 'transparent' } });
