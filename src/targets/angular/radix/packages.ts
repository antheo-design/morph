import * as t from '@babel/types';
import { ngPart, plainPart, type NgPartMap, type NgAdaptContext, type NgDirective, type NgWrittenContext, type NgHelper, type NgPackageMap, type NgProp } from './part.js';

/**
 * Radix Toggle → radix-ng's `RdxToggle` on Radix's `<button>`. radix-ng holds the state as Radix does: `pressed` given
 * is controlled (the button shows it until the parent changes it), unset (undefined) it keeps its own, starting at
 * `defaultPressed`, read once; `pressedChange` emits the new value on each press, as Radix calls `onPressedChange`. Both
 * set aria-pressed, data-disabled and the button's disabled; Radix's data-state (on / off) is added from the directive's
 * `pressed()`. radix-ng also sets data-pressed and tabindex="0" (a button is in the tab order either way).
 */
const toggle: NgPackageMap = {
  Root: ngPart(
    'button',
    { name: 'RdxToggle', attribute: 'rdxToggle', exportAs: 'rdxToggle', from: '@radix-ng/primitives/toggle' },
    {
      inputs: { pressed: { input: 'pressed', type: 'boolean' }, defaultPressed: { input: 'defaultPressed', type: 'boolean' }, disabled: { input: 'disabled', type: 'boolean' } },
      outputs: { onPressedChange: { output: 'pressedChange', payload: 'boolean' } },
      state: { 'data-state': "$.pressed() ? 'on' : 'off'" },
      extraAttributes: ['data-pressed'],
      // (radix-ng's onClick, read from its code, checks only that the toggle is not disabled)
      clickDiffers: "Radix does not toggle when an onClick handler on it calls preventDefault (it composes its own handler after yours); radix-ng's toggle does not check, so it still toggles",
    },
  ),
};

/**
 * Radix Label → radix-ng's `RdxLabelDirective` on Radix's `<label>`: both prevent the text selection of a double click
 * (a press with detail > 1) unless it lands on a button, input, select or textarea inside, and set no attribute of
 * their own; `id` and `htmlFor` are the directive's inputs, which it writes as the element's id and for.
 */
const label: NgPackageMap = {
  // (htmlFor is the directive's input: its own `for` binding would otherwise write over the attribute a spread sets)
  Root: ngPart('label', { name: 'RdxLabelDirective', attribute: 'rdxLabel', exportAs: 'rdxLabel', from: '@radix-ng/primitives/label' }, { inputs: { htmlFor: { input: 'htmlFor', type: 'string' }, id: { input: 'id', type: 'string', attribute: true } } }),
};

/**
 * Radix Separator, written as Radix's own `<div>`: radix-ng's separator has no `decorative`, and always sets
 * role="separator" and aria-orientation, where Radix gives a decorative separator role="none" and sets aria-orientation
 * only when vertical. Radix: data-orientation is the orientation (horizontal by default); decorative: role="none";
 * otherwise role="separator", with aria-orientation="vertical" when vertical. The element's own attributes win.
 */
const separator: NgPackageMap = {
  Root: plainPart('div', { orientation: ['horizontal', 'vertical'], decorative: 'boolean' }, (get) => {
    // (each call of get gives a fresh copy of the value)
    const orientation = (): t.Expression => {
      const o = get('orientation');
      return o ? t.logicalExpression('??', o, t.stringLiteral('horizontal')) : t.stringLiteral('horizontal');
    };
    const vertical = t.conditionalExpression(t.binaryExpression('===', orientation(), t.stringLiteral('vertical')), t.stringLiteral('vertical'), t.identifier('undefined'));
    const decorative = get('decorative');
    return {
      'data-orientation': orientation(),
      role: decorative ? t.conditionalExpression(decorative, t.stringLiteral('none'), t.stringLiteral('separator')) : t.stringLiteral('separator'),
      'aria-orientation': decorative ? t.conditionalExpression(get('decorative') ?? decorative, t.identifier('undefined'), vertical) : vertical,
    };
  }),
};

/**
 * Radix Switch → radix-ng's `RdxSwitchRoot` on Radix's `<button>` (role="switch", type="button"), with `RdxSwitchThumb` on
 * its `<span>`. Radix's controlled `checked` is radix-ng's `controlledChecked` (shown while given; radix-ng's own `checked`
 * is a model it writes itself, which a parent that refuses a change could not hold); `defaultChecked` is read once.
 * Radix's `onCheckedChange(checked)` is radix-ng's `onCheckedChange`, which emits `{ checked, eventDetails }` on every
 * accepted press, controlled or not (its `checkedChange` would emit only while uncontrolled). Both set aria-checked,
 * data-disabled and the button's disabled; Radix's data-state (checked / unchecked) is added from `checkedState()`, on
 * the Thumb from its Root's. radix-ng also sets data-checked / data-unchecked on both, and an id on the button.
 */
/** The attributes radix-ng's switch root binds from inputs of the same name (its id, aria-label, aria-labelledby, aria-describedby). */
const SWITCH_ATTRIBUTES: Record<string, NgProp> = {
  id: { input: 'id', type: 'string', attribute: true },
  'aria-label': { input: 'aria-label', type: 'string', attribute: true },
  'aria-labelledby': { input: 'aria-labelledby', type: 'string', attribute: true },
  'aria-describedby': { input: 'aria-describedby', type: 'string', attribute: true },
};

