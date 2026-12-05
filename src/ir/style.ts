import * as t from '@babel/types';

/**
 * CSS properties React writes as bare numbers (no `px`), from react-dom's isUnitlessNumber list. Every other numeric
 * style value gets `px` appended by React, which Vue and Svelte do not do, so the targets append it themselves.
 */
export const UNITLESS = new Set([
  'animationIterationCount', 'aspectRatio', 'borderImageOutset', 'borderImageSlice', 'borderImageWidth', 'boxFlex', 'boxFlexGroup',
  'boxOrdinalGroup', 'columnCount', 'columns', 'flex', 'flexGrow', 'flexPositive', 'flexShrink', 'flexNegative', 'flexOrder', 'gridArea',
  'gridRow', 'gridRowEnd', 'gridRowSpan', 'gridRowStart', 'gridColumn', 'gridColumnEnd', 'gridColumnSpan', 'gridColumnStart',
  'fontWeight', 'lineClamp', 'lineHeight', 'opacity', 'order', 'orphans', 'scale', 'tabSize', 'widows', 'zIndex', 'zoom',
  'fillOpacity', 'floodOpacity', 'stopOpacity', 'strokeDasharray', 'strokeDashoffset', 'strokeMiterlimit', 'strokeOpacity', 'strokeWidth',
  'WebkitLineClamp', 'MozAnimationIterationCount', 'msFlex', 'msFlexGrow', 'msFlexShrink', 'msZoom', 'WebkitFlex', 'WebkitFlexGrow',
  'WebkitFlexShrink', 'WebkitBoxFlex', 'WebkitColumnCount', 'WebkitOrder',
]);

export function isUnitless(prop: string): boolean {
  return prop.startsWith('--') || UNITLESS.has(prop);
}

/** `backgroundColor` → `background-color`; `WebkitMask` → `-webkit-mask`; custom properties unchanged. */
export function kebabCase(prop: string): string {
  if (prop.startsWith('--')) return prop;
  const k = prop.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
  return /^(webkit|moz|ms|o)-/.test(k) ? `-${k}` : k;
}

/** The key of a style object property, when it is static. */
export function styleKey(prop: t.ObjectProperty): string | null {
  if (prop.computed) {
    const key = prop.key;
    if (t.isStringLiteral(key)) return key.value;
    if (t.isTSAsExpression(key) && t.isStringLiteral(key.expression)) return key.expression.value;
    if (t.isTemplateLiteral(key) && key.expressions.length === 0) return key.quasis[0]?.value.cooked ?? null;
    return null;
  }
  if (t.isIdentifier(prop.key)) return prop.key.name;
  if (t.isStringLiteral(prop.key)) return prop.key.value;
  return null;
}

/** A numeric literal (or -number) value, when the expression is one. */
export function numericLiteral(e: t.Node): number | null {
  if (t.isNumericLiteral(e)) return e.value;
  if (t.isUnaryExpression(e) && e.operator === '-' && t.isNumericLiteral(e.argument)) return -e.argument.value;
  return null;
}

/** Whether an expression can only be a string (so it needs no px handling); a choice may also give nothing. */
export function isStringy(e: t.Node): boolean {
  if (t.isStringLiteral(e) || t.isTemplateLiteral(e)) return true;
  if (t.isBinaryExpression(e) && e.operator === '+') return isStringy(e.left) || isStringy(e.right);
  // `turn > 0 ? 'hidden' : undefined`: a string or no value, never a number
  const nothing = (x: t.Node): boolean => t.isNullLiteral(x) || t.isIdentifier(x, { name: 'undefined' });
  if (t.isConditionalExpression(e)) return (isStringy(e.consequent) || nothing(e.consequent)) && (isStringy(e.alternate) || nothing(e.alternate)) && !(nothing(e.consequent) && nothing(e.alternate));
  if (t.isLogicalExpression(e)) return isStringy(e.right) && (e.operator !== '&&' ? isStringy(e.left) : true);
  if (t.isCallExpression(e) && t.isMemberExpression(e.callee) && t.isIdentifier(e.callee.property) && /^(toFixed|join|toString|trim|replace|toUpperCase|toLowerCase|padStart|padEnd|slice)$/.test(e.callee.property.name)) return true;
  return false;
}

/** React's rule for one numeric style value: `px` unless unitless or zero. */
export function reactStyleValue(prop: string, value: number): string | number {
  if (isUnitless(prop) || value === 0) return value;
  return `${value}px`;
}


/** The unitless list as source, for the run-time style helpers emitted into components that need them. */
export function unitlessSource(): string {
  return `const UNITLESS = new Set('${[...UNITLESS].join(' ')}'.split(' '));`;
}
