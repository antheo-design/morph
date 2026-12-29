import assert from 'node:assert/strict';
import { test } from 'node:test';
import { needsKit, shown } from './shown.js';

/** How large an `<svg>` is: its style wins over its attributes, and a side that nothing says follows from the other one. */

const HEAD = `import type { ComponentProps } from 'react';
const Mark = () => <path d="M0 0h10v10z" />;
`;
const sizes = async (body: string, before = ''): Promise<unknown[]> => {
  const page = await shown(`${HEAD}${before}export function App() { return <div className="flex">${body}</div>; }`);
  assert.deepEqual(page.said, []);
  return page.screen.findAll({ type: 'Svg' }).map(({ style }) => [style.width, style.height, style.aspectRatio]);
};

test('a class wins over the size an icon was copied with', needsKit, async () => {
  assert.deepEqual(await sizes('<svg width="24" height="24" viewBox="0 0 24 24" className="h-4 w-4"><Mark /></svg><svg width="24" height="24" viewBox="0 0 24 24"><Mark /></svg>'), [
    [16, 16, undefined],
    [24, 24, undefined],
  ]);
});

test('a side that is open keeps the shape of the drawing', needsKit, async () => {
  const drawings = ['className="h-8 w-auto"', 'className="w-10"', 'height={20}', 'width="1em"', 'width="30" height="10" className="h-5 w-auto"'].map((size) => `<svg viewBox="0 0 20 10" ${size}><Mark /></svg>`);
  assert.deepEqual(await sizes(drawings.join('')), [
    [undefined, 32, 2],
    [40, undefined, 2],
    [undefined, 20, 2],
    [16, undefined, 2],
    [undefined, 20, 3],
  ]);
});

test('one without any size is as wide as what is around it, and one that is placed is left to its place', needsKit, async () => {
  assert.deepEqual(await sizes('<div><svg viewBox="0 0 20 10"><Mark /></svg></div><div className="relative"><svg viewBox="0 0 20 10" className="absolute inset-0 h-full w-full"><Mark /></svg></div>'), [
    ['100%', undefined, 2],
    ['100%', '100%', undefined],
  ]);
});

test('a size that comes from who uses the component is one as well', needsKit, async () => {
  const icon = `function Logo({ className }: { className?: string }) { return <svg width="24" height="24" viewBox="0 0 20 10" className={className}><Mark /></svg>; }
function Icon(props: ComponentProps<'svg'>) { return <svg width="24" height="24" viewBox="0 0 24 24" {...props}><Mark /></svg>; }
function Turn({ className }: { className?: string }) { return <svg width="24" height="24" viewBox="0 0 24 24" className={\`animate-spin \${className}\`}><Mark /></svg>; }
`;
  assert.deepEqual(await sizes('<Logo className="h-8 w-auto" /><Logo className="size-5" /><Logo /><Icon className="size-4" /><Icon width={12} height={12} /><Icon className="size-4" width={12} />', icon), [
    [undefined, 32, 1],
    [20, 20, undefined],
    [24, 24, undefined],
    [16, 16, undefined],
    [12, 12, undefined],
    [16, 16, undefined],
  ]);
  assert.deepEqual(await sizes('<Turn className="size-4" />', icon), [[16, 16, undefined]], 'also of one that moves');
});
