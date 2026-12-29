import * as t from '@babel/types';

/** Every word that could be a class, wherever it is written: a class name may be put together far from its element. */
export function traverseText(ast: t.File, word: (text: string) => void): void {
  const words = (text: string): void => {
    for (const w of text.split(/\s+/)) if (w && w.length < 200 && /^[!@*\w[(-]/.test(w)) word(w);
  };
  t.traverseFast(ast, (node) => {
    if (t.isStringLiteral(node)) words(node.value);
    else if (t.isTemplateElement(node)) words(node.value.cooked ?? '');
    else if (t.isJSXText(node)) return;
    // `{ flex: open }`, as clsx reads it
    else if (t.isObjectProperty(node) && !node.computed && t.isIdentifier(node.key)) words(node.key.name);
  });
}
