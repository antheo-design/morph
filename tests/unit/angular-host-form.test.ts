/**
 * The host form on Angular (targets/angular/host-form.ts): a component whose one root element is a Radix part on a
 * radix-ng directive is that element. These tests pin what the output says, so a change in the emitter that alters it
 * shows here: the attribute selector, the directive in hostDirectives with radix-ng's inputs and outputs, the root's
 * attributes as host bindings, the root's children as the template, the injected directive the state reads, and what a
 * caller writes (the element with the attribute, Radix's props as the directive's inputs, its own attributes on the
 * element). The boundary: a component outside the narrow condition keeps its `display: contents` host, a part that
 * finds its root through the injector must be written inside it, and a value shape that follows a literal prop needs
 * the literal. Each conversion runs the Angular compiler's strict template check (a type-error would show).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { compile } from '../../src/index.js';
import type { TargetResult } from '../../src/types.js';
import * as t from '@babel/types';
import { hostedClass, type HostForm } from '../../src/targets/angular/host-form.js';
import { NG_RADIX } from '../../src/targets/angular/radix/index.js';
import { PACKAGE_ROOT } from '../helpers.js';

const RADIX = join(PACKAGE_ROOT, 'tests', 'fixtures', 'radix');

const loud = (r: TargetResult): string[] => r.diagnostics.filter((d) => d.severity === 'warning' || d.severity === 'error').map((d) => `${d.code}: ${d.message}`);
const errors = (r: TargetResult): string[] => r.diagnostics.filter((d) => d.severity === 'error' || d.code === 'type-error').map((d) => `${d.code}: ${d.message}`);
/** The code with its whitespace runs folded to one space, so a pin does not depend on line breaks. */
const flat = (r: TargetResult): string => r.files.map((f) => f.contents).join('\n').replace(/\s+/g, ' ');

async function fixture(name: string): Promise<TargetResult> {
  const r = await compile(join(RADIX, `${name}.tsx`), { targets: ['angular'] });
  const out = r.targets.find((x) => x.target === 'angular');
  assert.ok(out, 'angular was compiled');
  return out;
}

