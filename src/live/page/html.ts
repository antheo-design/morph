/** The pages of Live as text. Nothing is loaded from anywhere but this machine. */

const escape = (text: string): string => text.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

/** `base`: the address of this run with its key, ending in a slash. `only`: one framework, in a window of its own. */
export function shellPage(base: string, only: string | null): string {
  return `<!doctype html>
<html lang="en" data-only="${escape(only ?? '')}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Morph Live</title>
<base href="${escape(base)}">
<link rel="icon" href="data:,">
<link rel="stylesheet" href="live.css">
</head>
<body>
<header class="bar">
  <svg class="logo" viewBox="0 0 20 20" width="20" height="20" aria-hidden="true"><rect width="20" height="20" rx="4"/><path d="M5 14V6l5 5 5-5v8"/></svg>
  <h1 class="name" id="component">Morph Live</h1>
  <span class="file" id="file"></span>
  <button type="button" class="btn" id="phone" hidden></button>
  <label class="together"><input type="checkbox" role="switch" id="together" checked><span>Same state everywhere</span></label>
</header>
<p class="edit" id="edit" role="status"></p>
<p class="edit problem" id="gone" role="status" hidden>Live has stopped. This page goes on by itself when it runs again.</p>
<p class="there" role="status">It is on your phone now. <button type="button" class="btn" id="back">Bring it back</button></p>
<main class="cards" id="cards"></main>
<dialog class="pair" id="pair" aria-labelledby="pair-title">
  <h2 class="title" id="pair-title">Type this on your phone</h2>
  <p class="code" id="code" role="img"></p>
  <p class="hint">In the app Morph wrote, on the same Wi-Fi as this computer. It works once, for five minutes. If the app asks for an address, it is <span id="address"></span>.</p>
  <form method="dialog"><button class="btn">Close</button></form>
</dialog>
<script src="live.js"></script>
</body>
</html>
`;
}

