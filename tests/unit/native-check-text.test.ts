import { test } from 'node:test';
import assert from 'node:assert/strict';
import { needsKit, said } from '../native.js';

const HEAD = "import { Pressable, ScrollView, Text, TextInput, View, type ViewProps } from 'react-native';\nvoid [Pressable, ScrollView, Text, TextInput, View];\n";
/** The text findings of a component that renders `markup`, given `props`. */
const text = (markup: string, props = ''): string[] => said('text', `${HEAD}export function A({ count, label, on, tags, children, icon }: Props) {\n  return (${markup});\n}\ninterface Props { count: number; label: string; on: boolean; tags: string[]; children?: React.ReactNode; icon?: React.ReactElement; view?: ViewProps }\n${props}void [A];\n`, { types: true });

test('text written straight into a view is an error, in every way it can be written', needsKit, () => {
  assert.match(text('<View>loose text</View>')[0] ?? '', /^error 4: "loose text" is bare text inside <View>, which React Native does not draw\. Put it inside <Text>/);
  assert.match(text("<View>{'a'}</View>")[0] ?? '', /is bare text inside <View>/);
  assert.match(text('<View>{`${count} left`}</View>')[0] ?? '', /is bare text inside <View>/);
  assert.match(text('<View>{4}</View>')[0] ?? '', /is bare text inside <View>/);
  assert.match(text('<Pressable>{label}</Pressable>')[0] ?? '', /\{label\} is bare text inside <Pressable>/);
  assert.match(text('<View>{count}</View>')[0] ?? '', /\{count\} is bare text inside <View>/);
  assert.match(text('<View>{count.toFixed(1)}</View>')[0] ?? '', /is bare text inside <View>/);
  assert.match(text('<View>{on ? label : null}</View>')[0] ?? '', /\{label\} is bare text/);
  assert.match(text("<View>{on ? <Text>a</Text> : 'b'}</View>")[0] ?? '', /\{'b'\} is bare text/);
  assert.match(text('<View>{on && label}</View>')[0] ?? '', /\{label\} is bare text/);
  assert.match(text('<View>{tags}</View>')[0] ?? '', /\{tags\} is bare text/);
  assert.match(text('<View>{tags.map((tag) => tag)}</View>')[0] ?? '', /is bare text/);
  assert.match(text('<View children="a" />')[0] ?? '', /is bare text inside <View>/);
  assert.match(text('<View><>a</></View>')[0] ?? '', /"a" is bare text inside <View>/);
  assert.match(text('<ScrollView> a</ScrollView>')[0] ?? '', /"a" is bare text inside <ScrollView>/);
});

test('a space between two elements of one line is text as well', needsKit, () => {
  assert.equal(text('<View><Text>a</Text> <Text>b</Text></View>').length, 1);
  assert.deepEqual(text('<View>\n    <Text>a</Text>\n    <Text>b</Text>\n  </View>'), []);
});

test('text inside Text, and values that render nothing, are right', needsKit, () => {
  assert.deepEqual(text('<View><Text>{label} {count} {on ? 1 : 2}</Text></View>'), []);
  assert.deepEqual(text('<Text>a <Text>b</Text> {tags}</Text>'), []);
  assert.deepEqual(text("<View>{on}{null}{undefined}{''}{on && <Text>a</Text>}{icon}{tags.map((tag) => <Text key={tag}>{tag}</Text>)}</View>"), []);
  assert.deepEqual(text('<View>{/* a note */}</View>'), []);
});

test('a number on the left of && stays behind when it is 0', needsKit, () => {
  assert.match(text('<View>{count && <Text>a</Text>}</View>')[0] ?? '', /^error 4: .* leaves 0 behind when count is 0, a number directly inside <View>/);
  assert.match(text('<View>{tags.length && <Text>a</Text>}</View>')[0] ?? '', /leaves 0 behind when tags\.length is 0/);
  assert.deepEqual(text('<View>{count > 0 && <Text>a</Text>}{!!count && <Text>a</Text>}{label && <Text>a</Text>}</View>'), []);
  // a slot is a number only when a caller passes one: said, and no fault
  assert.match(text('<View>{children && <Text>a</Text>}</View>')[0] ?? '', /^info 4: /);
});

test('children that may be text are a warning until the text is wrapped, lists included', needsKit, () => {
  assert.match(text('<View>{children}</View>')[0] ?? '', /^warning 4: \{children\} can be text, and React Native does not draw bare text inside <View>/);
  // <A>Save {n}</A> passes the list ['Save ', n], which is no string
  assert.match(text("<View>{typeof children === 'string' || typeof children === 'number' ? <Text>{children}</Text> : children}</View>")[0] ?? '', /^warning 4: \{children\} can be a list with text in it/);
});

