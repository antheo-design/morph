import assert from 'node:assert/strict';
import { test } from 'node:test';
import type * as React from 'react';
import { render, type Screen } from '../../src/native-check/render/index.js';
import type { StandIn } from '../../src/native-check/render/phone.js';
import { NATIVE_PASSES } from '../../src/targets/native/passes.js';
import { needsKit } from '../native.js';
import { throughPasses } from './passes.js';

/**
 * The routers of the web on expo-router: links that know whether they lead to where the app is, relative addresses, the
 * hooks that read an address and go to one. The app here has the routes `/`, `/team/[id]` and everything else as written.
 */

interface App {
  screen: Screen;
  went: string[];
  said: string[];
  code: string;
  weightOf: (text: string) => unknown;
}

/** An expo-router with a stack: where it goes is where the hooks say it is. */
function routerAt(first: string, went: string[]): StandIn {
  return (phone) => {
    const { createElement, useEffect, useSyncExternalStore, cloneElement, Children } = phone.React as unknown as typeof React;
    const stack = [first];
    const listeners = new Set<() => void>();
    const move = (how: string, change: () => void) => {
      went.push(how);
      change();
      for (const tell of [...listeners]) tell();
    };
    const addressOf = (href: unknown): string => (typeof href === 'string' ? href : ((href as { pathname?: string }).pathname ?? '/'));
    const router = {
      push: (href: unknown) => move(`push ${addressOf(href)}`, () => stack.push(addressOf(href))),
      navigate: (href: unknown) => move(`push ${addressOf(href)}`, () => stack.push(addressOf(href))),
      replace: (href: unknown) => move(`replace ${addressOf(href)}`, () => stack.splice(-1, 1, addressOf(href))),
      back: () => move('back', () => void (stack.length > 1 && stack.pop())),
      canGoBack: () => stack.length > 1,
      setParams: () => {},
    };
    const useAddress = (): URL => {
      const at = useSyncExternalStore((tell) => (listeners.add(tell), () => listeners.delete(tell)), () => stack.at(-1) ?? '/');
      return new URL(at, 'https://app.test');
    };
    const useValues = (): Record<string, string> => {
      const { pathname, searchParams } = useAddress();
      const [, id] = /^\/team\/([^/]+)/.exec(pathname) ?? [];
      return { ...Object.fromEntries(searchParams), ...(id && { id: decodeURIComponent(id) }) };
    };
    type LinkProps = { href: unknown; replace?: boolean; children: React.ReactElement; onPress?: (e: { defaultPrevented?: boolean }) => void };
    const Link = ({ href, replace, children, onPress }: LinkProps) =>
      cloneElement(Children.only(children), {
        onPress: (event: { defaultPrevented?: boolean }) => {
          onPress?.(event);
          if (!event.defaultPrevented) router[replace ? 'replace' : 'push'](href);
        },
      } as object);
    const Redirect = ({ href }: { href: string }) => (useEffect(() => router.replace(href), []), null);
    return {
      router, Link, Redirect,
      Slot: () => createElement((phone.package('react-native') as unknown as { Text: React.ComponentType }).Text, null, 'the screen'),
      useRouter: () => router,
      usePathname: () => useAddress().pathname,
      useSegments: () => useAddress().pathname.split('/').filter(Boolean).map((step, i, all) => (i === 1 && all[0] === 'team' ? '[id]' : step)),
      useGlobalSearchParams: useValues,
      useLocalSearchParams: useValues,
    };
  };
}

async function app(source: string, at = '/', props: Record<string, unknown> = {}): Promise<App> {
  const out = await throughPasses({ 'src.tsx': source }, NATIVE_PASSES);
  const went: string[] = [];
  const screen = await render(out.files, { entry: 'src.tsx', component: 'App', props, modules: { 'expo-router': routerAt(at, went) } });
  return {
    screen,
    went,
    said: out.diagnostics.filter((d) => d.severity !== 'info').map((d) => `${d.code}: ${d.message}`),
    code: out.text('src.tsx'),
    weightOf: (text) => (screen.findAll({ text }).at(-1)?.style as { fontWeight?: unknown } | undefined)?.fontWeight,
  };
}

