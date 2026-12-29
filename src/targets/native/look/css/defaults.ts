/**
 * What a browser does without any style sheet of the page, as a style sheet (HTML Standard, "Rendering"), and what the CSS
 * properties are when nobody sets them. Tailwind's preflight stands over it when the project uses Tailwind.
 */

export const BROWSER_SHEET = `
html, body, div, p, h1, h2, h3, h4, h5, h6, ul, ol, dl, dt, dd, blockquote, pre, hr, form, fieldset, legend, address, article, aside, footer, header, hgroup, main, nav, search, section, figure, figcaption, details, summary, dialog, menu, center, optgroup, option { display: block }
li { display: list-item }
table { display: table; box-sizing: border-box; border-spacing: 2px; text-indent: 0 }
colgroup { display: table-column-group } col { display: table-column }
thead { display: table-header-group } tbody { display: table-row-group } tfoot { display: table-footer-group }
tr { display: table-row } td, th { display: table-cell; padding: 1px; vertical-align: middle } caption { display: table-caption; text-align: center }
th { font-weight: 700; text-align: center }
input, select, button, textarea, img, video, audio, canvas, iframe, svg, meter, progress { display: inline-block }
body { margin: 8px }
p, dl { margin-block: 1em }
h1 { font-size: 2em; margin-block: 0.67em; font-weight: 700 }
h2 { font-size: 1.5em; margin-block: 0.83em; font-weight: 700 }
h3 { font-size: 1.17em; margin-block: 1em; font-weight: 700 }
h4 { margin-block: 1.33em; font-weight: 700 }
h5 { font-size: 0.83em; margin-block: 1.67em; font-weight: 700 }
h6 { font-size: 0.67em; margin-block: 2.33em; font-weight: 700 }
ul, ol, menu { margin-block: 1em; padding-inline-start: 40px }
ul { list-style-type: disc } ol { list-style-type: decimal }
dd { margin-inline-start: 40px }
blockquote, figure { margin: 1em 40px }
pre { margin-block: 1em; white-space: pre; font-family: monospace; font-size: 13px }
code, kbd, samp, tt { font-family: monospace; font-size: 0.8125em }
b, strong { font-weight: 700 }
i, em, cite, var, dfn, address { font-style: italic }
u, ins { text-decoration-line: underline } s, strike, del { text-decoration-line: line-through }
small { font-size: 0.8333em } big { font-size: 1.2em }
sub { vertical-align: sub; font-size: 0.8333em } sup { vertical-align: super; font-size: 0.8333em }
mark { background-color: #ffff00; color: #000000 }
a[href] { color: #0000ee; text-decoration-line: underline }
hr { border: 1px inset #808080; margin-block: 0.5em }
fieldset { border: 2px groove #c0c0c0; padding: 0.35em 0.75em 0.625em; margin-inline: 2px }
legend { padding-inline: 2px }
button, input, select, textarea { font-size: 13.3333px; font-weight: 400; line-height: normal; letter-spacing: 0; text-transform: none; text-align: start; color: #000000 }
button, input[type="button"], input[type="submit"], input[type="reset"] { text-align: center; background-color: #efefef; border: 2px outset #000000; padding: 1px 6px; box-sizing: border-box }
input, select { background-color: #ffffff; border: 2px inset #767676; padding: 1px 2px; box-sizing: border-box }
input[type="checkbox"], input[type="radio"] { background-color: transparent; border: 0; padding: 0 }
input[type="range"], input[type="color"], input[type="file"] { background-color: transparent; border: 0; padding: 0 }
input[type="hidden"], template, datalist, script, style, link, meta, title, head, noscript { display: none }
textarea { background-color: #ffffff; border: 1px solid #767676; padding: 2px; box-sizing: border-box; font-family: monospace; white-space: pre-wrap }
[hidden] { display: none }
q::before { content: open-quote }
q::after { content: close-quote }
dialog { position: absolute; margin: auto; border: 2px solid #000000; padding: 1em; background-color: #ffffff; color: #000000 }
input::placeholder, textarea::placeholder { color: #757575 }
`;

/** Properties a child takes over from what is around it, as far as they are drawn on a phone. */
export const INHERITED: ReadonlySet<string> = new Set([
  'color', 'font-family', 'font-size', 'font-style', 'font-weight', 'font-variant-numeric', 'font-variant-caps', 'font-feature-settings', 'letter-spacing', 'line-height', 'text-align', 'text-indent', 'text-transform', 'text-shadow',
  'white-space', 'word-break', 'overflow-wrap', 'hyphens', 'list-style-type', 'list-style-position', 'list-style-image', 'visibility', 'cursor', 'pointer-events', 'user-select', 'caret-color', 'accent-color', 'direction', 'border-collapse', 'border-spacing',
  'fill', 'stroke', 'stroke-width', 'stroke-linecap', 'stroke-linejoin', 'stroke-dasharray', 'fill-opacity', 'stroke-opacity', 'fill-rule', 'text-anchor', 'text-wrap', '-webkit-text-fill-color',
]);

/** Values of properties nobody sets, where it is not "nothing". */
export const INITIAL: Readonly<Record<string, string>> = {
  display: 'inline',
  position: 'static',
  'box-sizing': 'content-box',
  'flex-direction': 'row',
  'flex-wrap': 'nowrap',
  'flex-grow': '0',
  'flex-shrink': '1',
  'flex-basis': 'auto',
  'align-items': 'normal',
  'align-content': 'normal',
  'justify-content': 'normal',
  'justify-items': 'normal',
  'align-self': 'auto',
  'justify-self': 'auto',
  color: '#000000',
  'font-size': '16px',
  'font-weight': '400',
  'font-style': 'normal',
  'line-height': 'normal',
  'letter-spacing': 'normal',
  'text-align': 'start',
  'text-transform': 'none',
  'text-decoration-line': 'none',
  'white-space': 'normal',
  visibility: 'visible',
  'pointer-events': 'auto',
  opacity: '1',
  overflow: 'visible',
  'overflow-x': 'visible',
  'overflow-y': 'visible',
  width: 'auto',
  height: 'auto',
  'min-width': 'auto',
  'min-height': 'auto',
  'max-width': 'none',
  'max-height': 'none',
  top: 'auto',
  right: 'auto',
  bottom: 'auto',
  left: 'auto',
  'background-color': 'transparent',
  'background-image': 'none',
  'background-size': 'auto',
  'background-position': '0% 0%',
  'background-repeat': 'repeat',
  'box-shadow': 'none',
  'z-index': 'auto',
  order: '0',
  'border-top-width': 'medium',
  'border-right-width': 'medium',
  'border-bottom-width': 'medium',
  'border-left-width': 'medium',
  'border-top-style': 'none',
  'border-right-style': 'none',
  'border-bottom-style': 'none',
  'border-left-style': 'none',
  'border-top-color': 'currentcolor',
  'border-right-color': 'currentcolor',
  'border-bottom-color': 'currentcolor',
  'border-left-color': 'currentcolor',
  'outline-style': 'none',
  'outline-width': 'medium',
  'outline-color': 'currentcolor',
  'text-decoration-color': 'currentcolor',
  'text-decoration-style': 'solid',
  'list-style-type': 'disc',
  'transition-property': 'all',
  'transition-duration': '0s',
  'transition-delay': '0s',
  'transition-timing-function': 'ease',
  'animation-name': 'none',
  'animation-duration': '0s',
  'animation-delay': '0s',
  'animation-timing-function': 'ease',
  'animation-iteration-count': '1',
  'animation-direction': 'normal',
  'animation-fill-mode': 'none',
  'animation-play-state': 'running',
};