test('children spread onto a view with none of its own are judged by their type', needsKit, () => {
  const spread = (code: string): string[] => said('text', `${HEAD}${code}\n`, { types: true });
  assert.match(spread('export const B = (props: ViewProps) => <View {...props} />;')[0] ?? '', /^warning 3: The children in \{\.\.\.props\} can be text/);
  assert.match(spread('export const B = (props: { children: string }) => <Pressable {...props} />;')[0] ?? '', /^error 3: The children in \{\.\.\.props\} are bare text inside <Pressable>/);
  assert.deepEqual(spread('export const B = ({ children, ...props }: ViewProps) => <View {...props}><Text>{children}</Text></View>;'), []);
  assert.deepEqual(spread('export const B = (props: ViewProps) => <View {...props}><Text>a</Text></View>;'), []);
  assert.deepEqual(spread('export const B = ({ children: _, ...props }: ViewProps) => <View {...props} />;'), []);
});

test('HTML tags are errors: written, held in a variable, or made with createElement', needsKit, () => {
  assert.match(text('<View><div /></View>')[0] ?? '', /<div> is an HTML tag, which React Native does not have/);
  const other = (code: string): string => said('text', `import { createElement, type ReactNode } from 'react';\n${code}\n`, { types: true })[0] ?? '';
  assert.match(other("export const B = ({ on, children }: { on: boolean; children: ReactNode }) => { const Tag = on ? 'h1' : 'h2'; return <Tag>{children}</Tag>; };"), /<h1> is an HTML tag/);
  assert.match(other("export const B = () => createElement('span', null, 'a');"), /'span' is an HTML tag/);
  assert.equal(other('export const B = ({ as: Tag }: { as: React.ComponentType }) => <Tag />;'), '');
});

test('text that reaches a view through a component of the author is said where the text is, with the view it ends up in', () => {
  const through = (code: string, beside?: Record<string, string>): string[] => said('text', `import { Text, View } from 'react-native';\nimport type { ReactNode } from 'react';\n${code}`, { beside });
  const label = through('const Label = ({ text }: { text: string }) => <>{text}</>;\nexport const A = () => (\n  <View>\n    <Label text="Name" />\n  </View>\n);\nexport const B = () => <Text><Label text="Name" /></Text>;\n');
  assert.equal(label.length, 1, 'the use inside Text is right');
  assert.match(label[0] ?? '', /^error 3: \{text\} is bare text that ends up inside <View> \(line 5\), which React Native does not draw\. Put it inside <Text>/);
  assert.match(through("const Status = () => 'All good';\nexport const A = () => <View><Status /></View>;\n")[0] ?? '', /^error 3: .*'All good'.* is bare text that ends up inside <View> \(line 4\)/);
  // what a caller passes is said at the caller, for the component is right with an element
  assert.match(through('const Label = ({ children }: { children?: ReactNode }) => <>{children}</>;\nexport const A = () => <View><Label>Name</Label></View>;\n')[0] ?? '', /^error 4: "Name" is bare text/);
  assert.deepEqual(through('const Label = ({ children }: { children?: ReactNode }) => <>{children}</>;\nexport const A = () => <View><Label><Text>Name</Text></Label></View>;\n'), []);
});

test('a component that is only a word, and that nothing here uses, is a warning: it is right inside a Text', () => {
  assert.match(said('text', "export const Status = () => 'All good';\n")[0] ?? '', /^warning 1: /);
  assert.deepEqual(said('text', "import { Text } from 'react-native';\nconst Status = () => 'All good';\nexport const A = () => <Text><Status /></Text>;\n"), []);
  // a function that is no component returns words all the time
  assert.deepEqual(said('text', "export const label = () => 'All good';\n"), []);
});

test('a tag kept in a prop is judged by what the file says it can be', () => {
  const box = (prop: string, type: string, use = ''): string[] => said('text', `import type { ElementType, ReactNode } from 'react';\nimport { Text, View } from 'react-native';\nexport function Box({ ${prop}, children }: { as?: ${type}; children?: ReactNode }) {\n  return <Tag><Text>{children}</Text></Tag>;\n}\n${use}void View;\n`);
  for (const type of ['any', 'ElementType']) assert.match(box("as: Tag = 'section'", type)[0] ?? '', /^error 4: <section> is an HTML tag, which React Native does not have.* Tag can be it here/, type);
  assert.deepEqual(box('as: Tag = View', 'ElementType'), []);
  // nothing here says what it is, and the type lets a caller give a name
  assert.match(box('as: Tag', 'ElementType')[0] ?? '', /^warning 4: Tag is typed so that a caller may give it the name of an HTML tag/);
  assert.match(box('as: Tag = View', 'any', 'export const B = () => <Box as="ul" />;\n').find((m) => m.startsWith('error')) ?? '', /<ul> is an HTML tag/);
  assert.match(said('text', "import type { ElementType } from 'react';\nexport function H({ level }: { level: 1 | 2 }) {\n  const Tag = `h${level}` as ElementType;\n  return <Tag />;\n}\n")[0] ?? '', /^error 4: <h…> is an HTML tag/);
});