const switchParts: NgPackageMap = {
  Root: ngPart(
    'button',
    { name: 'RdxSwitchRoot', attribute: 'rdxSwitchRoot', exportAs: 'rdxSwitchRoot', from: '@radix-ng/primitives/switch' },
    {
      inputs: { checked: { input: 'controlledChecked', type: 'boolean' }, defaultChecked: { input: 'defaultChecked', type: 'boolean' }, disabled: { input: 'disabled', type: 'boolean' }, required: { input: 'required', type: 'boolean' }, ...SWITCH_ATTRIBUTES },
      outputs: { onCheckedChange: { output: 'onCheckedChange', payload: 'boolean', pick: 'checked' } },
      state: { 'data-state': "$.checkedState() ? 'checked' : 'unchecked'" },
      extraAttributes: ['data-checked', 'data-unchecked'],
      // (measured: tests/fixtures/radix/dom-differences-angular.json, Switch)
      differs:
        'radix-ng puts a native checkbox input (aria-hidden, tabindex -1, checked with the switch) right after the button, where Radix adds one only inside a form: a selector for the button\'s next sibling (`+`) reaches that input',
    },
  ),
  Thumb: ngPart('span', { name: 'RdxSwitchThumb', attribute: 'rdxSwitchThumb', exportAs: 'rdxSwitchThumb', from: '@radix-ng/primitives/switch' }, { state: { 'data-state': "$.checkedState() ? 'checked' : 'unchecked'" }, stateFrom: 'Root', extraAttributes: ['data-checked', 'data-unchecked'] }),
};

/** Radix Progress's computation of its state, as a module function of the output (see progressAttrs). */
const PROGRESS_STATE: NgHelper = {
  name: 'radixProgress',
  source: (name) =>
    [
      "/** Radix Progress's state for a value and a max, as Radix computes it: a max that is not a number above 0 is 100, a value that is not a number from 0 to max is null (indeterminate). */",
      `function ${name}(value: number | null | undefined, max: number | undefined): { value: number | null; max: number; state: 'indeterminate' | 'loading' | 'complete'; label: string | undefined } {`,
      "  const top = typeof max === 'number' && !Number.isNaN(max) && max > 0 ? max : 100;",
      "  const at = typeof value === 'number' && !Number.isNaN(value) && value >= 0 && value <= top ? value : null;",
      "  return { value: at, max: top, state: at === null ? 'indeterminate' : at === top ? 'complete' : 'loading', label: at === null ? undefined : `${Math.round((at / top) * 100)}%` };",
      '}',
    ].join('\n'),
};

/**
 * Radix Progress's attributes from its props, as Radix computes them: a root or indicator with no value and no max, or a
 * literal max, folds to constants (indeterminate); otherwise each attribute reads Radix's computation, a module function
 * of the output (`radixProgress(value(), max()).state`). `get` gives a fresh copy of a prop's value, or null.
 */
function progressAttrs(get: (prop: string) => t.Expression | null, helper: (h: NgHelper) => string, root: boolean): Record<string, t.Expression> {
  const num = (n: number): t.Expression => t.numericLiteral(n);
  const given = get('value');
  const maxGiven = get('max');
  const noValue = !given || t.isNullLiteral(given) || t.isIdentifier(given, { name: 'undefined' });
  if (noValue && (!maxGiven || t.isNumericLiteral(maxGiven))) {
    const max = num(maxGiven && t.isNumericLiteral(maxGiven) && maxGiven.value > 0 ? maxGiven.value : 100);
    return { ...(root ? { role: t.stringLiteral('progressbar'), 'aria-valuemax': max, 'aria-valuemin': num(0) } : {}), 'data-state': t.stringLiteral('indeterminate'), 'data-max': t.cloneNode(max) };
  }
  const fn = helper(PROGRESS_STATE);
  const read = (member: string): t.Expression => t.memberExpression(t.callExpression(t.identifier(fn), [get('value') ?? t.identifier('undefined'), get('max') ?? t.identifier('undefined')]), t.identifier(member));
  const shown = (): t.Expression => t.logicalExpression('??', read('value'), t.identifier('undefined'));
  return {
    ...(root ? { role: t.stringLiteral('progressbar'), 'aria-valuemax': read('max'), 'aria-valuemin': num(0), 'aria-valuenow': shown(), 'aria-valuetext': read('label') } : {}),
    'data-state': read('state'),
    'data-value': shown(),
    'data-max': read('max'),
  };
}

/**
 * Radix Progress, written as Radix's own two `<div>`s: Radix's progress is stateless (its attributes follow its props),
 * while radix-ng's sets Base UI's attributes (data-complete, data-progressing, a formatted aria-valuetext) and sizes its
 * indicator itself. Root: role="progressbar", aria-valuemin 0, aria-valuemax, aria-valuenow, aria-valuetext ("50%"),
 * data-state (indeterminate / loading / complete), data-value, data-max; the Indicator: data-state, data-value and
 * data-max from its Root's props (it must be inside its Root in the same component). `getValueLabel` is not mapped.
 */
const progress: NgPackageMap = {
  Root: plainPart('div', { value: 'number | null', max: 'number' }, (get, helper) => progressAttrs(get, helper, true)),
  Indicator: plainPart('div', {}, (get, helper) => progressAttrs(get, helper, false), { stateFrom: 'Root' }),
};

/**
 * Radix AspectRatio, written as Radix's own two `<div>`s (radix-ng's sits on one element and sizes it another way): an
 * outer div (position relative, width 100%, padding-bottom 100 / ratio %, data-radix-aspect-ratio-wrapper) around the
 * part's div, which takes the props and fills it (position absolute, inset 0, over any style it is given, as Radix's
 * own style wins). `ratio` defaults to 1 when undefined (written `ratio ?? 1`: Radix's prop type allows no null).
 */
