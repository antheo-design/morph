import { useState, type ElementType, type ReactNode, type ComponentPropsWithoutRef, type InputHTMLAttributes } from 'react';
function Action({ href, children, onClick }: { href?: string; children: ReactNode; onClick?: () => void }) {
  const Tag = href ? 'a' : 'button';
  return <Tag href={href} className="action" onClick={onClick}>{children}</Tag>;
}
export function Actions() {
  const [n, setN] = useState(0);
  return <p><Action href="#x">Link</Action><Action onClick={() => setN(n + 1)}>Count {n}</Action></p>;
}
function Heading({ level = 2, children }: { level?: 1 | 2 | 3 | 4 | 5 | 6; children: ReactNode }) {
  const Tag = `h${level}` as const;
  return <Tag className={`size-${level}`}>{children}</Tag>;
}
function Title({ level, children }: { level: number; children: ReactNode }) {
  const Tag = `h${level}` as keyof JSX.IntrinsicElements;
  return <Tag>{children}</Tag>;
}
export function Headings() {
  const [level, setLevel] = useState<1 | 2 | 3>(1);
  return <div><Heading level={level}>One</Heading><Heading>Two</Heading><Title level={level + 1}>Three</Title><button onClick={() => setLevel(level === 3 ? 1 : ((level + 1) as 2 | 3))}>Next</button></div>;
}
function Field({ multiline, ...props }: { multiline?: boolean } & Omit<InputHTMLAttributes<HTMLInputElement>, 'onChange'> & { onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => void }) {
  const Tag = (multiline ? 'textarea' : 'input') as ElementType;
  return <Tag className="field" {...props} />;
}
export function Fields() {
  const [text, setText] = useState('');
  const [long, setLong] = useState('');
  return <div><Field aria-label="Short" value={text} onChange={(e) => setText(e.target.value)} /><Field multiline aria-label="Long" value={long} onChange={(e) => setLong(e.target.value)} /><p>{text}/{long}</p></div>;
}
type StackProps<T extends ElementType> = { as?: T; gap?: number; children?: ReactNode } & ComponentPropsWithoutRef<T>;
export function Stack<T extends ElementType = 'div'>({ as, gap = 2, children, ...rest }: StackProps<T>) {
  const Component = as || 'div';
  return <Component style={{ gap }} {...rest}>{children}</Component>;
}
function Fancy({ children, title }: { children?: ReactNode; title?: string }) { return <em title={title}>{children}</em>; }
export function Stacks() {
  const [on, setOn] = useState(false);
  return <Stack as="ul" id="list"><Stack as="li">One</Stack>{on && <Stack as="li" title="t">Two</Stack>}<Stack><Stack as="button" gap={4} onClick={() => setOn(!on)}>Toggle</Stack></Stack></Stack>;
}
export function Fancies() {
  return <Stack as="section"><Stack as={Fancy} title="hey">Inside</Stack></Stack>;
}
const Text = ({ as: Component = 'span', ...props }: { as?: ElementType; className?: string; children?: ReactNode }) => <Component {...props} />;
export function Texts() { return <div><Text className="a">A</Text><Text as="strong" className="b">B</Text></div>; }
export function Lists({ ordered = false }: { ordered?: boolean }) {
  const [flip, setFlip] = useState(ordered);
  const List = flip ? 'ol' : 'ul';
  return <div><List className="list"><li>a</li><li>b</li></List><button onClick={() => setFlip(!flip)}>Flip</button></div>;
}