test('a <NavLink> looks as its class says for where the app is, and keeps its place in the row', needsKit, async () => {
  const { screen, said, went, weightOf, code } = await app(`import { NavLink } from 'react-router-dom';
export function App() {
  return <nav className="flex gap-2">
    <NavLink to="/" className={({ isActive }) => (isActive ? 'font-bold' : 'font-light')}>Home</NavLink>
    <NavLink to="/team" className={({ isActive }) => (isActive ? 'font-bold' : 'font-light')}>Team</NavLink>
    <NavLink to="/team" end className={({ isActive }) => (isActive ? 'font-bold' : 'font-light')}>All</NavLink>
    <NavLink to="/help">{({ isActive }) => (isActive ? 'Help, here' : 'Help')}</NavLink>
  </nav>;
}
`);
  assert.deepEqual(said, []);
  assert.deepEqual(['Home', 'Team', 'All'].map(weightOf), ['700', '300', '300']);
  await screen.press('Team');
  assert.deepEqual(went, ['push /team']);
  assert.deepEqual(['Home', 'Team', 'All'].map(weightOf), ['300', '700', '700']);
  assert.match(code, /flexShrink: 1/);
  await screen.press('Help');
  assert.match(screen.text(), /Help, here/);
});

test('a link under where the app is counts as active, and a sheet can ask for .active', needsKit, async () => {
  const { weightOf, said } = await app(`import { NavLink } from 'react-router';
export function App() {
  return <><style>{\`.tab { font-weight: 300 } .tab.active { font-weight: 700 }\`}</style><NavLink to="/team" className="tab">Team</NavLink><NavLink to="/team" end className="tab">All</NavLink></>;
}
`, '/team/7');
  assert.deepEqual(said, []);
  assert.deepEqual(['Team', 'All'].map(weightOf), ['700', '300']);
});

test('the hooks of react-router read the address and go to one', needsKit, async () => {
  const { screen, went, said } = await app(`import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
export function App() {
  const { id } = useParams<{ id: string }>();
  const { pathname, search, state } = useLocation();
  const [query, setQuery] = useSearchParams({ sort: 'name' });
  const navigate = useNavigate();
  return <div>
    <p>{id} at {pathname}{search} by {query.get('sort')} from {state?.from ?? 'nowhere'}</p>
    <button onClick={() => setQuery({ sort: 'date' })}>By date</button>
    <button onClick={() => setQuery((old) => { old.set('page', '2'); return old; }, { replace: true })}>Next page</button>
    <button onClick={() => navigate('../8', { state: { from: pathname } })}>Next member</button>
    <button onClick={() => navigate(-1)}>Back</button>
    <Link to="edit">Edit</Link>
    <Link to={{ pathname: '/team/9', search: '?tab=files' }}>Nine</Link>
  </div>;
}
`, '/team/7');
  assert.deepEqual(said, []);
  assert.match(screen.text(), /7 at \/team\/7 by name from nowhere/);
  await screen.press('By date');
  assert.match(screen.text(), /7 at \/team\/7\?sort=date by date/);
  await screen.press('Next page');
  assert.match(screen.text(), /\?sort=date&page=2 by date/);
  await screen.press('Back');
  assert.match(screen.text(), /7 at \/team\/7 by name/);
  await screen.press('Next member');
  assert.match(screen.text(), /8 at \/team\/8 by name from \/team\/7/);
  await screen.press('Edit');
  await screen.press('Nine');
  assert.match(screen.text(), /9 at \/team\/9\?tab=files/);
  assert.deepEqual(went, ['push /team/7?sort=date', 'replace /team/7?sort=date&page=2', 'back', 'push /team/8', 'push /team/8/edit', 'push /team/9?tab=files']);
});

test('<Navigate> goes on by itself, and <Outlet> is where a layout shows its screen', needsKit, async () => {
  const source = `import { Navigate, Outlet } from 'react-router';
export function App({ user }: { user: string | null }) {
  if (!user) return <Navigate to="/login" replace />;
  return <main><h1>{user}</h1><Outlet /></main>;
}
`;
  const inside = await app(source, '/', { user: 'Ada' });
  assert.deepEqual([inside.said, inside.went], [[], []]);
  assert.match(inside.screen.text(), /Ada[\s\S]*the screen/);
  const outside = await app(source, '/', { user: null });
  assert.deepEqual(outside.went, ['replace /login']);
});