/** Compiles one source in a throwaway project inside the package, so radix-ui and radix-ng resolve. */
async function compileOne(source: string): Promise<TargetResult> {
  const dir = mkdtempSync(join(PACKAGE_ROOT, '.angular-host-form-'));
  try {
    writeFileSync(join(dir, 'tsconfig.json'), '{ "compilerOptions": { "jsx": "react-jsx", "strict": true, "module": "ESNext", "moduleResolution": "Bundler", "target": "ES2022" } }\n');
    writeFileSync(join(dir, 'Demo.tsx'), source);
    const r = await compile(join(dir, 'Demo.tsx'), { targets: ['angular'] });
    const out = r.targets.find((x) => x.target === 'angular');
    assert.ok(out, 'angular was compiled');
    return out;
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
}

test('host form: ToggleGroup and its Item are their elements, the group directive on the host, the item finds it', async () => {
  const r = await fixture('ToggleGroup');
  assert.deepEqual(errors(r), []);
  const code = flat(r);
  // the group: selected on its div, RdxToggleGroup as a host directive with radix-ng's inputs and output, its own
  // attributes and classes as host bindings, its children projected
  assert.match(code, /selector: 'div\[uiToggleGroup\]'/);
  assert.match(code, /hostDirectives: \[ \{ directive: RdxToggleGroup, inputs: \['multiple', 'controlledValue', 'defaultValue', 'disabled', 'orientation', 'dir', 'loopFocus'\], outputs: \['onValueChange'\], \}, \]/);
  assert.match(code, /host: \{ '\[attr\.dir\]': 'toggleGroup\.dir\(\)', 'data-slot': 'toggle-group', '\[attr\.data-variant\]': 'variant\(\)', '\[attr\.data-size\]': 'size\(\)', '\[class\]': "cn\('group\/toggle-group/);
  assert.match(code, /protected readonly toggleGroup = inject\(RdxToggleGroup\);/);
  // the item: selected on its button, RdxToggle as a host directive, Radix's data-state read from the injected toggle
  assert.match(code, /selector: 'button\[uiToggleGroupItem\]'/);
  assert.match(code, /hostDirectives: \[ \{ directive: RdxToggle, inputs: \['value', 'disabled'\], \}, \]/);
  assert.match(code, /'\[attr\.data-state\]': "toggle\.pressed\(\) \? 'on' : 'off'"/);
  assert.match(code, /protected readonly toggle = inject\(RdxToggle\);/);
  assert.match(code, /template: `<ng-content \/>`/);
  // no element host around either, no rest input
  assert.doesNotMatch(code, /selector: 'ui-toggle-group'|selector: 'ui-toggle-group-item'|restProps|SpreadProps/);
  // the caller: the elements with the attributes; Radix's single value as radix-ng's list and back; the item's own
  // inputs bound; the rest (aria-label) on the element itself
  assert.match(code, /<div uiToggleGroup \[multiple\]="false" \[controlledValue\]="align\(\) \? \[align\(\)\] : \[\]" \(onValueChange\)="align\.set\(\$event\.value\[0\] \?\? ''\)" aria-label="Text alignment" >/);
  assert.match(code, /<button uiToggleGroupItem \[value\]="'left'" \[variant\]="'outline'" aria-label="Left">L<\/button>/);
  assert.match(code, /<div uiToggleGroup \[multiple\]="true" \[defaultValue\]="\['bold'\]" aria-label="Text style">/);
  // radix-ng's own differences, said where the group is written
  const said = loud(r);
  assert.equal(said.filter((m) => m.startsWith('radix-behaviour') && m.includes('radios in Radix')).length, 1, said.join('\n'));
  assert.equal(said.filter((m) => m.startsWith('radix-behaviour') && m.includes('ArrowUp and ArrowDown')).length, 2, said.join('\n'));
});

test('host form: a single-part wrapper (Toggle, Switch, Label) is its element; Radix callbacks are the outputs the caller binds', async () => {
  const toggle = await fixture('Toggle');
  assert.deepEqual(errors(toggle), []);
  assert.match(flat(toggle), /selector: 'button\[uiToggle\]'/);
  assert.match(flat(toggle), /hostDirectives: \[ \{ directive: RdxToggle, inputs: \['pressed', 'defaultPressed', 'disabled'\], outputs: \['pressedChange'\], \}, \]/);
  assert.match(flat(toggle), /<button uiToggle \[pressed\]="bold\(\)" \(pressedChange\)="bold\.set\(\$event\)" aria-label="Bold">B<\/button>/);

  const sw = await fixture('Switch');
  assert.deepEqual(errors(sw), []);
  const swCode = flat(sw);
  assert.match(swCode, /selector: 'button\[uiSwitch\]'/);
  assert.match(swCode, /protected readonly switchRoot = inject\(RdxSwitchRoot\);/);
  // the thumb, in the template, reads the injected root by the same name
  assert.match(swCode, /<span rdxSwitchThumb \[attr\.data-state\]="switchRoot\.checkedState\(\) \? 'checked' : 'unchecked'"/);
  // a callback whose value is a member of the output's event; an element with no children is not closed by itself; the
  // attributes radix-ng's switch binds from its own inputs (id, aria-label) are exposed and set through them
  assert.match(swCode, /\(onCheckedChange\)="airplane\.set\(\$event\.checked\)"/);
  assert.match(swCode, /<button uiSwitch id="wifi" \[defaultChecked\]="true" aria-label="Wi-Fi" \[size\]="'sm'"><\/button>/);
  assert.match(swCode, /inputs: \[ ?'controlledChecked', 'defaultChecked', 'disabled', 'required', 'id', 'aria-label', 'aria-labelledby', 'aria-describedby',? ?\]/);

  const label = await fixture('Label');
  assert.deepEqual(errors(label), []);
  assert.match(flat(label), /selector: 'label\[uiLabel\]'/);
  assert.match(flat(label), /<label uiLabel \[htmlFor\]="'terms'">Accept terms and conditions<\/label>/);
  // the label is the input's real sibling now: no host-element warning for its peer-disabled class
  assert.equal(loud(label).filter((m) => m.startsWith('angular-host-element')).length, 0, loud(label).join('\n'));
});

const TOGGLE_GROUP = `import * as React from 'react';
import { ToggleGroup as ToggleGroupPrimitive } from 'radix-ui';
`;

test('host form: outside the narrow condition a wrapper keeps its element host', async () => {
  // not exported: a private component may be written in place by its caller
  const r = await compileOne(`${TOGGLE_GROUP}
function Item({ className, ...props }: React.ComponentProps<typeof ToggleGroupPrimitive.Item>) {
  return <ToggleGroupPrimitive.Item className={className} {...props} />;
}
export function Demo() {
  return (
    <div>
      <ToggleGroupPrimitive.Root type="multiple">
        <Item value="a">A</Item>
      </ToggleGroupPrimitive.Root>
      <Item value="b">B</Item>
    </div>
  );
}
`);
  const code = flat(r);
  assert.doesNotMatch(code, /uiItem/);
  // its item finds the group through the injector where Demo writes it inside the group's element; written outside
  // one, it would run on its own: refused there, located, once
  const said = r.diagnostics.filter((d) => d.code === 'radix-prop' && d.severity === 'error' && d.line !== undefined).map((d) => d.message);
  assert.equal(said.filter((m) => m.includes('is not written inside its Root')).length, 1, loud(r).join('\n'));
  assert.equal(said.length, 1, said.join('\n'));
});

test('host form: an item a caller writes outside its group, and a type given as a value, are refused where written', async () => {
  const r = await compileOne(`${TOGGLE_GROUP}
export function Group({ ...props }: React.ComponentProps<typeof ToggleGroupPrimitive.Root>) {
  return <ToggleGroupPrimitive.Root {...props} />;
}
export function Item({ ...props }: React.ComponentProps<typeof ToggleGroupPrimitive.Item>) {
  return <ToggleGroupPrimitive.Item {...props} />;
}
export function Demo({ kind }: { kind: 'single' | 'multiple' }) {
  return (
    <div>
      <Item value="alone">Alone</Item>
      <Group type={kind}>
        <Item value="in">In</Item>
      </Group>
    </div>
  );
}
`);
  const code = flat(r);
  assert.match(code, /selector: 'div\[uiGroup\]'/);
  assert.match(code, /selector: 'button\[uiItem\]'/);
  const said = r.diagnostics.filter((d) => d.code === 'radix-prop' && d.severity === 'error' && d.line !== undefined).map((d) => d.message);
  assert.equal(said.filter((m) => m.includes('is not written inside its Root')).length, 1, said.join('\n'));
  assert.equal(said.filter((m) => m.includes('type must be written here as a string literal')).length, 1, said.join('\n'));
  assert.notEqual(r.status, 'clean');
});

test('host form: a value the template holds in @let (a context read) is read in each host binding in its place', async () => {
  const r = await fixture('ToggleGroupContext');
  assert.deepEqual(errors(r), []);
  const code = flat(r);
  // the group provides its context on its host, where the items its caller writes inside it find it
  assert.match(code, /providers: \[ \{ provide: ToggleGroupContext, useFactory: \(\) => inject\(ToggleGroup\)\.toggleGroupContextValue, \}, \]/);
  assert.match(code, /'\[attr\.data-variant\]': 'context\(\)\.variant \|\| variant\(\)'/);
  assert.match(code, /'\[class\]': ["']cn\(toggleVariants\(\{ variant: context\(\)\.variant \|\| variant\(\), size: context\(\)\.size \|\| size\(\) \}\)/);
  // nothing reads the @let any more: the template is the children only
  assert.doesNotMatch(code, /@let/);
});

test('accordion: Root and Item in the host form, Content mounted by its presence template, Item state injected where the template lacks the Item', async () => {
  const r = await fixture('Accordion');
  assert.deepEqual(errors(r), []);
  assert.deepEqual(loud(r), []);
  const code = flat(r);
  assert.match(code, /selector: 'div\[uiAccordion\]'/);
  assert.match(code, /selector: 'div\[uiAccordionItem\]'/);
  // the trigger's wrapper keeps its element host (its rest props go to the trigger, not its root, the header); its parts
  // read the item their caller places it in, injected once
  assert.match(code, /selector: 'ui-accordion-trigger'/);
  assert.match(code, /<h3 rdxAccordionHeader \[attr\.data-state\]="accordionItem\.open\(\) \? 'open' : 'closed'" class="flex">/);
  assert.equal(code.match(/protected readonly accordionItem = inject\(RdxAccordionItemDirective\);/g)?.length, 3);
  // the content: radix-ng's presence template around the panel, Radix's height variable from radix-ng's
  assert.match(code, /<ng-template rdxAccordionPanelPresence> <div rdxAccordionPanel \[attr\.data-state\]="accordionItem\.open\(\) \? 'open' : 'closed'" \[style\.--radix-accordion-content-height\]="'var\(--accordion-panel-height\)'"/);
  // the caller: radix-ng's inputs; `collapsible` needs none (radix-ng's single accordion always collapses)
  assert.match(code, /<div uiAccordion \[multiple\]="false" \[defaultValue\]="\['shipping'\]" class="w-80 p-4">/);
  assert.doesNotMatch(code, /collapsible/);
});

test('accordion: a single accordion that is not collapsible is said where it is written', async () => {
  const r = await compileOne(`import * as React from 'react';
import { Accordion } from 'radix-ui';
export function Demo() {
  return (
    <div>
      <Accordion.Root type="single" defaultValue="a">
        <Accordion.Item value="a">
          <Accordion.Header>
            <Accordion.Trigger>A</Accordion.Trigger>
          </Accordion.Header>
          <Accordion.Content>Text</Accordion.Content>
        </Accordion.Item>
      </Accordion.Root>
    </div>
  );
}
`);
  assert.deepEqual(errors(r), []);
  const said = loud(r);
  assert.equal(said.filter((m) => m.startsWith('radix-behaviour') && m.includes('not collapsible')).length, 1, said.join('\n'));
  assert.match(flat(r), /<h3 rdxAccordionHeader \[attr\.data-state\]="accordionItem\.open\(\) \? 'open' : 'closed'">/);
});

test('radio group: Root and Item in the host form, the Indicator mounted by its presence template and reading the injected item', async () => {
  const r = await fixture('RadioGroup');
  assert.deepEqual(errors(r), []);
  assert.deepEqual(loud(r), []);
  const code = flat(r);
  assert.match(code, /selector: 'div\[uiRadioGroup\]'/);
  assert.match(code, /selector: 'button\[uiRadioGroupItem\]'/);
  assert.match(code, /protected readonly radioItem = inject\(RdxRadioItemDirective\);/);
  assert.match(code, /'\[attr\.data-state\]': "radioItem\.checkedState\(\) \? 'checked' : 'unchecked'"/);
  assert.match(code, /<ng-template rdxRadioIndicatorPresence> <span rdxRadioIndicator \[attr\.data-state\]="radioItem\.checkedState\(\) \? 'checked' : 'unchecked'"/);
  // the caller: Radix's controlled value as radix-ng's controlledValue, the argument the value of its event; the item's
  // id, which radix-ng binds from its own input, is that input
  assert.match(code, /<div uiRadioGroup \[controlledValue\]="plan\(\)" \(onValueChange\)="plan\.set\(\$event\.value\)" aria-label="Spacing" ?>/);
  assert.match(code, /<button uiRadioGroupItem \[value\]="'default'" id="r1" aria-label="Default"><\/button>/);
});

test('collapsible: every part in the host form; a controlled open undoes radix-ng\'s own write, so the parent holds the value', async () => {
  const r = await fixture('Collapsible');
  assert.deepEqual(errors(r), []);
  const code = flat(r);
  assert.match(code, /selector: 'div\[uiCollapsible\]'/);
  assert.match(code, /selector: 'button\[uiCollapsibleTrigger\]'/);
  assert.match(code, /selector: 'div\[uiCollapsibleContent\]'/);
  // the trigger and content read the root their caller places them in, injected
  assert.match(code, /protected readonly collapsibleRoot = inject\(RdxCollapsibleRootDirective\);/);
  assert.match(code, /'\[attr\.data-state\]': "collapsibleRoot\.open\(\) \? 'open' : 'closed'"/);
  // controlled: the parent's handler, then radix-ng's write cancelled; uncontrolled: nothing cancelled
  assert.match(code, /\[open\]="open\(\)" \(onOpenChange\)="open\.set\(\$event\.open\); \$event\.eventDetails\.cancel\(\)"/);
  assert.match(code, /<div uiCollapsible \[defaultOpen\]="true"/);
  // the closed content stays in the page, hidden: said
  assert.ok(loud(r).some((m) => m.startsWith('radix-behaviour') && m.includes('keeps it in the page, hidden')), loud(r).join('\n'));
});

test('checkbox: two radix-ng directives on the host, the indicator in its presence template, a tri-state value split into two inputs', async () => {
  const r = await fixture('Checkbox');
  assert.deepEqual(errors(r), []);
  const code = flat(r);
  assert.match(code, /selector: 'button\[uiCheckbox\]'/);
  assert.match(code, /\{ directive: RdxCheckboxRootDirective, inputs: \['controlledChecked', 'indeterminate', 'defaultChecked', 'disabled', 'required', 'name'\], outputs: \['onCheckedChange'\], \}, \{ directive: RdxCheckboxButtonDirective, inputs: \['id', 'aria-label', 'aria-labelledby', 'aria-describedby'\], \}/);
  assert.match(code, /protected readonly checkboxRoot = inject\(RdxCheckboxRootDirective\);/);
  assert.match(code, /<ng-template rdxCheckboxIndicatorPresence> <span rdxCheckboxIndicator \[attr\.data-state\]="checkboxRoot\.state\(\)"/);
  // `boolean | 'indeterminate'`: true only for true, and the indeterminate input
  assert.match(code, /\[controlledChecked\]="termsValue === true" \[indeterminate\]="termsValue === 'indeterminate'" \(onCheckedChange\)="terms\.set\(\$event\.checked\)"/);
  // a plain boolean needs neither
  assert.match(code, /<button uiCheckbox id="news" \[defaultChecked\]="true" aria-label="Newsletter"><\/button>/);
  assert.ok(loud(r).some((m) => m.startsWith('radix-behaviour') && m.includes('native checkbox input')), loud(r).join('\n'));
});

test('host form: a caller in another file writes the element with the attribute and binds radix-ng, both files compile', async () => {
  const dir = mkdtempSync(join(PACKAGE_ROOT, '.angular-host-form-'));
  try {
    writeFileSync(join(dir, 'tsconfig.json'), '{ "compilerOptions": { "jsx": "react-jsx", "strict": true, "module": "ESNext", "moduleResolution": "Bundler", "target": "ES2022" } }\n');
    writeFileSync(
      join(dir, 'ui.tsx'),
      `import * as React from 'react';
import { ToggleGroup as ToggleGroupPrimitive } from 'radix-ui';
export function Group({ className, ...props }: React.ComponentProps<typeof ToggleGroupPrimitive.Root>) {
  return <ToggleGroupPrimitive.Root data-slot="group" className={className} {...props} />;
}
export function Item({ className, ...props }: React.ComponentProps<typeof ToggleGroupPrimitive.Item>) {
  return <ToggleGroupPrimitive.Item data-slot="item" className={className} {...props} />;
}
`,
    );
    writeFileSync(
      join(dir, 'Demo.tsx'),
      `import * as React from 'react';
import { Group, Item } from './ui';
export function Demo() {
  const [picked, setPicked] = React.useState<string[]>(['a']);
  return (
    <Group type="multiple" value={picked} onValueChange={setPicked} orientation="horizontal" aria-label="Pick">
      <Item value="a" aria-label="A">A</Item>
      <Item value="b" aria-label="B" disabled>B</Item>
    </Group>
  );
}
`,
    );
    const r = await compile(join(dir, 'Demo.tsx'), { targets: ['angular'] });
    const out = r.targets.find((x) => x.target === 'angular');
    assert.ok(out, 'angular was compiled');
    assert.deepEqual(errors(out), []);
    // multiple, with an orientation given: nothing differs from Radix
    assert.deepEqual(loud(out), []);
    const demo = out.files.find((f) => /(^|\/)demo\.ts$/i.test(f.path))?.contents.replace(/\s+/g, ' ') ?? '';
    const ui = out.files.find((f) => /(^|\/)ui\.ts$/.test(f.path))?.contents.replace(/\s+/g, ' ') ?? '';
    assert.ok(demo && ui, out.files.map((f) => f.path).join(', '));
    assert.match(ui, /selector: 'div\[uiGroup\]'/);
    assert.match(ui, /selector: 'button\[uiItem\]'/);
    assert.match(demo, /<div uiGroup \[multiple\]="true" \[controlledValue\]="picked\(\)" \(onValueChange\)="picked\.set\(\$event\.value\)" \[orientation\]="'horizontal'" aria-label="Pick" >/);
    assert.match(demo, /<button uiItem \[value\]="'a'" aria-label="A">A<\/button>/);
    assert.match(demo, /<button uiItem \[value\]="'b'" \[disabled\]="true" aria-label="B">B<\/button>/);
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});

test('avatar: every part in the host form, the img a component on its own element, the src radix-ng\'s input', async () => {
  const r = await fixture('Avatar');
  assert.deepEqual(errors(r), []);
  const code = flat(r);
  assert.match(code, /selector: 'span\[uiAvatar\]'/);
  assert.match(code, /selector: 'img\[uiAvatarImage\]'/);
  assert.match(code, /\{ directive: RdxAvatarImageDirective, inputs: \['src'\], outputs: \['onLoadingStatusChange'\], \}/);
  // (a void element, written either way by the printer)
  assert.match(code, /<img uiAvatarImage \[src\]="broken\(\) \? BROKEN : BLUE" alt="Blue" ?\/?>/);
  assert.match(code, /<span uiAvatarFallback>BL<\/span>/);
  assert.equal(loud(r).filter((m) => m.startsWith('radix-behaviour')).length, 2, loud(r).join('\n'));
});

test('direction: a provider written where its parts are is an ng-container the parts read; one whose children are projected is refused', async () => {
  const direct = await fixture('DirectionDirect');
  assert.deepEqual(errors(direct), []);
  assert.match(flat(direct), /<ng-container rdxDirectionProvider \[dir\]="'rtl'">/);
  // the group writes the direction it reads, as Radix's does
  assert.match(flat(direct), /\[attr\.dir\]="toggleGroup\.dir\(\)"/);
  const wrapped = await fixture('Direction');
  const said = wrapped.diagnostics.filter((d) => d.code === 'radix-prop' && d.severity === 'error' && d.line !== undefined && d.message.includes('holds children this component is given'));
  assert.equal(said.length, 1, loud(wrapped).join('\n'));
  assert.notEqual(wrapped.status, 'clean');
});

test('host form: asChild a caller gives a host-form component is refused where it is written, not set as an attribute', async () => {
  const r = await compileOne(`${TOGGLE_GROUP}
export function Item({ ...props }: React.ComponentProps<typeof ToggleGroupPrimitive.Item>) {
  return <ToggleGroupPrimitive.Item {...props} />;
}
export function Demo() {
  return (
    <ToggleGroupPrimitive.Root type="multiple">
      <Item value="a" asChild>
        <a href="#a">A</a>
      </Item>
    </ToggleGroupPrimitive.Root>
  );
}
`);
  assert.ok(r.diagnostics.some((d) => d.code === 'radix-prop' && d.severity === 'error' && d.line !== undefined && d.message.includes('asChild would put')), loud(r).join('\n'));
  assert.notEqual(r.status, 'clean');
});

test('host form: a class a hand-written caller writes on the element is read as the className the component merges', async () => {
  const r = await fixture('Toggle');
  assert.deepEqual(errors(r), []);
  const code = flat(r);
  // (measured on 4 Dec: a static class beside the host's [class] stays unmerged, 98.95% against React's cn; read as the
  // className, 100%)
  assert.match(code, /'\[class\]': 'cn\(toggleVariants\(\{ variant: variant\(\), size: size\(\), className: \(className\(\) \?\? classAttribute\) \}\)\)'/);
  assert.match(code, /protected readonly classAttribute = inject\(new HostAttributeToken\('class'\), \{ optional: true, \}\);/);
});

test('asChild that a wrapper\'s rest props pass on to a Radix part in its own template is refused where it is given', async () => {
  const r = await compileOne(`import * as React from 'react';
import { Accordion as AccordionPrimitive } from 'radix-ui';
export function Trigger({ className, ...props }: React.ComponentProps<typeof AccordionPrimitive.Trigger>) {
  return (
    <AccordionPrimitive.Header className="flex">
      <AccordionPrimitive.Trigger className={className} {...props} />
    </AccordionPrimitive.Header>
  );
}
export function Demo() {
  return (
    <AccordionPrimitive.Root type="multiple">
      <AccordionPrimitive.Item value="a">
        <Trigger asChild>
          <a href="#a">A</a>
        </Trigger>
        <Trigger>B</Trigger>
      </AccordionPrimitive.Item>
    </AccordionPrimitive.Root>
  );
}
`);
  const said = r.diagnostics.filter((d) => d.code === 'radix-prop' && d.severity === 'error' && d.line !== undefined && d.message.includes('is given asChild, which its rest props pass on to'));
  assert.equal(said.length, 1, loud(r).join('\n'));
  assert.notEqual(r.status, 'clean');
});

test('dialog: the root (no element in Radix) a host directive of the wrapper\'s contents host, the portal a template, the content\'s inner wrappers placed by its callers', async () => {
  const r = await fixture('DialogPlain');
  assert.deepEqual(errors(r), []);
  const code = flat(r);
  assert.match(code, /selector: 'ui-dialog', changeDetection: ChangeDetectionStrategy\.OnPush, hostDirectives: \[ \{ directive: RdxDialogRoot, inputs: \['open', 'defaultOpen', 'modal'\], outputs: \['onOpenChange'\], \}, \], host: \{ style: 'display: contents', \}/);
  assert.match(code, /<ng-template rdxDialogPortal> <ng-content \/> <\/ng-template>/);
  assert.match(code, /selector: 'div\[uiDialogOverlay\]'/);
  assert.match(code, /protected readonly dialogRoot = inject\(RdxDialogRoot\);/);
  // the caller: the root's element is the wrapper's own; Radix's controlled open is radix-ng's
  assert.match(code, /<ui-dialog \[open\]="open\(\)" \(onOpenChange\)="open\.set\(\$event\.open\)">/);
  assert.ok(loud(r).some((m) => m.startsWith('radix-behaviour') && m.includes('role="presentation"')), loud(r).join('\n'));
});

test('popover is gated with its measured reason; a sheet built on dialog converts with its overlay difference said', async () => {
  const r = await compileOne(`import * as React from 'react';
import { Popover } from 'radix-ui';
export function Demo() {
  return (
    <Popover.Root>
      <Popover.Trigger>Open</Popover.Trigger>
      <Popover.Portal>
        <Popover.Content>Text</Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
`);
  assert.ok(r.diagnostics.some((d) => d.code === 'react-library' && d.severity === 'error' && d.message.includes('71.22%')), loud(r).join('\n'));
  assert.notEqual(r.status, 'clean');
});

test('host form: a kept @let is joined to content that starts with text without a line break (no leading space)', () => {
  // (written to the printer's output directly: the emitter keeps a @let only for a value a handler snapshots, and the
  // host form's handlers are host listeners)
  const map = NG_RADIX.toggle?.Root;
  assert.ok(map?.directive);
  const form: HostForm = { tag: 'button', map, directive: map.directive, pkg: 'toggle', part: 'Root' };
  const hosted = hostedClass(form, 'ui-item', '@let sizeValue = size();<button #toggle="rdxToggle" [attr.data-size]="sizeValue">Size {{ sizeValue }}: <ng-content /></button>', (name) => name);
  assert.ok(typeof hosted !== 'string', String(hosted));
  // the template: the @let its text reads, then the text, nothing between (a line break there is a leading space)
  assert.equal(hosted.template, '@let sizeValue = size();Size {{ sizeValue }}: <ng-content />');
  // the host binding reads the value in its place
  assert.ok(hosted.host.properties.some((p) => t.isObjectProperty(p) && t.isStringLiteral(p.key, { value: '[attr.data-size]' }) && t.isStringLiteral(p.value, { value: 'size()' })));
  // text that starts with a space the printer wrote is kept; only white space holding a line break goes
  const spaced = hostedClass(form, 'ui-item', '<button #toggle="rdxToggle"> Bold </button>', (name) => name);
  assert.ok(typeof spaced !== 'string');
  assert.equal(spaced.template, ' Bold ');
  const broken = hostedClass(form, 'ui-item', '<button #toggle="rdxToggle">\n  Bold\n</button>', (name) => name);
  assert.ok(typeof broken !== 'string');
  assert.equal(broken.template, 'Bold');
});
