import assert from 'node:assert/strict';
import { test } from 'node:test';
import { needsKit, shown } from './shown.js';

const SWITCH = `import { useEffect, useState } from 'react';
export function App() {
  const [theme, setTheme] = useState('system');
  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const show = () => document.documentElement.classList.toggle('dark', theme === 'dark' || (theme === 'system' && media.matches));
    show();
    media.addEventListener('change', show);
    return () => media.removeEventListener('change', show);
  }, [theme]);
  return <main className="bg-white dark:bg-black"><p>Page</p>{['light', 'dark', 'system'].map((t) => <button key={t} onClick={() => setTheme(t)}>{t}</button>)}</main>;
}`;

const NEXT_THEMES = `import { ThemeProvider, useTheme } from 'next-themes';
function Page() {
  const { theme, systemTheme, resolvedTheme, setTheme } = useTheme();
  return <main className="bg-white dark:bg-black"><p>{[theme, systemTheme, resolvedTheme].join(' ')}</p>{['light', 'dark'].map((t) => <button key={t} onClick={() => setTheme(t)}>{t}</button>)}<button onClick={() => setTheme('system')}>back</button></main>;
}
export function App() { return <ThemeProvider attribute="class" defaultTheme="system" enableSystem><Page /></ThemeProvider>; }`;

test('a switch of light, dark and system goes back to what the phone is set to', needsKit, async () => {
  const c = await shown(SWITCH);
  const colour = (): unknown => c.around('Page').backgroundColor;
  assert.deepEqual(c.said, []);
  assert.equal(colour(), '#ffffff');
  await c.screen.press('dark');
  assert.equal(colour(), '#000000');
  await c.screen.press('system');
  assert.equal(colour(), '#ffffff');
  // nothing is laid over the setting now, so the app hears that it changes
  await c.screen.change({ colorScheme: 'dark' });
  assert.equal(colour(), '#000000');
  await c.screen.press('light');
  assert.equal(colour(), '#ffffff');
  await c.screen.press('system');
  assert.equal(colour(), '#000000');
});

test('a look the code asked for stays when the setting of the phone changes', needsKit, async () => {
  const c = await shown(SWITCH);
  await c.screen.press('light');
  await c.screen.change({ colorScheme: 'dark' });
  assert.equal(c.around('Page').backgroundColor, '#ffffff');
  await c.screen.press('system');
  assert.equal(c.around('Page').backgroundColor, '#000000');
  // set while the app looked different, so nobody told it
  await c.screen.press('light');
  await c.screen.change({ colorScheme: 'light' });
  await c.screen.press('system');
  assert.equal(c.around('Page').backgroundColor, '#ffffff');
});

test('what iOS shows the app to take its pictures is not taken for the setting of the phone', needsKit, async () => {
  const c = await shown(NEXT_THEMES);
  await c.screen.press('light');
  await c.screen.change({ appState: 'background' });
  await c.screen.change({ colorScheme: 'dark' });
  await c.screen.change({ colorScheme: 'light' });
  await c.screen.change({ appState: 'active' });
  assert.equal(c.around('light light light').backgroundColor, '#ffffff');
  // a setting that did change while another app was in front is seen as soon as this one is back
  await c.screen.change({ appState: 'inactive' });
  await c.screen.change({ colorScheme: 'dark' });
  await c.screen.change({ appState: 'active' });
  assert.equal(c.around('light dark light').backgroundColor, '#ffffff');
  await c.screen.press('back');
  assert.equal(c.around('system dark dark').backgroundColor, '#000000');
});

test('next-themes knows the setting of the phone while it shows another theme', needsKit, async () => {
  const c = await shown(NEXT_THEMES);
  assert.equal(c.around('system light light').backgroundColor, '#ffffff');
  await c.screen.press('dark');
  assert.equal(c.around('dark light dark').backgroundColor, '#000000');
  await c.screen.press('back');
  assert.equal(c.around('system light light').backgroundColor, '#ffffff');
});
