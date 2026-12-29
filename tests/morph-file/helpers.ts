import { hashOf, type Json, type JsonObject } from '../../src/morph-file/json.js';
import { MorphError } from '../../src/utils/errors.js';

/** A small component with a part of everything a project has: files of its own, a hook, a sheet, data, an alias and types. */
export const PROJECT: Record<string, string> = {
  'tsconfig.json': '{ "compilerOptions": { "jsx": "react-jsx", "strict": true, "target": "ES2022", "lib": ["ES2023", "DOM"], "paths": { "@/*": ["./src/*"], "~unused/*": ["./other/*"] } } }\n',
  'package.json': '{ "name": "shop", "dependencies": { "react": "^19.0.0", "clsx": "2.x", "left-pad": "1.0.0", "local-kit": "file:../kit" } }\n',
  'src/lib/use-count.ts': "import { useCallback, useState } from 'react';\n\n/** Counts up. */\nexport function useCount(start: number) {\n  const [count, setCount] = useState(start);\n  const more = useCallback(() => setCount((prev) => prev + 1), []);\n  return { count, more };\n}\n",
  'src/lib/types.ts': 'export interface Item {\n  id: string;\n  price: number;\n}\n',
  'src/cards/items.json': '[{ "id": "tea", "price": 3 }]\n',
  'src/cards/card.css': '.card {\n  color: teal;\n  background: url("./dot.svg");\n}\n',
  'src/cards/dot.svg': '<svg xmlns="http://www.w3.org/2000/svg"><circle r="2"/></svg>\n',
  'src/cards/card.tsx':
    "import { clsx } from 'clsx';\nimport { useCount } from '@/lib/use-count';\nimport type { Item } from '../lib/types';\nimport items from './items.json';\nimport './card.css';\n\nexport interface CardProps {\n  title?: string;\n  wide?: boolean;\n  first: Item;\n}\n\nexport function Card({ title = 'Tea', wide, first }: CardProps) {\n  const { count, more } = useCount(first.price);\n  const total = count * 2;\n  return (\n    <section className={clsx('card', wide && 'wide')}>\n      <h2 onDoubleClick={more}>{title}</h2>\n      <button type=\"button\" onClick={more}>\n        {total}\n      </button>\n      {total && <em>{total} in all</em>}\n      <ul>\n        {items.map((item) => (\n          <li key={item.id}>{item.price}</li>\n        ))}\n      </ul>\n    </section>\n  );\n}\n",
};

/** The JSON of a .morph file after a change, with its hashes made to fit again: what somebody who knows the format can send. */
export function resealed(text: string, change: (file: JsonObject) => void): string {
  const file = JSON.parse(text) as JsonObject;
  change(file);
  const seal = (part: JsonObject): void => {
    delete part.hash;
    part.hash = hashOf(part);
  };
  if (Array.isArray(file.files)) for (const f of file.files) if (f && typeof f === 'object' && !Array.isArray(f)) seal(f);
  seal(file);
  return JSON.stringify(file);
}

/** One of the files in a .morph file, by path. */
export function fileIn(file: JsonObject, path: string): JsonObject {
  const found = (file.files as Json[]).find((f) => (f as JsonObject).path === path);
  if (!found) throw new Error(`${path} is not in the file`);
  return found as JsonObject;
}

export const refusedWith = (code: string, message: RegExp) => (error: unknown): boolean => {
  if (!(error instanceof MorphError)) return false;
  if (error.code !== code || !message.test(error.message)) throw new Error(`refused with ${error.code}: ${error.message}`);
  return true;
};