const aspectRatio: NgPackageMap = {
  Root: plainPart('div', { ratio: 'number', style: 'style' }, () => ({}), {
    wrapper: {
      tag: 'div',
      attrs: { 'data-radix-aspect-ratio-wrapper': '' },
      style: (get) => {
        const r = get('ratio');
        // (Radix's default stands for undefined; its type allows no null)
        const ratio = r ? t.logicalExpression('??', r, t.numericLiteral(1)) : t.numericLiteral(1);
        const percent = t.isNumericLiteral(ratio) ? t.stringLiteral(`${100 / ratio.value}%`) : t.binaryExpression('+', t.binaryExpression('/', t.numericLiteral(100), ratio), t.stringLiteral('%'));
        return t.objectExpression([t.objectProperty(t.identifier('position'), t.stringLiteral('relative')), t.objectProperty(t.identifier('width'), t.stringLiteral('100%')), t.objectProperty(t.identifier('paddingBottom'), percent)]);
      },
      innerStyle: (style) => {
        const own = t.objectExpression(['top', 'right', 'bottom', 'left'].reduce((list, side) => [...list, t.objectProperty(t.identifier(side), t.numericLiteral(0))], [t.objectProperty(t.identifier('position'), t.stringLiteral('absolute'))]));
        return style ? t.callExpression(t.memberExpression(t.identifier('Object'), t.identifier('assign')), [t.objectExpression([]), style, own]) : own;
      },
    },
  }),
};

/**
 * Radix ToggleGroup's `value` or `defaultValue` as radix-ng's list: type="multiple" takes Radix's list as it is; a single
 * group's string is a list of it, or an empty list for '' (Radix: nothing pressed); undefined stays undefined (Radix:
 * uncontrolled), written only where React's types say the value may be undefined.
 */
function valueList(value: t.Expression, ctx: NgAdaptContext): t.Expression {
  if (ctx.literal('type') === 'multiple') return value;
  if (t.isStringLiteral(value)) return t.arrayExpression(value.value ? [value] : []);
  // (the value node appears more than once: the printer copies the whole expression, its names resolved, before writing)
  const list = t.conditionalExpression(value, t.arrayExpression([value]), t.arrayExpression([]));
  return ctx.mayBeUndefined(value) ? t.conditionalExpression(t.binaryExpression('===', value, t.identifier('undefined')), t.identifier('undefined'), list) : list;
}

/**
 * Radix ToggleGroup → radix-ng's `RdxToggleGroup` on Radix's `<div role="group">`, its Item → `RdxToggle` on Radix's
 * `<button>`, which finds its group through Angular's injector. Radix's `type` is radix-ng's `multiple` (written as a
 * literal: the value shapes follow it); Radix's single `value` (a string) is radix-ng's `controlledValue` (a list, see
 * valueList), and `onValueChange` emits `{ value: string[] }`, of which Radix's argument is the list (multiple) or its
 * first item, '' when none (single). `loop` is `loopFocus`. Both groups move focus among the items with the arrow keys
 * (roving tabindex) and press with Space and Enter. Radix's data-state (on / off) on an item is added from its toggle's
 * `pressed()`. radix-ng also sets data-pressed on an item.
 */
const toggleGroup: NgPackageMap = {
  Root: ngPart(
    'div',
    { name: 'RdxToggleGroup', attribute: 'rdxToggleGroup', exportAs: 'rdxToggleGroup', from: '@radix-ng/primitives/toggle-group' },
    {
      inputs: {
        type: { input: 'multiple', type: ['single', 'multiple'], literal: true, adapt: (_, ctx) => t.booleanLiteral(ctx.literal('type') === 'multiple') },
        value: { input: 'controlledValue', type: 'string', adapt: valueList },
        defaultValue: { input: 'defaultValue', type: 'string', adapt: valueList },
        disabled: { input: 'disabled', type: 'boolean' },
        orientation: { input: 'orientation', type: ['horizontal', 'vertical'] },
        dir: { input: 'dir', type: ['ltr', 'rtl'] },
        loop: { input: 'loopFocus', type: 'boolean' },
      },
      outputs: { onValueChange: { output: 'onValueChange', payload: 'string | string[]', pick: 'value', emits: 'string[]', event: (ctx) => (ctx.literal('type') === 'multiple' ? '$event.value' : "($event.value[0] ?? '')") } },
      differencesAt: toggleGroupDifferences,
      // Radix writes the group's direction on it (dir="ltr" by default, a DirectionProvider's above it); radix-ng reads
      // it the same way (its `dir()`) but writes no attribute
      state: { dir: '$.dir()' },
    },
  ),
  Item: ngPart(
    'button',
    { name: 'RdxToggle', attribute: 'rdxToggle', exportAs: 'rdxToggle', from: '@radix-ng/primitives/toggle' },
    {
      inputs: { value: { input: 'value', type: 'string' }, disabled: { input: 'disabled', type: 'boolean' } },
      state: { 'data-state': "$.pressed() ? 'on' : 'off'" },
      extraAttributes: ['data-pressed'],
      within: 'Root',
    },
  ),
};

/**
 * What radix-ng's ToggleGroup does differently from Radix's for the props an element gives (`literal`): said as
 * radix-behaviour warnings where the group is written.
 */
function toggleGroupDifferences({ literal, given }: NgWrittenContext): string[] {
  const out: string[] = [];
  if (literal('type') !== 'multiple')
    out.push("a single-selection group's items are radios in Radix (role=\"radio\" with aria-checked); radix-ng renders them as toggle buttons (aria-pressed), so a screen reader announces them as buttons");
  if (!given('orientation'))
    out.push("with no orientation Radix moves focus between the items with all four arrow keys; radix-ng's group is horizontal by default, so ArrowUp and ArrowDown do not move focus");
  return out;
}

/** Radix Accordion's open state of an item (`$`: radix-ng's item directive), as Radix's data-state. */
const ITEM_STATE = "$.open() ? 'open' : 'closed'";
const accordionItem: NgDirective = { name: 'RdxAccordionItemDirective', attribute: 'rdxAccordionItem', exportAs: 'rdxAccordionItem', from: '@radix-ng/primitives/accordion' };

