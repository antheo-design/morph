import { Card, Menu, Tabs } from './kit';
import * as Parts from './kit/card';
export function Compound() {
  return <Tabs start="one"><Tabs.List><Tabs.Tab value="one">One</Tabs.Tab><Tabs.Tab value="two">Two</Tabs.Tab></Tabs.List><Tabs.Panel value="one">First</Tabs.Panel><Tabs.Panel value="two">Second</Tabs.Panel></Tabs>;
}
export function Cards() { return <Card.Root><Card.Header>Head</Card.Header><Card.Body>Body</Card.Body></Card.Root>; }
export function Spaces() { return <Parts.Root><Parts.Header>Head</Parts.Header></Parts.Root>; }
export function Menus() { return <Menu><Menu.Item>One</Menu.Item><Menu.Rule /><Menu.Item>Two</Menu.Item></Menu>; }
