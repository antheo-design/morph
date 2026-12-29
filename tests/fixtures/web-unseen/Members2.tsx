import type { ReactNode } from 'react';
import { Box } from './box';
import Panel from './kit/panel';
import * as Kit from './kit';
const Item = ({ children }: { children: ReactNode }) => <li>{children}</li>;
const Root = ({ children }: { children: ReactNode }) => <ul>{children}</ul>;
const List = { Root, Item };
export function Panels() {
  return <Panel.Root><Panel.Title>Head</Panel.Title><Panel.Body open>Inside</Panel.Body></Panel.Root>;
}
export function Lists() {
  return <List.Root><List.Item>One</List.Item><List.Item>Two</List.Item></List.Root>;
}
export function Whole() {
  return <Kit.Tabs start="one"><p>Text</p></Kit.Tabs>;
}
export function Boxes() {
  return <Box.Root><Box.Title>Boxed</Box.Title></Box.Root>;
}