/**
 * Radix Accordion → radix-ng's accordion directives on Radix's elements: Root `<div rdxAccordionRoot>`, Item `<div
 * rdxAccordionItem>`, Header `<h3 rdxAccordionHeader>`, Trigger `<button rdxAccordionTrigger>`, Content `<div
 * rdxAccordionPanel>` inside `<ng-template rdxAccordionPanelPresence>`, which mounts it only while its item is open, as
 * Radix's Presence does. Each part below the Root finds its Root and Item through the injector. Radix's `type` is
 * radix-ng's `multiple` (a literal), Radix's single value a list of one (see valueList). Radix's data-state (open /
 * closed) on Item, Header, Trigger and Content is read from the item's `open()`; Radix's
 * `--radix-accordion-content-height` on the Content is radix-ng's own measured `--accordion-panel-height`. radix-ng sets
 * data-open / data-closed instead of data-state. `onValueChange` is not mapped (radix-ng emits `unknown[]`, which a
 * typed callback cannot take without a cast).
 */
const accordion: NgPackageMap = {
  Root: ngPart(
    'div',
    { name: 'RdxAccordionRootDirective', attribute: 'rdxAccordionRoot', exportAs: 'rdxAccordionRoot', from: '@radix-ng/primitives/accordion' },
    {
      inputs: {
        type: { input: 'multiple', type: ['single', 'multiple'], literal: true, adapt: (_, ctx) => t.booleanLiteral(ctx.literal('type') === 'multiple') },
        value: { input: 'value', type: 'string', adapt: valueList },
        defaultValue: { input: 'defaultValue', type: 'string', adapt: valueList },
        disabled: { input: 'disabled', type: 'boolean' },
        orientation: { input: 'orientation', type: ['horizontal', 'vertical'] },
      },
      drops: { collapsible: "radix-ng's single accordion always lets its open item close, which is Radix's collapsible (where it is not given, a warning says so)" },
      differencesAt: accordionDifferences,
    },
  ),
  Item: ngPart('div', accordionItem, { inputs: { value: { input: 'value', type: 'string' }, disabled: { input: 'disabled', type: 'boolean' } }, state: { 'data-state': ITEM_STATE }, within: 'Root', extraAttributes: ['data-open', 'data-closed'] }),
  Header: ngPart('h3', { name: 'RdxAccordionHeaderDirective', attribute: 'rdxAccordionHeader', exportAs: '', from: '@radix-ng/primitives/accordion' }, { state: { 'data-state': ITEM_STATE }, stateFrom: 'Item', within: 'Item' }),
  Trigger: ngPart('button', { name: 'RdxAccordionTriggerDirective', attribute: 'rdxAccordionTrigger', exportAs: '', from: '@radix-ng/primitives/accordion' }, { state: { 'data-state': ITEM_STATE }, stateFrom: 'Item', within: 'Item' }),
  Content: ngPart('div', { name: 'RdxAccordionPanelDirective', attribute: 'rdxAccordionPanel', exportAs: '', from: '@radix-ng/primitives/accordion' }, {
    state: { 'data-state': ITEM_STATE, 'style.--radix-accordion-content-height': "'var(--accordion-panel-height)'" },
    stateFrom: 'Item',
    within: 'Item',
    presence: { name: 'RdxAccordionPanelPresenceDirective', attribute: 'rdxAccordionPanelPresence', from: '@radix-ng/primitives/accordion' },
  }),
};

/**
 * What radix-ng's Accordion does differently from Radix's for the props an element gives: said as radix-behaviour
 * warnings where the accordion is written.
 */
function accordionDifferences({ literal, isTrue }: NgWrittenContext): string[] {
  const out: string[] = [];
  if (literal('type') !== 'multiple' && !isTrue('collapsible'))
    out.push("Radix keeps a single accordion's open item open when its trigger is pressed again (it is not collapsible); radix-ng's closes it");
  return out;
}

/**
 * Radix RadioGroup → radix-ng's radio directives on Radix's elements: Root `<div rdxRadioRoot role="radiogroup">`, Item
 * `<button rdxRadioItem role="radio">` (finds its Root through the injector), Indicator `<span rdxRadioIndicator>`
 * inside `<ng-template rdxRadioIndicatorPresence>`, mounted only while its item is checked, as Radix's Presence does.
 * Radix's controlled `value` is radix-ng's `controlledValue`; `onValueChange` emits `{ value }`, Radix's argument. The
 * items move focus and check with the arrow keys in both. Radix's data-state (checked / unchecked) on Item and
 * Indicator is read from the item's `checkedState()`. radix-ng binds id and the aria label references from inputs of
 * those names (mapped, so a caller's own reach them).
 */
const radioItemState = "$.checkedState() ? 'checked' : 'unchecked'";
const RADIO_ATTRIBUTES: Record<string, NgProp> = {
  id: { input: 'id', type: 'string', attribute: true },
  'aria-labelledby': { input: 'aria-labelledby', type: 'string', attribute: true },
  'aria-describedby': { input: 'aria-describedby', type: 'string', attribute: true },
};
const radioGroup: NgPackageMap = {
  Root: ngPart(
    'div',
    { name: 'RdxRadioGroupDirective', attribute: 'rdxRadioRoot', exportAs: 'rdxRadioRoot', from: '@radix-ng/primitives/radio' },
    {
      inputs: {
        value: { input: 'controlledValue', type: 'string' },
        defaultValue: { input: 'defaultValue', type: 'string' },
        disabled: { input: 'disabled', type: 'boolean' },
        required: { input: 'required', type: 'boolean' },
        name: { input: 'name', type: 'string' },
        ...RADIO_ATTRIBUTES,
      },
      outputs: { onValueChange: { output: 'onValueChange', payload: 'string', pick: 'value' } },
    },
  ),
  Item: ngPart(
    'button',
    { name: 'RdxRadioItemDirective', attribute: 'rdxRadioItem', exportAs: 'rdxRadioItem', from: '@radix-ng/primitives/radio' },
    { inputs: { value: { input: 'value', type: 'string' }, disabled: { input: 'disabled', type: 'boolean' }, required: { input: 'required', type: 'boolean' }, ...RADIO_ATTRIBUTES }, state: { 'data-state': radioItemState }, within: 'Root' },
  ),
  Indicator: ngPart('span', { name: 'RdxRadioIndicatorDirective', attribute: 'rdxRadioIndicator', exportAs: 'rdxRadioIndicator', from: '@radix-ng/primitives/radio' }, {
    state: { 'data-state': radioItemState },
    stateFrom: 'Item',
    within: 'Item',
    presence: { name: 'RdxRadioIndicatorPresenceDirective', attribute: 'rdxRadioIndicatorPresence', from: '@radix-ng/primitives/radio' },
  }),
};

