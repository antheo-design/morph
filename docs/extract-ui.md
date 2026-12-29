# Extract-UI mode

Extract-UI mode is for a component that reads its app: Next.js's router, a store, a server action, or data it awaits while it renders. morph refuses those by default (`next-app-api`, `unknown-hook`, `unsupported-dependency`, `server-action`, `async-component`), except zustand, Redux and jotai stores, which convert since 0.4 in the usual ways of writing them. Use the mode for a store when you want the component to get its values as props instead. The mode is off unless you ask for it (`--extract-ui` on `convert` and `batch`, `extractUi: true` in the options). With it off, nothing changes. The diagnostics and files of the refused fixtures and of 20 benchmark components are byte for byte what they were before the mode existed.

With it on, morph slices the component from its app before converting it. Each value the component read becomes a value prop. Each call into the app becomes a callback prop. The rest converts like any other component. The result is a different component from your source: it no longer reads the router, the store or the server itself, and it takes more props. So it is never `clean`. Every target carries a `ui-extracted` warning that lists each new prop with its type and source line, and a `<Component>.contract.ts` file whose `ExtractedContract` interface states the exact boundary.

What is sliced is decided by what it is, not by its name:

| Source | Becomes |
|---|---|
| `const pathname = usePathname()`, `const searchParams = useSearchParams()`, `const params = useParams()` from `next/navigation` | a value prop of the same name (`pathname: string`; `searchParams: URLSearchParams`, the standard class Next's `ReadonlyURLSearchParams` extends) |
| `const router = useRouter()`, then `router.push(href)`, `replace`, `back`, `forward`, `refresh`, `prefetch` | one callback prop per method used: `onRouterPush: (href: string) => void`, typed from Next's declarations with as many arguments as your calls pass |
| `const user = useAuthStore((s) => s.user)` or `const { user, logout } = useAuthStore()`, where the hook is declared in your project as zustand's `create(...)` | a value prop (`user`), or a callback prop for a function (`logout` becomes `onLogout`) |
| `import { archiveOrder } from './actions'` from a `'use server'` file, called from a handler | a callback prop `onArchiveOrder` with the action's own type |
| `const orders = await getOrders()` at the top of an `async` component | a value prop `orders` with the awaited type; the component is no longer `async` |

Types come from TypeScript's checker on your source, with your tsconfig and installed types, and are written out in full, so the output never imports the router's, the store's or the server's modules. If zustand's own types are not installed, a store value is typed from the state type the store declares (`create<AuthState>()`), and the warning says so. If a type cannot be written out exactly (`any`, a type that refers to itself, an overloaded function), the file is not sliced.

Your part. The sliced component no longer reads anything from the app. The app's code must now:

1. pass every prop in `ExtractedContract`, kept up to date: the current pathname and search params, the store's current values;
2. wire every callback to the real thing: `onRouterPush` to your framework's router, `onLogout` to the store, `onArchiveOrder` to the server endpoint;
3. load awaited data before it renders the component (a loader, a resolver, a `load` function).

What it does not slice: a router passed on or stored (only method calls), a store hook read whole (`const auth = useAuthStore()`), a selector other than a property path when the store's types do not resolve, a store hook mixed with other imports from its module, `next/navigation` exports other than the four hooks, a server action called while rendering, an `await` other than `const x = await …` at the top of the body, props read as one object (`props.title`) or gathered with a rest element, a props type that is not a type literal or an interface of the same file, and more than one app-reading component in a file. Redux (`useSelector`, `useDispatch`) and React Query hooks are not sliced yet. In each of these cases the file converts exactly as it does without the mode, and one `ui-extract-skipped` note names the file, line and reason.

Measured (4 December 2026): a Next.js filter bar with `useRouter`, `usePathname`, `useSearchParams` and a zustand `useAuthStore` converts to Vue, Svelte and Angular with no error and no strict type error. In the browser, React rendered the original component, unchanged, inside Next's own router, pathname and search-params contexts and a zustand store holding the same values. Each target rendered the sliced component in a small wrapper that passed those values as props. Over 6 steps (a filter click, sign out, sign in, and the URL each push was given found on the page) all three targets matched React at 100%, with the same DOM state and nothing left running after unmount. A wrapper that wired `onRouterPush` to the wrong URL was caught. In the browser test, zustand is a minimal stand-in written by the test (create, a selector hook, setState), because the package is not installed in this repository.

---

[Back to the README](../README.md)