test('a link of TanStack Router fills its address, and what it says of an active one is read as any class', needsKit, async () => {
  const { screen, went, said, weightOf } = await app(`import { Link, useNavigate, useParams, useSearch } from '@tanstack/react-router';
export function App() {
  const { id } = useParams({ strict: false }) as { id?: string };
  const search = useSearch({ strict: false }) as { page?: number; q?: string };
  const navigate = useNavigate();
  return <nav className="flex gap-2">
    <p>{id ?? 'none'}, page {typeof search.page} {search.page}</p>
    <Link to="/team/$id" params={{ id: '3' }} className="text-sm" activeProps={{ className: 'font-bold' }} inactiveProps={{ className: 'font-light' }}>Three</Link>
    <Link to="/team/$id" params={{ id: '4' }} className="font-light [&.active]:font-bold">Four</Link>
    <button onClick={() => navigate({ to: '/team/$id', params: { id: '4' }, search: { page: 2 } })}>Go</button>
    <button onClick={() => navigate({ search: (old: { page?: number }) => ({ ...old, page: (old.page ?? 0) + 1 }), replace: true })}>More</button>
  </nav>;
}
`);
  assert.deepEqual(said, []);
  assert.deepEqual(['Three', 'Four'].map(weightOf), ['300', '300']);
  await screen.press('Three');
  assert.match(screen.text(), /3, page undefined/);
  assert.deepEqual(['Three', 'Four'].map(weightOf), ['700', '300']);
  await screen.press('Go');
  assert.match(screen.text(), /4, page number 2/);
  assert.deepEqual(['Three', 'Four'].map(weightOf), ['300', '700']);
  await screen.press('More');
  assert.match(screen.text(), /4, page number 3/);
  assert.deepEqual(went, ['push /team/3', 'push /team/4?page=2', 'replace /team/4?page=3']);
});

test('a <Form> of next/form goes to its address with what the fields hold', needsKit, async () => {
  const { screen, went, said } = await app(`import Form from 'next/form';
export function App() {
  return <Form action="/search" className="flex gap-2"><input name="q" aria-label="Words" /><button type="submit">Find</button></Form>;
}
`);
  assert.deepEqual(said, []);
  await screen.type('Words', 'two cups');
  await screen.press('Find');
  assert.deepEqual(went, ['push /search?q=two%20cups']);
});

test('what stands in a <Suspense> or a context is laid out by what is around it', needsKit, async () => {
  const { screen } = await app(`import { createContext, Suspense } from 'react';
const Size = createContext(1);
export function App() {
  return <div className="flex"><Suspense fallback={null}><p>one more</p></Suspense><Size.Provider value={2}><p>two more</p></Size.Provider><p>three more</p></div>;
}
`);
  // on the web each gives way when the row is too narrow; a text on a phone runs out of it unless it says so
  assert.deepEqual(['one more', 'two more', 'three more'].map((text) => (screen.get({ text }).style as { flexShrink?: number }).flexShrink), [1, 1, 1]);
});

const OWN_APP = `import { BrowserRouter, Link, NavLink, Outlet, Route, Routes, useLocation, useNavigate, useNavigation, useParams } from 'react-router-dom';
function Layout() {
  const { pathname } = useLocation();
  const { state } = useNavigation();
  return <div>
    <NavLink to="/" end className={({ isActive }) => (isActive ? 'font-bold' : 'font-light')}>Start</NavLink>
    <Link to="/users/3?tab=files">Three</Link>
    <Link to="/lost/here">Lost</Link>
    <Link to="/users/new">Make</Link>
    <p>at {pathname}, {state}</p>
    <Outlet />
  </div>;
}
function User() {
  const { id } = useParams();
  const go = useNavigate();
  return <div><p>member {id}</p><Link to="edit">Edit</Link><button onClick={() => go(-1)}>Return</button><Outlet /></div>;
}
export function App() {
  return <BrowserRouter><Routes>
    <Route path="/" element={<Layout />}>
      <Route index element={<p>welcome</p>} />
      <Route path="users">
        <Route path=":id" element={<User />}><Route path="edit" element={<p>editing</p>} /></Route>
        <Route path="new" element={<p>a new one</p>} />
      </Route>
      <Route path="*" element={<p>nothing here</p>} />
    </Route>
  </Routes></BrowserRouter>;
}
`;

test('an app that brings its routes along in <BrowserRouter> shows them, and goes back through its own history', needsKit, async () => {
  const { screen, said, went, weightOf } = await app(OWN_APP, '/somewhere/else');
  assert.deepEqual(said, []);
  assert.match(screen.text(), /at \/, idle/);
  assert.match(screen.text(), /welcome/);
  assert.equal(weightOf('Start'), '700');
  await screen.press('Three');
  assert.match(screen.text(), /at \/users\/3, idle/);
  assert.match(screen.text(), /member 3/);
  assert.doesNotMatch(screen.text(), /welcome|editing/);
  assert.equal(weightOf('Start'), '300');
  await screen.press('Edit');
  assert.match(screen.text(), /member 3[^]*editing/);
  await screen.press('Return');
  assert.doesNotMatch(screen.text(), /editing/);
  await screen.press('Make');
  assert.match(screen.text(), /a new one/, 'a path that is written goes before one that is open');
  await screen.press('Lost');
  assert.match(screen.text(), /nothing here/);
  await screen.back();
  assert.match(screen.text(), /a new one/, 'the back button of the phone goes back in it');
  assert.deepEqual(went, [], 'the screens of expo-router stay as they are');
});