/**
 * Radix Collapsible → radix-ng's collapsible directives on Radix's elements: Root `<div rdxCollapsibleRoot>`, Trigger
 * `<button rdxCollapsibleTrigger>` and Content `<div rdxCollapsiblePanel>`, which find their Root through the injector.
 * radix-ng's `open` is a model it writes itself on a press; Radix's controlled `open` holds the parent's value, so where
 * a caller gives `open` the output cancels radix-ng's own write (`$event.eventDetails.cancel()`, radix-ng's API for
 * it) and the panel follows the parent's binding only, as in Radix. `onOpenChange` emits `{ open }`, Radix's argument.
 * Radix's data-state (open / closed) on all three is read from the root's `open()`; Radix's
 * `--radix-collapsible-content-height` is radix-ng's measured `--collapsible-panel-height`.
 */
const collapsibleState = "$.open() ? 'open' : 'closed'";
const collapsibleRoot: NgDirective = { name: 'RdxCollapsibleRootDirective', attribute: 'rdxCollapsibleRoot', exportAs: 'rdxCollapsibleRoot', from: '@radix-ng/primitives/collapsible' };
const collapsible: NgPackageMap = {
  Root: ngPart('div', collapsibleRoot, {
    inputs: { open: { input: 'open', type: 'boolean' }, defaultOpen: { input: 'defaultOpen', type: 'boolean' }, disabled: { input: 'disabled', type: 'boolean' } },
    outputs: { onOpenChange: { output: 'onOpenChange', payload: 'boolean', pick: 'open', controlledBy: 'open', cancel: '$event.eventDetails.cancel()' } },
    state: { 'data-state': collapsibleState },
  }),
  Trigger: ngPart('button', { name: 'RdxCollapsibleTriggerDirective', attribute: 'rdxCollapsibleTrigger', exportAs: '', from: '@radix-ng/primitives/collapsible' }, { state: { 'data-state': collapsibleState }, stateFrom: 'Root', within: 'Root' }),
  Content: ngPart('div', { name: 'RdxCollapsiblePanelDirective', attribute: 'rdxCollapsiblePanel', exportAs: '', from: '@radix-ng/primitives/collapsible' }, {
    state: { 'data-state': collapsibleState, 'style.--radix-collapsible-content-height': "'var(--collapsible-panel-height)'" },
    stateFrom: 'Root',
    within: 'Root',
    differs:
      "Radix removes a closed content from the page (what is inside starts again when it opens); radix-ng keeps it in the page, hidden, so what is inside keeps its state while closed",
  }),
};

/**
 * Radix Checkbox → radix-ng's `RdxCheckboxRootDirective` (the state) with `RdxCheckboxButtonDirective` (role="checkbox",
 * aria-checked, the press and Space) on Radix's `<button>`, and the Indicator `<span rdxCheckboxIndicator>` inside
 * `<ng-template rdxCheckboxIndicatorPresence>`, mounted only while checked or indeterminate, as Radix's Presence does.
 * Radix's `checked` (`boolean | 'indeterminate'`) is radix-ng's `controlledChecked` (true only for true) and, where the
 * value may be 'indeterminate', its `indeterminate`; `onCheckedChange` emits `{ checked }`, a boolean, as Radix calls
 * it on a press. Radix's data-state is radix-ng's `state()` (checked / unchecked / indeterminate, Radix's own words).
 * The root directive has no exportAs: the part converts only as the root of a component in the host form, which
 * injects it (shadcn's Checkbox is one).
 */