/** One version of the component, alone on a page. */
export function framePage({ base, framework, version, vendor }: { base: string; framework: string; version: number; vendor: string }): string {
  const at = (path: string): string => escape(`${base}${path}`);
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escape(framework)}</title>
<link rel="stylesheet" href="${at(`css/${framework}/${version}`)}">
<style>html, body { margin: 0; min-height: 100%; } #root { box-sizing: border-box; min-height: 100vh; padding: 24px; display: grid; place-content: center; }</style>
</head>
<body>
<div id="root"></div>
<script src="${at(`vendor/${framework}/${vendor}`)}"></script>
<script src="${at(`js/${framework}/${version}`)}"></script>
</body>
</html>
`;
}

/** Quiet surfaces, two weights, one accent for what is on. The frames are what is looked at. */
export const SHELL_CSS = `
:root {
  color-scheme: light dark;
  --bg: oklch(0.976 0.002 80); --surface: oklch(1 0 0); --raised: oklch(1 0 0); --hover: oklch(0.948 0.003 80);
  --text: oklch(0.215 0.006 80); --text-2: oklch(0.475 0.008 80); --text-3: oklch(0.6 0.008 80);
  --accent: oklch(0.55 0.12 160); --danger: oklch(0.53 0.17 27); --on-primary: oklch(1 0 0);
  --sh-control: 0 0 0 1px oklch(0.215 0.006 80 / 0.09), 0 1px 1px oklch(0.215 0.006 80 / 0.06);
  --sh-card: 0 0 0 1px oklch(0.215 0.006 80 / 0.055), 0 1px 2px oklch(0.215 0.006 80 / 0.05), 0 2px 8px -2px oklch(0.215 0.006 80 / 0.06);
  --t-meta: 0.75rem; --l-meta: 1rem; --t-body: 0.8125rem; --l-body: 1.25rem; --t-title: 0.9375rem; --l-title: 1.375rem;
  --w-text: 450; --w-strong: 550; --r-tag: 4px; --r-control: 6px; --r-card: 10px; --h-small: 1.75rem; --h-bar: 3rem;
}
@media (prefers-color-scheme: dark) {
  :root {
    --bg: oklch(0.145 0.003 80); --surface: oklch(0.19 0.004 80); --raised: oklch(0.275 0.005 80); --hover: oklch(0.235 0.004 80);
    --text: oklch(0.93 0.003 80); --text-2: oklch(0.73 0.006 80); --text-3: oklch(0.58 0.006 80);
    --accent: oklch(0.72 0.12 160); --danger: oklch(0.72 0.14 27); --on-primary: oklch(0.17 0.004 80);
    --sh-control: 0 0 0 1px oklch(1 0 0 / 0.08), 0 1px 1px oklch(0 0 0 / 0.4); --sh-card: 0 0 0 1px oklch(1 0 0 / 0.06);
  }
}
@media (pointer: coarse) { :root { --t-body: 0.9375rem; --l-body: 1.375rem; --t-meta: 0.8125rem; --l-meta: 1.125rem; --t-title: 1.0625rem; --l-title: 1.5rem; --h-small: 2.75rem; } }
*, *::before, *::after { box-sizing: border-box; }
[hidden] { display: none !important; }
html, body { height: 100%; margin: 0; }
body { display: flex; flex-direction: column; background: var(--bg); color: var(--text); font: var(--w-text) var(--t-body) / var(--l-body) ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif; -webkit-font-smoothing: antialiased; }
h1, h2, p { margin: 0; font-size: inherit; line-height: inherit; font-weight: inherit; }
.bar { display: flex; align-items: center; gap: 8px; min-height: var(--h-bar); padding: 0 16px; }
.logo rect { fill: var(--text); } .logo path { fill: none; stroke: var(--on-primary); stroke-width: 1.75; stroke-linecap: round; stroke-linejoin: round; }
.name { font-size: var(--t-title); line-height: var(--l-title); font-weight: var(--w-strong); letter-spacing: -0.01em; }
.file { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--text-2); }
.together { display: flex; align-items: center; gap: 8px; min-height: var(--h-small); cursor: pointer; white-space: nowrap; }
.bar .file { margin-right: auto; }
.together input { appearance: none; position: relative; width: 32px; height: 20px; margin: 0; border-radius: 999px; background: var(--text-3); cursor: pointer; transition: background-color 150ms; }
.together input::after { content: ""; position: absolute; top: 2px; left: 2px; width: 16px; height: 16px; border-radius: 999px; background: oklch(1 0 0); transition: transform 150ms cubic-bezier(0.23, 1, 0.32, 1); }
.together input:checked { background: var(--accent); } .together input:checked::after { transform: translateX(12px); }
.edit { min-height: var(--l-body); padding: 0 16px; color: var(--text-2); font-variant-numeric: tabular-nums; }
.problem { color: var(--danger); overflow-wrap: anywhere; }
.cards { flex: 1; min-height: 0; display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 360px), 1fr)); grid-auto-rows: minmax(320px, 1fr); gap: 12px; padding: 12px 16px 16px; }
.card { display: flex; flex-direction: column; min-width: 0; background: var(--surface); border-radius: var(--r-card); box-shadow: var(--sh-card); overflow: hidden; }
.head { display: flex; align-items: center; gap: 8px; padding: 8px 8px 8px 16px; }
.title { font-weight: var(--w-strong); }
.state { margin-right: auto; color: var(--text-2); }
.btn { display: inline-flex; align-items: center; height: var(--h-small); padding: 0 10px; border: 0; border-radius: var(--r-control); background: var(--raised); box-shadow: var(--sh-control); color: var(--text); font: inherit; font-weight: var(--w-strong); text-decoration: none; white-space: nowrap; cursor: pointer; }
.btn:hover { background: var(--hover); }
.hand, .away { display: none; } .apart .hand, .paired .away { display: inline-flex; }
.paired .head { cursor: grab; touch-action: none; } .paired .head.held { cursor: grabbing; }
.there { display: none; align-items: center; gap: 12px; padding: 8px 16px; color: var(--text-2); } .gone .there { display: flex; }
.frames { transition: transform 280ms cubic-bezier(0.23, 1, 0.32, 1), opacity 200ms; } .frames.follows { transition: none; }
.gone .frames { transform: translateY(-110%); opacity: 0; pointer-events: none; }
.pair { width: min(22rem, calc(100vw - 2rem)); padding: 20px; border: 0; border-radius: var(--r-card); background: var(--surface); color: var(--text); box-shadow: var(--sh-card), 0 24px 48px -12px oklch(0 0 0 / 0.25); }
.pair::backdrop { background: oklch(0 0 0 / 0.3); }
.code { min-height: 3.5rem; padding: 12px 0; font-size: 2.25rem; line-height: 2.75rem; font-weight: var(--w-strong); letter-spacing: 0.06em; font-variant-numeric: tabular-nums; }
.hint { color: var(--text-2); } .pair form { margin-top: 16px; display: flex; justify-content: flex-end; }
:focus-visible { outline: 2px solid var(--text-2); outline-offset: 2px; }
.card > .problem { padding: 0 16px 8px; } .problem:empty, .calls:empty { display: none; }
.frames { position: relative; flex: 1; min-height: 200px; background: oklch(1 0 0); }
.frame { position: absolute; inset: 0; width: 100%; height: 100%; border: 0; visibility: hidden; }
.frame.shown { visibility: visible; }
.calls { padding: 8px 16px; color: var(--text-2); font: var(--t-meta) / var(--l-meta) ui-monospace, "SF Mono", Menlo, Consolas, monospace; overflow-wrap: anywhere; }
.notes { padding: 8px 16px; color: var(--text-2); font-size: var(--t-meta); line-height: var(--l-meta); max-height: 40%; overflow: auto; }
.notes summary { cursor: pointer; } .notes p { padding-top: 6px; overflow-wrap: anywhere; }
@media (max-width: 47.99rem) { .file { visibility: hidden; width: 0; } }
@media (prefers-reduced-motion: reduce) { .together input, .together input::after, .frames { transition: none; } .gone .frames { transform: none; } }
`;