test('text in a tag that is one of two native elements is an error unless one of them holds text', () => {
  const chosen = (one: string, other: string): string[] => said('text', `import { Pressable, Text, View } from 'react-native';\nexport function A({ on }: { on: boolean }) {\n  const Tag = on ? ${one} : ${other};\n  return <Tag>Save</Tag>;\n}\nvoid [Pressable, Text, View];\n`);
  assert.match(chosen('Pressable', 'View')[0] ?? '', /^error 4: "Save" is bare text inside <Tag>/);
  assert.match(chosen('Text', 'View')[0] ?? '', /^warning 4: /);
  assert.deepEqual(chosen('Text', 'Text'), []);
});

test('createElement of something that is not React makes no element', () => {
  // the names check says that a phone has no document
  assert.deepEqual(said('text', "export const make = () => document.createElement('div');\n"), []);
  assert.deepEqual(said('text', "export const make = (doc: { createElement: (tag: string) => object }) => doc.createElement('div');\n"), []);
});

test('the rules hold without the packages too, for what the file itself shows', () => {
  const bare = (code: string): string[] => said('text', code);
  assert.match(bare("import { View } from 'react-native';\nexport const A = () => <View>loose text<div /></View>;")[0] ?? '', /"loose text" is bare text inside <View>/);
  assert.match(bare("import { View } from 'react-native';\nexport const A = ({ label }: { label: string }) => <View>{label}</View>;")[0] ?? '', /\{label\} is bare text/);
  assert.match(bare("import Animated from 'react-native-reanimated';\nexport const A = () => <Animated.View>a</Animated.View>;")[0] ?? '', /<Animated\.View>/);
  // a component of the author's own decides for itself
  assert.deepEqual(bare('const Row = (_: { children: string }) => null;\nexport const A = () => <Row>a</Row>;'), []);
});

test('children are left bare where React Native says that a Text is around them, and nowhere else', needsKit, () => {
  const spread = (code: string): string[] => said('text', `import { use } from 'react';\nimport { Text, View, unstable_TextAncestorContext as Inside } from 'react-native';\nvoid [use, Text, Inside];\n${code}\n`, { types: true });
  const words = (body: string): string => `const Words = ({ children }: { children?: React.ReactNode }) => ${body};\nexport const B = ({ children }: { children?: React.ReactNode }) => <View><Words>{children}</Words></View>;`;
  assert.deepEqual(spread(words('(use(Inside) ? children : <Text>{children}</Text>)')), []);
  // the same without the question, with the sides swapped, and with a question about something else
  assert.match(spread(words('children'))[0] ?? '', /can be text/);
  assert.match(spread(words('(use(Inside) ? <Text>{children}</Text> : children)'))[0] ?? '', /can be text/);
  assert.match(spread(words('(children !== null ? children : <Text>{children}</Text>)'))[0] ?? '', /can be text/);
});

test('a component made by a factory is judged by what its own call makes it of', needsKit, () => {
  const made = (markup: string): string[] => said('text', `import type { ComponentType, ReactNode } from 'react';
import { Text, View } from 'react-native';
import Animated from 'react-native-reanimated';
function moving<P extends { children?: ReactNode }>(Host: ComponentType<P>, measures = false) {
  const Moved = Animated.createAnimatedComponent(Host);
  return function Moving({ children, ...props }: P) {
    if (measures) return <Moved {...(props as any)}><View>{children}</View></Moved>;
    return <Moved {...(props as any)}>{children}</Moved>;
  };
}
export const MovingText = moving(Text);
export const MovingView = moving(View);
export const A = ({ tab, names }: { tab: number; names: string[] }) => (${markup});
`, { types: true }).filter((line) => line.includes('names[tab]'));
  assert.deepEqual(made('<MovingText>{names[tab]}</MovingText>'), []);
  assert.deepEqual(made('<MovingView><MovingText>{names[tab]}</MovingText></MovingView>'), []);
  assert.match(made('<MovingView>{names[tab]}</MovingView>')[0] ?? '', /^error \d+: \{names\[tab\]\} is bare text/);
});

test('a component that is told what it draws is judged by what each of its elements says', needsKit, () => {
  const around = (markup: string): string[] => said('text', `import type { ComponentType, ReactNode } from 'react';
import { Text, View } from 'react-native';
const Words = ({ children }: { children?: ReactNode }) => <Text>{children}</Text>;
const Box = ({ children }: { children?: ReactNode }) => <View>{children}</View>;
void [Words, Box];
const Around = ({ of: Host, children }: { of: ComponentType<any>; children?: ReactNode }) => <View><Host>{children}</Host></View>;
export const A = ({ label }: { label: string }) => (${markup});
`, { types: true }).filter((line) => line.includes('label'));
  assert.deepEqual(around('<View><Around of={Text}>{label}</Around><Around of={View}><Text>{label}</Text></Around></View>'), []);
  assert.match(around('<View><Around of={Text}>{label}</Around><Around of={View}>{label}</Around></View>')[0] ?? '', /^error \d+: \{label\} is bare text/);
  assert.deepEqual(around('<View><Around of={Words}>{label}</Around><Around of={View}><Text>{label}</Text></Around></View>'), []);
  assert.match(around('<View><Around of={Box}>{label}</Around><Around of={View}><Text>{label}</Text></Around></View>')[0] ?? '', /\{label\} is bare text/);
});