const checkboxRoot: NgDirective = { name: 'RdxCheckboxRootDirective', attribute: 'rdxCheckboxRoot', exportAs: '', from: '@radix-ng/primitives/checkbox' };
const checkboxButton: NgDirective = { name: 'RdxCheckboxButtonDirective', attribute: 'rdxCheckboxButton', exportAs: '', from: '@radix-ng/primitives/checkbox' };
const notIndeterminate = (value: t.Expression, ctx: NgAdaptContext): t.Expression => {
  if (!ctx.mayBeText(value, 'indeterminate')) return value;
  const on = t.binaryExpression('===', value, t.booleanLiteral(true));
  return ctx.mayBeUndefined(value) ? t.conditionalExpression(t.binaryExpression('===', value, t.identifier('undefined')), t.identifier('undefined'), on) : on;
};
const checkbox: NgPackageMap = {
  Root: ngPart('button', checkboxRoot, {
    inputs: {
      checked: {
        input: 'controlledChecked',
        type: 'boolean | indeterminate',
        adapt: notIndeterminate,
        extra: { input: 'indeterminate', adapt: (value, ctx) => (ctx.mayBeText(value, 'indeterminate') ? t.binaryExpression('===', value, t.stringLiteral('indeterminate')) : null) },
      },
      defaultChecked: { input: 'defaultChecked', type: 'boolean' },
      disabled: { input: 'disabled', type: 'boolean' },
      required: { input: 'required', type: 'boolean' },
      name: { input: 'name', type: 'string' },
      id: { input: 'id', type: 'string', attribute: true, on: checkboxButton.name },
      'aria-label': { input: 'aria-label', type: 'string', attribute: true, on: checkboxButton.name },
      'aria-labelledby': { input: 'aria-labelledby', type: 'string', attribute: true, on: checkboxButton.name },
      'aria-describedby': { input: 'aria-describedby', type: 'string', attribute: true, on: checkboxButton.name },
    },
    outputs: { onCheckedChange: { output: 'onCheckedChange', payload: 'boolean | indeterminate', pick: 'checked', emits: 'boolean' } },
    state: { 'data-state': '$.state()' },
    also: [checkboxButton],
    hostOnly: "radix-ng's checkbox root has no exportAs, so a template cannot read its state for Radix's data-state; it converts as the root of a component (the host form), whose class injects it",
    extraAttributes: ['data-checked', 'data-unchecked', 'data-indeterminate'],
    // (measured: tests/fixtures/radix/dom-differences-angular.json, Checkbox)
    differs:
      "radix-ng puts a native checkbox input (aria-hidden, tabindex -1, checked with the button) beside the button, where Radix adds one only inside a form: a selector for the button's next sibling (`+`) reaches that input",
  }),
  Indicator: ngPart('span', { name: 'RdxCheckboxIndicatorDirective', attribute: 'rdxCheckboxIndicator', exportAs: '', from: '@radix-ng/primitives/checkbox' }, {
    state: { 'data-state': '$.state()' },
    stateFrom: 'Root',
    within: 'Root',
    presence: { name: 'RdxCheckboxIndicatorPresenceDirective', attribute: 'rdxCheckboxIndicatorPresence', from: '@radix-ng/primitives/checkbox' },
  }),
};

/**
 * Radix Avatar → radix-ng's avatar directives on Radix's elements: Root `<span rdxAvatarRoot>`, Image `<img
 * rdxAvatarImage>` (radix-ng loads the src itself and binds the img's src from its input), Fallback `<span
 * rdxAvatarFallback>` (shown until the image has loaded, after `delayMs`). Both find their Root through the injector.
 * Radix mounts the img only once loaded and unmounts the fallback then; radix-ng keeps both in the page and hides the
 * one not shown (`display: none`): said as a warning.
 */
const avatar: NgPackageMap = {
  Root: ngPart('span', { name: 'RdxAvatarRootDirective', attribute: 'rdxAvatarRoot', exportAs: 'rdxAvatarRoot', from: '@radix-ng/primitives/avatar' }),
  Image: ngPart('img', { name: 'RdxAvatarImageDirective', attribute: 'rdxAvatarImage', exportAs: 'rdxAvatarImage', from: '@radix-ng/primitives/avatar' }, {
    inputs: { src: { input: 'src', type: 'string', attribute: true } },
    outputs: { onLoadingStatusChange: { output: 'onLoadingStatusChange', payload: ['idle', 'loading', 'loaded', 'error'] } },
    within: 'Root',
    differs: "Radix puts the img in the page only once it has loaded; radix-ng keeps it there, hidden (display: none), until then, so a selector that counts or reaches the root's children (`:empty`, `+`, `first:`) sees it",
  }),
  Fallback: ngPart('span', { name: 'RdxAvatarFallbackDirective', attribute: 'rdxAvatarFallback', exportAs: 'rdxAvatarFallback', from: '@radix-ng/primitives/avatar' }, {
    inputs: { delayMs: { input: 'delayMs', type: 'number' } },
    within: 'Root',
    differs: "Radix removes the fallback once the image has loaded; radix-ng keeps it in the page, hidden (display: none)",
  }),
};

/**
 * Radix Direction's Provider (no element of its own) → radix-ng's `RdxDirectionProvider` on an `<ng-container>` (no
 * element either), whose `dir` every radix-ng part below it reads through the injector, as Radix's parts read the
 * provider's. Children a component projects (`{children}` in the provider) are declared in its caller's template and
 * do not see a provider inside the component's own: refused there (see projectsChildren in prepare.ts).
 */
const direction: NgPackageMap = {
  Provider: ngPart('ng-container', { name: 'RdxDirectionProvider', attribute: 'rdxDirectionProvider', exportAs: 'rdxDirectionProvider', from: '@radix-ng/primitives/direction-provider' }, { inputs: { dir: { input: 'dir', type: ['ltr', 'rtl'] } }, providesToChildren: true }),
};

/**
 * Radix Dialog → radix-ng's dialog directives: Root (no element in Radix) `<ng-container rdxDialogRoot>`, or the host
 * directive of a wrapper's `display: contents` host (HostForm.contents), where the parts its callers write inside it
 * find it; Trigger `<button rdxDialogTrigger>`; Portal (no element) `<ng-template rdxDialogPortal>`, which mounts its
 * content in the body while open; Overlay `<div rdxDialogBackdrop>`; Content `<div rdxDialogPopup>` (role="dialog",
 * the focus trap, Escape and outside press); Title `<h2 rdxDialogTitle>`, Description `<p rdxDialogDescription>`, Close
 * `<button rdxDialogClose>`. Radix's controlled `open` is radix-ng's `open` input (controlled while given);
 * `onOpenChange` emits `{ open }`. Radix's data-state (open / closed) is read from the root's `open()`.
 */
const dialogRoot: NgDirective = { name: 'RdxDialogRoot', attribute: 'rdxDialogRoot', exportAs: 'rdxDialogRoot', from: '@radix-ng/primitives/dialog' };
const dialogState = "$.open() ? 'open' : 'closed'";
/**
 * Radix's Portal props (read from react-dialog's DialogPortal: it takes forceMount, container and children and passes
 * nothing else on): radix-ng's portal has `keepMounted` and `container` inputs, whose behaviour against Radix's is not
 * proven, so both are refused where given.
 */
