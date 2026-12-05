import type { ComponentIR, ModuleIR, TNode } from '../../ir/model.js';

/**
 * Components drawn inside SVG content. An Angular component renders through a host element, and a browser draws no
 * shape inside an element the SVG namespace does not know (`<ui-dot>`), where React renders the component's shapes
 * straight into the `<svg>`. A component of this file rendered only inside SVG content, and no other file's to render,
 * takes an SVG `<g>` as its host instead: the parent writes `<svg:g uiDot …>` (the namespace is the element's, in the
 * parent's template; Angular's selector parser keeps no namespace, so the selector is `g[uiDot]`), and the shapes of its
 * template are SVG elements under that `<g>`. A `<g>` with no attributes of its own changes no drawing; it is one
 * element more than React renders.
 */
export interface SvgHosts {
  /** the components of this file whose host is an SVG `<g>` */
  hosts: Set<string>;
  /** a component rendered inside SVG content that keeps its element host: why */
  kept: Map<string, string>;
}

/** The attribute a `<g>` host is selected by: its element selector camel-cased (`ui-dot` → `uiDot`). */
export function svgHostAttribute(selector: string): string {
  return selector.replace(/-([a-z0-9])/g, (_, c: string) => c.toUpperCase());
}

/**
 * Where each component the file's markup renders sits: inside SVG content (from an `<svg>` down to a `<foreignObject>`)
 * or outside it. A component written in place (`inline`) and a render helper are followed into their markup; the
 * children a component is given render where the component puts them, which is taken to be where it sits (as the
 * template printer takes it); markup held in data renders wherever the data is read, which is taken to be outside.
 */
function placements(mod: ModuleIR, inline: Map<string, ComponentIR>, hosts: Set<string>): { inSvg: Set<string>; outside: Set<string> } {
  const inSvg = new Set<string>();
  const outside = new Set<string>();
  const following = new Set<object>();
  const walk = (nodes: TNode[], svg: boolean, comp: ComponentIR): void => {
    for (const n of nodes) {
      switch (n.type) {
        case 'element': {
          if (n.portal) {
            walk(n.children, false, comp);
            break;
          }
          for (const a of n.attrs) if (a.kind === 'slotProp') walk(a.children, svg, comp);
          if (!n.component) {
            walk(n.children, n.tag === 'svg' ? true : n.tag === 'foreignObject' ? false : svg, comp);
            break;
          }
          const written = inline.get(n.tag);
          if (written && !following.has(written)) {
            following.add(written);
            walk([written.template], svg, written);
            following.delete(written);
          } else (svg ? inSvg : outside).add(n.tag);
          walk(n.children, svg, comp);
          break;
        }
        case 'if':
          for (const b of n.branches) walk(b.children, svg, comp);
          break;
        case 'for':
        case 'fragment':
        case 'keyed':
        case 'presence':
          walk(n.children, svg, comp);
          break;
        case 'slot':
          walk(n.fallback, svg, comp);
          break;
        case 'render': {
          const fragment = comp.fragments.find((f) => f.name === n.name);
          if (fragment && !following.has(fragment)) {
            following.add(fragment);
            walk([fragment.template], svg, comp);
            following.delete(fragment);
          }
          break;
        }
        case 'text':
        case 'expr':
        case 'unconverted':
          break;
      }
    }
  };
  for (const comp of mod.components) {
    if (inline.has(comp.name)) continue;
    walk([comp.template], hosts.has(comp.name), comp);
    for (const v of comp.markupValues ?? []) walk([v.template], false, comp);
  }
  return { inSvg, outside };
}

/**
 * The components of this file whose host is an SVG `<g>`, found to a fixed point (a `<g>` host's own markup is SVG
 * content, so the components it renders sit inside SVG too), and why each other component rendered inside SVG keeps
 * its element host: it is exported (another file may render it outside SVG), or this file renders it outside SVG too
 * (one Angular component has one host element), or it is another file's component.
 */
export function svgHosts(mod: ModuleIR, inline: Map<string, ComponentIR>): SvgHosts {
  const exported = (c: ComponentIR): boolean => c.exported || mod.exportedNames.has(c.name) || mod.defaultExport === c.name;
  let hosts = new Set<string>();
  for (;;) {
    const { inSvg, outside } = placements(mod, inline, hosts);
    const next = new Set(mod.components.filter((c) => !inline.has(c.name) && inSvg.has(c.name) && !outside.has(c.name) && !exported(c)).map((c) => c.name));
    if (next.size === hosts.size) {
      const kept = new Map<string, string>();
      for (const name of inSvg) {
        if (hosts.has(name)) continue;
        const own = mod.components.find((c) => c.name === name);
        kept.set(
          name,
          !own
            ? 'it is a component of another file, whose class keeps the element host other files render'
            : outside.has(name)
              ? 'this file renders it outside <svg> too, and one Angular component has one host element'
              : 'it is exported, and a file that renders it outside <svg> needs its element host',
        );
      }
      return { hosts, kept };
    }
    hosts = next;
  }
}