test('useRoutes shows routes that are written as objects', needsKit, async () => {
  const { screen, said } = await app(`import { MemoryRouter, Navigate, useRoutes } from 'react-router-dom';
const Page = () => useRoutes([{ path: '/', element: <Navigate to="/home" replace /> }, { path: '/home', Component: () => <p>at home</p> }]);
export function App() {
  return <MemoryRouter initialEntries={['/']}><Page /></MemoryRouter>;
}
`);
  assert.deepEqual(said, []);
  assert.match(screen.text(), /at home/);
});

test('getRouteApi of TanStack gives the hooks of a route by its name', needsKit, async () => {
  const { screen, went, said } = await app(`import { getRouteApi } from '@tanstack/react-router';
const route = getRouteApi('/team/$id');
export function App() {
  const { id } = route.useParams();
  const { page } = route.useSearch();
  const navigate = route.useNavigate();
  return <div><p>{id} on {String(page ?? 1)}</p><button onClick={() => navigate({ search: (old) => ({ ...old, page: 2 }) })}>Next</button></div>;
}
`, '/team/7');
  assert.deepEqual(said, []);
  assert.match(screen.text(), /7 on 1/);
  await screen.press('Next');
  assert.match(screen.text(), /7 on 2/);
  assert.deepEqual(went, ['push /team/7?page=2']);
});

test('window.location.pathname is the path of the screen, and history.back() goes back', needsKit, async () => {
  const { screen, went, said, code } = await app(`import { useState } from 'react';
export function App() {
  const { pathname } = window.location;
  const [told, tell] = useState('');
  return <div>
    <p>here is {pathname}, {window.location.pathname.startsWith('/team') ? 'a team' : 'no team'} {told}</p>
    <button onClick={() => tell('from ' + location.pathname)}>Tell</button>
    <button onClick={() => location.replace('/help')}>Help</button>
    <button onClick={() => (history.length > 1 ? window.history.back() : location.replace('/'))}>Return</button>
  </div>;
}
`, '/team/7');
  assert.deepEqual(said, []);
  assert.match(screen.text(), /here is \/team\/7, a team/);
  await screen.press('Tell');
  assert.match(screen.text(), /from \/team\/7/);
  await screen.press('Help');
  assert.match(screen.text(), /here is \/help, no team/);
  await screen.press('Return');
  assert.deepEqual(went, ['replace /help', 'replace /']);
  assert.equal(code.match(/usePathname\(\)/g)?.length, 1);
});

test('an address that code sets is a screen of the app when it is a path, and says what a new page would have done', needsKit, async () => {
  const out = await throughPasses({ 'src.tsx': `export const App = ({ to }: { to: string }) => <div>
  <button onClick={() => { window.location.href = '/login'; }}>Login</button>
  <button onClick={() => window.location.assign(to)}>Go</button>
  <button onClick={() => { window.location.href = 'mailto:help@example.com'; }}>Mail</button>
</div>;
` }, NATIVE_PASSES);
  const code = out.text('src.tsx');
  assert.match(code, /openLink\('\/login'\)/);
  assert.match(code, /openLink\(to\)/);
  assert.match(code, /openURL\('mailto:help@example.com'\)/);
  assert.deepEqual(out.diagnostics.filter((d) => d.severity !== 'info'), []);
  assert.match(out.diagnostics.map((d) => d.message).join(' '), /"\/login" is a screen of this app/);
});

test('next/router gives the route, its parts and its query, and fills an address in', needsKit, async () => {
  const { screen, went, said } = await app(`import Router, { useRouter } from 'next/router';
export function App() {
  const router = useRouter();
  const { id, tab } = router.query;
  return <div>
    <p>{router.pathname} is {router.asPath}, {id} {tab ?? 'no tab'} {router.isReady ? 'ready' : 'waiting'}</p>
    <button onClick={() => router.push({ pathname: '/team/[id]', query: { id: 8, tab: 'files' } })}>Files</button>
    <button onClick={() => void Router.replace('/help')}>Help</button>
    <button onClick={() => router.back()}>Return</button>
  </div>;
}
`, '/team/7');
  assert.deepEqual(said, []);
  assert.match(screen.text(), /\/team\/\[id\] is \/team\/7, 7 no tab ready/);
  await screen.press('Files');
  assert.match(screen.text(), /\/team\/\[id\] is \/team\/8\?tab=files, 8 files ready/);
  await screen.press('Help');
  await screen.press('Return');
  assert.deepEqual(went, ['push /team/8?tab=files', 'replace /help', 'back']);
});