const PORTAL_REFUSED: Record<string, string> = {
  forceMount: "Radix's forceMount keeps the content mounted while closed; radix-ng's portal has keepMounted, whose behaviour against it is not proven",
  container: "Radix's container moves the content into the given element; radix-ng's portal has a container input, whose behaviour against it is not proven",
};

const dialogPart = (tag: string, name: string, attribute: string, state: boolean): NgPartMap =>
  ngPart(tag, { name, attribute, exportAs: attribute, from: '@radix-ng/primitives/dialog' }, state ? { state: { 'data-state': dialogState }, stateFrom: 'Root', within: 'Root' } : { within: 'Root' });
const dialog: NgPackageMap = {
  Root: ngPart('ng-container', dialogRoot, {
    inputs: { open: { input: 'open', type: 'boolean' }, defaultOpen: { input: 'defaultOpen', type: 'boolean' }, modal: { input: 'modal', type: 'boolean' } },
    outputs: { onOpenChange: { output: 'onOpenChange', payload: 'boolean', pick: 'open' } },
  }),
  Trigger: dialogPart('button', 'RdxDialogTrigger', 'rdxDialogTrigger', true),
  Portal: { ...dialogPart('ng-template', 'RdxDialogPortal', 'rdxDialogPortal', false), refusedProps: PORTAL_REFUSED },
  // (measured: tests/fixtures/radix/dom-differences-angular.json, DialogPlain)
  Overlay: { ...dialogPart('div', 'RdxDialogBackdrop', 'rdxDialogBackdrop', true), differs: "radix-ng gives the overlay role=\"presentation\", where Radix's has no role" },
  Content: dialogPart('div', 'RdxDialogPopup', 'rdxDialogPopup', true),
  Title: dialogPart('h2', 'RdxDialogTitle', 'rdxDialogTitle', false),
  Description: dialogPart('p', 'RdxDialogDescription', 'rdxDialogDescription', false),
  Close: dialogPart('button', 'RdxDialogClose', 'rdxDialogClose', false),
};

/**
 * Radix Popover → radix-ng's popover directives: Root (no element) `<ng-container rdxPopoverRoot>` or a wrapper's
 * contents host; Trigger `<button rdxPopoverTrigger>`; Portal (no element) `<ng-template rdxPopoverPortal>`; Content
 * as radix-ng's two elements, as Radix's popper renders two: the positioned `<div rdxPopoverPositioner>` (Radix's
 * wrapper; it takes side, sideOffset, align, alignOffset, avoidCollisions, collisionPadding, sticky,
 * hideWhenDetached) around `<div rdxPopoverPopup>` (the content: data-side, data-align, the focus handling, Escape and
 * outside press); Anchor is Radix's own `<div>` (radix-ng has none, said); Close `<button rdxPopoverClose>`. radix-ng's `open`
 * is a model it writes itself: where a caller gives Radix's controlled `open`, the output cancels that write
 * (`$event.eventDetails.cancel()`). Radix's data-state (open / closed) on Trigger and Content is read from the root's
 * `open()`; radix-ng also writes Radix's `--radix-popover-content-transform-origin` and friends.
 */
const popoverRoot: NgDirective = { name: 'RdxPopoverRoot', attribute: 'rdxPopoverRoot', exportAs: 'rdxPopoverRoot', from: '@radix-ng/primitives/popover' };
const popoverState = "$.open() ? 'open' : 'closed'";
const popover: NgPackageMap = {
  Root: ngPart('ng-container', popoverRoot, {
    inputs: { open: { input: 'open', type: 'boolean' }, defaultOpen: { input: 'defaultOpen', type: 'boolean' }, modal: { input: 'modal', type: 'boolean' } },
    outputs: { onOpenChange: { output: 'onOpenChange', payload: 'boolean', pick: 'open', controlledBy: 'open', cancel: '$event.eventDetails.cancel()' } },
  }),
  Trigger: ngPart('button', { name: 'RdxPopoverTrigger', attribute: 'rdxPopoverTrigger', exportAs: '', from: '@radix-ng/primitives/popover' }, { state: { 'data-state': popoverState }, stateFrom: 'Root', within: 'Root' }),
  Portal: ngPart('ng-template', { name: 'RdxPopoverPortal', attribute: 'rdxPopoverPortal', exportAs: 'rdxPopoverPortal', from: '@radix-ng/primitives/popover' }, { within: 'Root', refusedProps: PORTAL_REFUSED }),
  Content: ngPart('div', { name: 'RdxPopoverPopup', attribute: 'rdxPopoverPopup', exportAs: '', from: '@radix-ng/primitives/popover' }, {
    state: { 'data-state': popoverState },
    stateFrom: 'Root',
    within: 'Root',
    outer: {
      tag: 'div',
      directive: { name: 'RdxPopoverPositioner', attribute: 'rdxPopoverPositioner', exportAs: '', from: '@radix-ng/primitives/popover' },
      inputs: {
        side: { input: 'side', type: ['top', 'right', 'bottom', 'left'] },
        sideOffset: { input: 'sideOffset', type: 'number' },
        align: { input: 'align', type: ['start', 'center', 'end'] },
        alignOffset: { input: 'alignOffset', type: 'number' },
        sticky: { input: 'sticky', type: ['partial', 'always'] },
        hideWhenDetached: { input: 'hideWhenDetached', type: 'boolean' },
      },
    },
    // (radix-ng's avoidCollisions reads undefined as false and its collisionPadding takes no undefined: a wrapper that
    // passes its rest props on would set them where the caller gave nothing)
    refusedProps: {
      avoidCollisions: "radix-ng's positioner reads an unset avoidCollisions as false (Radix: true), so a wrapper passing it on through its rest props would turn collision avoidance off where its caller gave nothing",
      collisionPadding: "radix-ng's positioner takes no undefined collisionPadding, so a wrapper could not pass it on through its rest props",
    },
  }),
  Close: ngPart('button', { name: 'RdxPopoverClose', attribute: 'rdxPopoverClose', exportAs: '', from: '@radix-ng/primitives/popover' }, { within: 'Root' }),
  // radix-ng's popover has no anchor part (its positioner takes an `anchor` element as an input): the Anchor is
  // Radix's own `<div>`, and the content keeps to its trigger
  Anchor: {
    ...plainPart('div', {}, () => ({})),
    differs: "radix-ng's popover has no anchor part: the content is positioned against its trigger, where Radix positions it against this anchor",
  },
};

