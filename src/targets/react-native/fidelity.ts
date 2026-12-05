import type { Diagnostic, FidelityItem, FidelityReport } from '../../types.js';
import type { ModuleIR } from '../../ir/model.js';
import type { GraphNode } from '../../pipeline.js';

interface Check {
  feature: string;
  weight: number;
  detail: string;
  test: (code: string, css: string) => boolean;
}

/**
 * Web features a React Native port cannot keep, weighted by how much of the look or behaviour they carry. The score is
 * 100 minus the weights of every feature the component uses (never below 0); it describes the port, not the code.
 */
const CHECKS: Check[] = [
  { feature: 'canvas', weight: 45, detail: 'Imperative <canvas> drawing (2D or WebGL) does not run; it needs a Skia rewrite.', test: (c) => /getContext\(\s*['"](2d|webgl2?|experimental-webgl)/.test(c) },
  { feature: 'stylesheet', weight: 25, detail: 'Imported CSS files (custom classes, keyframes, selectors) have no effect.', test: (_c, css) => css.trim().length > 0 },
  { feature: 'css-gradients', weight: 10, detail: 'CSS gradients (bg-[linear-gradient], bg-gradient-to-*, backgroundImage) need expo-linear-gradient.', test: (c) => /linear-gradient|radial-gradient|conic-gradient|bg-gradient-to-|from-\w+-\d+\s+to-/.test(c) },
  { feature: 'hover', weight: 10, detail: 'Hover styles and handlers only respond to a pointer (web, iPad, desktop).', test: (c) => /\bhover:|onMouseEnter|onPointerEnter|whileHover/.test(c) },
  { feature: 'keyframe-animations', weight: 10, detail: 'CSS keyframe animations (animate-[...], @keyframes) do not run.', test: (c, css) => /animate-\[|@keyframes/.test(c + css) },
  { feature: 'box-shadow', weight: 6, detail: 'Inset and layered box shadows have no React Native counterpart.', test: (c) => /shadow-\[[^\]]*inset|boxShadow|--tw-shadow/.test(c) },
  { feature: 'blur-filters', weight: 8, detail: 'CSS filters and backdrop blur (blur-*, backdrop-blur, filter) do not apply.', test: (c) => /backdrop-blur|\bblur-|filter:|brightness-|drop-shadow-|saturate-|hue-rotate/.test(c) },
  { feature: 'transitions', weight: 5, detail: 'CSS transitions (transition-*, [transition:...]) do not animate.', test: (c) => /\btransition-|\[transition:|transition:/.test(c) },
  { feature: 'pseudo-elements', weight: 6, detail: 'before:/after: pseudo-elements do not render.', test: (c) => /\b(before|after):/.test(c) },
  { feature: 'group-peer', weight: 5, detail: 'group-*/peer-* variants (styling from a parent or sibling state) do not apply.', test: (c) => /\b(group|peer)-(hover|focus|active|checked|disabled|data)/.test(c) },
  { feature: 'data-variants', weight: 5, detail: 'data-[...] and aria-[...] variants and data attributes do not exist.', test: (c) => /\b(data|aria)-\[|data-\w+=\{/.test(c) },
  { feature: 'clip-blend-mask', weight: 6, detail: 'clip-path, masks and blend modes do not apply.', test: (c) => /clip-path|clipPath:|mask-|maskImage|mix-blend|mixBlendMode/.test(c) },
  { feature: 'dom-apis', weight: 10, detail: 'Browser APIs (document, window listeners, IntersectionObserver, ResizeObserver, getBoundingClientRect) do not exist.', test: (c) => /\bdocument\.|window\.(addEventListener|matchMedia|innerWidth)|IntersectionObserver|ResizeObserver|getBoundingClientRect|getComputedStyle/.test(c) },
  { feature: 'keyboard', weight: 3, detail: 'Keyboard handlers on non-input elements do not fire.', test: (c) => /onKey(Down|Up|Press)/.test(c) },
  { feature: 'pointer-tracking', weight: 6, detail: 'Pointer-move tracking needs react-native-gesture-handler.', test: (c) => /onPointerMove|onMouseMove|pointermove|mousemove/.test(c) },
  { feature: 'svg-filters', weight: 6, detail: 'SVG filter primitives (feGaussianBlur, ...) are not supported by react-native-svg.', test: (c) => /<fe[A-Z]/.test(c) },
  { feature: 'web-audio', weight: 6, detail: 'Web Audio (AudioContext) does not exist; sounds need expo-av.', test: (c) => /AudioContext|webkitAudioContext/.test(c) },
  { feature: 'web-fonts', weight: 2, detail: 'Web fonts (next/font, @font-face) must be loaded with expo-font.', test: (c, css) => /next\/font|@font-face/.test(c + css) },
];

const KEPT: { label: string; test: (code: string) => boolean }[] = [
  { label: 'state, effects and handlers (same React code)', test: () => true },
  { label: 'Tailwind layout and colour classes (NativeWind)', test: (c) => /className=/.test(c) },
  { label: 'SVG shapes (react-native-svg)', test: (c) => /<svg[\s>]/.test(c) },
  { label: 'press handling (Pressable)', test: (c) => /onClick|onPointerDown|<button/.test(c) },
  { label: 'Framer Motion values, springs and press states (Reanimated)', test: (c) => /from ['"](framer-motion|motion\/react)/.test(c) },
  { label: 'GLSL shader sources (translated to SkSL)', test: (c) => /gl_FragColor|void\s+main\s*\(/.test(c) },
];

/** The static fidelity report of a component's React Native port, from its source and every file it imports. */
export function scoreFidelity(nodes: GraphNode[], _modules: Map<string, ModuleIR>, diagnostics: Diagnostic[]): FidelityReport {
  const code = nodes.filter((n) => !n.css).map((n) => n.code).join('\n');
  const css = nodes.filter((n) => n.css).map((n) => n.code).join('\n');
  const lost: FidelityItem[] = CHECKS.filter((c) => c.test(code, css)).map(({ feature, weight, detail }) => ({ feature, weight, detail }));
  if (diagnostics.some((d) => d.code === 'rn-motion' && d.severity !== 'info')) {
    lost.push({ feature: 'motion-partial', weight: 5, detail: 'Some Framer Motion features (variants, layout, exit, drag) are not converted.' });
  }
  const score = Math.max(0, 100 - lost.reduce((sum, l) => sum + l.weight, 0));
  return { score, lost, kept: KEPT.filter((k) => k.test(code)).map((k) => k.label) };
}
