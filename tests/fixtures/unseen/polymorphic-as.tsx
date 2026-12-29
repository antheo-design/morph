import { useState, type ComponentPropsWithoutRef, type ElementType, type ReactNode } from 'react';

type BoxProps<E extends ElementType> = { as?: E; pad?: 0 | 1 | 2; children?: ReactNode } & Omit<ComponentPropsWithoutRef<E>, 'as' | 'children'>;
const pads = ['p-0', 'p-2', 'p-4'] as const;

export function Box<E extends ElementType = 'div'>({ as, pad = 0, className = '', children, ...rest }: BoxProps<E> & { className?: string }) {
  const Tag: ElementType = as ?? 'div';
  return <Tag className={`${pads[pad]} ${className}`.trim()} {...rest}>{children}</Tag>;
}

type TextProps = { as?: 'p' | 'span' | 'h1' | 'h2'; size?: 'sm' | 'lg'; children: ReactNode };
export const Text = ({ as: Tag = 'p', size = 'sm', children }: TextProps) => <Tag className={size === 'lg' ? 'text-xl font-bold' : 'text-sm text-gray-700'}>{children}</Tag>;

export function Demo() {
  const [more, setMore] = useState(false);
  return (
    <Box as="section" pad={2} className="rounded-lg border">
      <Text as="h2" size="lg">Release notes</Text>
      <Text>Version 4 has a new editor.</Text>
      {more && <Text>It also starts twice as fast.</Text>}
      <Box pad={1} className="flex gap-3">
        <Box as="button" type="button" onClick={() => setMore(true)} disabled={more}>Read more</Box>
        <Box as="a" href="https://example.com/docs" className="text-blue-600 underline">Docs</Box>
      </Box>
    </Box>
  );
}