/**
 * M3: Radix Slider → morph's own slider core (cores/slider.ts), directives on Radix's elements: Root `<span
 * morphSliderRoot>` holds the values (Radix's props as inputs, onValueChange / onValueCommit as outputs), its keys and
 * pointer; Track and Range on their `<span>`s; each Thumb `<span role="slider" morphSliderThumb>` inside the positioning
 * `<span morphSliderThumbPlace>` Radix renders around it. Each sets Radix's attributes and styles itself, so nothing is
 * read from a template reference. `name` and `form` (Radix's hidden form inputs) are not mapped, nor a
 * DirectionProvider's dir: the slider follows its own `dir`, else ltr (said where a file renders both).
 */
const sliderFrom = 'morph:slider';
const slider: NgPackageMap = {
  Root: ngPart('span', { name: 'MorphSliderRoot', attribute: 'morphSliderRoot', exportAs: 'morphSliderRoot', from: sliderFrom }, {
    inputs: {
      value: { input: 'value', type: 'number[]' },
      defaultValue: { input: 'defaultValue', type: 'number[]' },
      min: { input: 'min', type: 'number' },
      max: { input: 'max', type: 'number' },
      step: { input: 'step', type: 'number' },
      orientation: { input: 'orientation', type: ['horizontal', 'vertical'] },
      disabled: { input: 'disabled', type: 'boolean' },
      minStepsBetweenThumbs: { input: 'minStepsBetweenThumbs', type: 'number' },
      inverted: { input: 'inverted', type: 'boolean' },
      dir: { input: 'dir', type: ['ltr', 'rtl'] },
    },
    outputs: { onValueChange: { output: 'onValueChange', payload: 'number[]' }, onValueCommit: { output: 'onValueCommit', payload: 'number[]' } },
  }),
  Track: ngPart('span', { name: 'MorphSliderTrack', attribute: 'morphSliderTrack', exportAs: '', from: sliderFrom }, { within: 'Root' }),
  Range: ngPart('span', { name: 'MorphSliderRange', attribute: 'morphSliderRange', exportAs: '', from: sliderFrom }, { within: 'Root' }),
  Thumb: ngPart('span', { name: 'MorphSliderThumb', attribute: 'morphSliderThumb', exportAs: '', from: sliderFrom }, {
    within: 'Root',
    // (the thumb names itself from its aria-label, else Radix's label for its index)
    inputs: { 'aria-label': { input: 'aria-label', type: 'string', attribute: true } },
    outer: { tag: 'span', directive: { name: 'MorphSliderThumbPlace', attribute: 'morphSliderThumbPlace', exportAs: '', from: sliderFrom }, inputs: {} },
  }),
};

/**
 * M3: Radix AlertDialog → morph's own alert-dialog core (cores/alert-dialog.ts): Root on an `<ng-container>` (or a
 * wrapper's contents host), Portal the structural directive of an `<ng-template>`, Trigger / Action / Cancel on
 * `<button>`s, Overlay and Content on `<div>`s, Title on an `<h2>`, Description on a `<p>`. Each part sets Radix's
 * attributes itself; the Content's Radix callbacks (onOpenAutoFocus, onCloseAutoFocus, onEscapeKeyDown) and the
 * Portal's forceMount and container are not mapped (refused where given).
 */
const alertDialogFrom = 'morph:alert-dialog';
const alertPart = (tag: string, name: string): NgPartMap => ngPart(tag, { name: `MorphAlertDialog${name}`, attribute: `morphAlertDialog${name}`, exportAs: '', from: alertDialogFrom }, { within: 'Root' });
const alertDialog: NgPackageMap = {
  Root: ngPart('ng-container', { name: 'MorphAlertDialogRoot', attribute: 'morphAlertDialogRoot', exportAs: 'morphAlertDialogRoot', from: alertDialogFrom }, {
    inputs: { open: { input: 'open', type: 'boolean' }, defaultOpen: { input: 'defaultOpen', type: 'boolean' } },
    outputs: { onOpenChange: { output: 'onOpenChange', payload: 'boolean' } },
  }),
  Trigger: alertPart('button', 'Trigger'),
  Portal: { ...alertPart('ng-template', 'Portal'), refusedProps: { forceMount: "Radix's forceMount keeps the parts mounted while closed; morph's Angular portal does not take it", container: "Radix's container moves the parts into the given element; morph's Angular portal moves them into the body only" } },
  Overlay: alertPart('div', 'Overlay'),
  Content: alertPart('div', 'Content'),
  Title: alertPart('h2', 'Title'),
  Description: alertPart('p', 'Description'),
  Action: alertPart('button', 'Action'),
  Cancel: alertPart('button', 'Cancel'),
};

/** Every Radix package Angular maps, by its kebab-case name. */
export const NG_RADIX: Readonly<Record<string, NgPackageMap>> = {
  accordion,
  popover,
  dialog,
  direction,
  avatar,
  checkbox,
  collapsible,
  'radio-group': radioGroup,
  'toggle-group': toggleGroup,
  switch: switchParts,
  progress,
  'aspect-ratio': aspectRatio,
  toggle,
  label,
  separator,
  slider,
  'alert-dialog': alertDialog,
};
