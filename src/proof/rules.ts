/** what a rule is about; `value` rules only rewrite an expression, the others rest on what a framework or browser does */
type About = 'value' | 'run' | 'view' | 'framework' | 'names';

export interface Rule {
  about: About;
  /** why the two sides are the same, from the language, the browser or the framework's documentation */
  why: string;
  /** where it applies, and what looks like it and is not */
  where: string;
}

/**
 * Every step by which the checker calls two different pieces of code the same. An obligation lists the ones it used. A
 * rule that is not here cannot be used: the engine names rules by these keys.
 */
export const RULES = {
  // ---- values ----
  'constants-worked-out': { about: 'value', why: 'An operator on two constants always gives the same constant.', where: 'Constants only; an unknown operand is left as it is.' },
  'text-is-glued': { about: 'value', why: 'A template string, String(x) and + with a string on one side all join texts.', where: 'Only when one side of + is known to be text: a + b + "x" adds a and b first.' },
  'and-or-as-choice': { about: 'value', why: 'a && b is b when a is truthy and a when it is not; || and ?? likewise.', where: 'Everywhere; the value kept is the operand itself, so 0 && b stays 0.' },
  'test-only-asks-truthy': { about: 'value', why: 'A condition only asks whether a value is truthy, so !!x and Boolean(x) ask the same as x.', where: 'In conditions; as a value !!x is true or false and x is not.' },
  'same-either-way': { about: 'value', why: 'A choice whose two sides give the same value gives that value.', where: 'Only when working out the test cannot throw.' },
  'optional-chain-as-choice': { about: 'value', why: 'a?.b is undefined when a is null or undefined, and a.b otherwise; it ends the whole chain.', where: 'a?.b.c still throws when b is missing, a?.b?.c does not.' },
  'equality-has-no-order': { about: 'value', why: 'a === b and b === a give the same answer.', where: '=== and == of two values without effects.' },
  'greater-is-less-turned': { about: 'value', why: 'a > b is b < a, and a >= b is b <= a.', where: 'Not a turned answer: !(a > b) is not a <= b when one of them is not a number.' },
  'typeof-undefined': { about: 'value', why: "typeof x === 'undefined' holds exactly when x is undefined.", where: 'Not for null, whose typeof is object.' },
  'spread-of-a-literal': { about: 'value', why: 'Spreading a list or object written in place gives its items or members.', where: '[...list] of an unknown list stays a copy: it is another list than the one it copies.' },
  'member-of-a-literal': { about: 'value', why: 'A member of an object or list written in place is the value written there.', where: 'Not past a spread that could write the member again.' },
  'taken-apart': { about: 'value', why: 'Destructuring reads the members it names; a default stands in for undefined only.', where: 'null does not take the default.' },
  'known-on-this-path': { about: 'value', why: 'Inside a branch the answer of its condition is known.', where: 'Only for what the condition says: x being truthy does not say what x is.' },
  'case-by-case': { about: 'value', why: 'Two values are the same when they are the same in every case of the conditions they ask.', where: 'All cases must agree.' },
  'own-copy-changed-in-place': { about: 'value', why: 'Changing a list or object nobody else holds yet gives the same as building the changed one.', where: 'Only until the local copy is handed on.' },
  'set-has-what-was-added': { about: 'value', why: 'A set has what was just added to it, has not what was just taken out, and a copy of it has what it has.', where: 'Sets the code makes with `new Set`, and state that holds nothing else by its type. Only for the very value that was added or taken out: whether another one is in it is still a question.' },
  'constant-by-value': { about: 'value', why: 'A constant and the value it was given are the same.', where: 'Constants of the module that nothing changes.' },

  // ---- running code ----
  'a-changed-object-is-one-object': { about: 'run', why: 'A list or object that code changes through a second name, or from another function, is followed as one object: both sides make it alike and then do the same to it in the same order.', where: 'Objects the code makes itself. What one holds after such a change is not worked out, so a side that writes the end result out is not shown to be the same.' },
  'last-write-counts': { about: 'run', why: 'A turn shows only the last value written to each piece of state: React batches the writes of a turn, and Vue, Svelte and Angular update the page after it.', where: 'State nobody else can look at during the turn; a function handed out that reads it is checked at each call.' },
  'nothing-newer-was-read': { about: 'run', why: 'React code sees the state of its render, the other frameworks the state of that moment; the two are the same until the turn writes the state it reads.', where: 'Not after a write of that state, after a wait, or after a call that may write it.' },
  'latest-value-chains': { about: 'run', why: "React's setCount((c) => c + 1) works from the newest value, as count += 1 does elsewhere.", where: 'setCount(count + 1) works from the render value: twice in one turn adds one.' },
  'dispatch-runs-the-reducer': { about: 'run', why: 'dispatch(action) makes the state what the reducer gives for the newest state and the action.', where: 'A reducer that only gives the next state.' },
  'helper-only-works-out': { about: 'run', why: 'A helper that only works something out cannot lead back to the parent or a store, so what the component is given is the same after it.', where: 'Helpers whose file was handed in and whose every call is a function of the language or another such helper; one that calls what it is given is not.' },
  'reducers-only-give': { about: 'run', why: 'React may call a reducer twice for one action and keeps one of the results, so a reducer does nothing but give the next state, wherever it is called.', where: 'The function React uses as a reducer, and no other.' },
  'no-delay-is-zero': { about: 'run', why: 'setTimeout without a delay uses 0.', where: 'setTimeout; setInterval is not touched.' },
  'window-is-global': { about: 'run', why: 'window.setTimeout and setTimeout are the same function.', where: 'Names the browser itself defines.' },
  'for-each-is-a-loop': { about: 'run', why: 'list.forEach(f) runs f for each item in order, as a loop over the list does.', where: 'return inside f goes on with the next item; it does not end the loop.' },
  'one-round-of-a-loop': { about: 'run', why: 'Two loops that start the same and do the same in one round, from any state, do the same altogether.', where: 'What the loop changes counts as unknown at the start of the round.' },
  'same-code': { about: 'run', why: 'The code is the same on both sides once names and types are taken away, and it reads no state that could be newer on one side.', where: 'Used when running the code is more than the checker follows.' },
  'starts-itself-again': { about: 'run', why: 'A callback made by the same code, seeing the same values, does what the one before it did, so a timer that sets the next one is compared once.', where: 'Not when it sees another value than the one before (step(left - 1)); then each round is another function.' },
  'called-in-place': { about: 'run', why: 'Calling a named function does what its code does, so a handler may be written in place or by name.', where: 'With the arguments it is really given: onClick={f} hands f the event, onClick={() => f()} nothing.' },
  'started-last-is-in-place': { about: 'run', why: 'When the last thing a handler or timer does is to start an async function, nothing is left to run beside it, so () => save(a) does what the code of save does.', where: 'Only where nobody looks at the result, and only for the last call: what comes after it runs before the rest of the async function.' },
  'leaf-element-is-target': { about: 'run', why: 'An input, textarea or select holds no other element that an event could hit, so event.currentTarget is event.target.', where: 'Not for a button or a div, whose target can be a child.' },
  'native-event-is-the-event': { about: 'framework', why: "React's event.nativeEvent is the browser event the other frameworks hand over.", where: 'nativeEvent only.' },
  'hook-function-by-itself': { about: 'names', why: 'A function taken out of the object a hook gave is the same function as that member of it.', where: 'Only the object a hook gives; a report that needs it says that its functions do not use this.' },
  'not-cleaned-up-yet': { about: 'framework', why: 'A variable only the cleanup writes tells whether it ran. While it has its first value, nothing the effect runs again for has changed.', where: 'Only behind the question, only for a variable of the effect that the cleanup always writes, and only for values in the dependency list.' },
  'one-at-a-time': { about: 'framework', why: 'A callback that starts itself again and keeps the id where the cleanup clears it is never waiting twice, so the cleanup always stops it.', where: 'Only while nothing else writes the id, starts the callback or calls it; a second one waiting would be lost.' },
  'stopped-before-a-change': { about: 'framework', why: 'A callback the cleanup takes away is gone before a watched value changes, so what it reads of those values is what they were.', where: 'Only values in the dependency list, and only callbacks the cleanup stops.' },

  'made-in-the-newest-render': { about: 'framework', why: 'A function handed to a component or a context is the one of the newest render, and holds the state of that render. Until something writes that state it is also the state of the moment the function is called.', where: 'Not when the receiver can call another function first that writes what this one reads; the report says what is taken for granted of a receiver that is not at hand.' },
  'state-nobody-writes': { about: 'run', why: 'State that nothing writes holds the value it started with for as long as the component lives, like a value worked out once.', where: 'Not when it starts with something that is another value each time (a random id), and not when its setter is handed on.' },
  'function-of-a-hook-is-one': { about: 'framework', why: 'Outside React a hook runs once for each component, so a function it declares is the same one for good, whenever it is taken out of what the hook gives.', where: 'Functions the hook declares, in a file that is at hand. A value taken out once stays what it was, and is another matter.' },
  'ref-of-the-newest-render': { about: 'framework', why: 'A ref that every render puts a value in holds the value of the newest render for all code that runs after it.', where: 'Written in the component itself, in one place, on the way through every render; not when something reads it while rendering or writes it elsewhere, and a write of state in the same turn is not in it yet.' },
  'memo-follows-its-reads': { about: 'framework', why: 'A memo or callback that lists all it reads is always up to date, so it is the plain value or function.', where: 'What the list leaves out is seen as it was when the list last changed, which is another value.' },

  // ---- effects ----
  'dependencies-are-a-set': { about: 'framework', why: 'An effect runs again when any of its dependencies changes; their order and repeats do not matter.', where: 'The dependencies as values.' },
  'constant-dependency': { about: 'framework', why: 'A dependency that never changes never makes an effect run: a ref object, an id, a constant, a function the component keeps.', where: 'Not what a ref holds, and not a function React makes new on every render.' },
  'effect-may-run-before-paint': { about: 'framework', why: 'React does not promise that useEffect waits for the paint; it runs it before when the change came from an interaction.', where: 'Not the other way round: useLayoutEffect promises to run before the paint.' },
  'idle-run': { about: 'framework', why: 'A run that does nothing and leaves no cleanup cannot be noticed, so it does not matter whether it happens.', where: 'Only on the ways through the effect that do nothing at all.' },
  'repeat-changes-nothing': { about: 'framework', why: 'An effect that only stores a value worked out from state gives the same when it runs again with the same state.', where: 'No calls, no cleanup, and nobody else writes what it stores.' },
  'listener-renewed': { about: 'framework', why: 'Taking a listener away and adding one that does the same cannot be noticed, so it does not matter whether that happens.', where: 'addEventListener only; a timer or an observer would start again.' },
  'listener-is-not-seen': { about: 'framework', why: 'An output of Angular or an event of Vue has one listener for as long as the parent shows the component, so an effect that lists it has nothing new to run for.', where: 'The report says that parents are taken to keep one function. A parent whose file is at hand is asked: one that gives React another function at some moment is a difference.' },
  'sees-nothing-of-the-page': { about: 'framework', why: 'An effect that looks at no element and nothing of the document does the same before the page is updated and after it.', where: 'Not when it reads a ref to an element, measures something or moves the focus.' },
  'order-of-strangers': { about: 'framework', why: 'Two effects that share no state can run in either order.', where: 'Not when both call other code, which could tell.' },
  'tracked-reads-are-dependencies': { about: 'framework', why: 'watchEffect, $effect and effect() run again when a value they read while running changes.', where: 'Reads before the first wait, outside functions that run later and outside untrack. What a function from outside reads is not in sight, so a call of one leaves it open.' },
  'void-is-not-used': { about: 'framework', why: 'TypeScript lets nobody use what a function gives back when its type says that it gives nothing.', where: 'Functions handed to a component or put in a context, where the React file writes out a type with `void`; what any other function gives back is compared.' },

  // ---- views ----
  'neighbouring-texts-join': { about: 'view', why: 'Text next to text shows as one text.', where: 'Between elements the split stays.' },
  'space-at-the-edge-of-a-block': { about: 'view', why: 'CSS takes a space away that begins or ends the text of a block, so it is not seen, copied or read out.', where: 'Elements that are blocks by their tag. Not in a span or another element in a line, not where a class or style says `inline` or keeps spaces, and not where the file reads text out of the page. The report says what is taken for granted of style sheets.' },
  'nothing-shows-nothing': { about: 'view', why: 'React shows nothing for null, undefined, true and false; the other frameworks show nothing for null and undefined.', where: 'true and false show as words in Vue, Svelte and Angular; 0 shows everywhere.' },
  'attribute-left-out': { about: 'view', why: 'An attribute whose value is null or undefined is not put on the element, in any of the frameworks.', where: 'false is different: React leaves it out, Vue and Svelte write "false" for most attributes.' },
  'boolean-attribute': { about: 'view', why: 'A boolean attribute (disabled, checked, hidden) is on or off by whether its value is truthy.', where: 'The attributes HTML defines as boolean; aria-* and data-* are not among them.' },
  'words-for-true-and-false': { about: 'view', why: 'aria-* attributes, draggable and spellcheck hold the words "true" and "false" in every framework.', where: 'aria-*, data-*, contenteditable, draggable and spellcheck; for title or role React leaves true and false out.' },
  'number-as-text': { about: 'view', why: 'An attribute is text: tabindex={-1} and tabindex="-1" are the same.', where: 'Numbers and texts.' },
  'classes-are-a-set': { about: 'view', why: 'The order and spacing of the names in a class attribute change nothing about which rules match.', where: 'Inside a call such as cn(…), where order can decide what is kept, the arguments stay in order.' },
  'class-builder': { about: 'view', why: 'clsx and classnames join the names they are given and leave out what is falsy, as a list of classes does.', where: 'Those packages only; a local cn(…) may do more, so its arguments are compared as they are.' },
  'empty-class': { about: 'view', why: 'class="" matches the same rules as no class at all.', where: 'class only.' },
  'pixels-are-added': { about: 'view', why: 'React writes a number given to a length property as pixels; the others take the unit as written.', where: 'Not for the unitless properties React lists (opacity, zIndex, flex, lineHeight, scale…).' },
  'style-as-properties': { about: 'view', why: 'A style object, a style string and single style bindings set the same properties.', where: 'The order stays where a shorthand and one of its parts are both set.' },
  'handler-does-the-same': { about: 'view', why: 'An event does what its handlers do; how they are written cannot be seen.', where: 'Same element, same event, same phase.' },
  'modifier-is-a-call': { about: 'framework', why: 'A modifier such as .prevent or .stop calls that method of the event before the handler; .self lets only events of the element itself through.', where: 'In the order the modifiers are written.' },
  'focus-events-bubble': { about: 'framework', why: "React's onFocus and onBlur listen to focusin and focusout, which bubble.", where: 'The plain focus and blur events only match on elements that hold no other focusable element.' },
  'change-with-input': { about: 'view', why: 'A checkbox or radio fires input and change right after each other, so a handler may sit on either.', where: 'Checkbox and radio only; on a text field change waits until the field is left.' },
  'passive-does-not-matter': { about: 'framework', why: 'A passive listener only differs in that preventDefault does nothing.', where: 'Handlers that never call preventDefault.' },
  'shown-as-typed': { about: 'framework', why: 'After an event React puts the state back into a controlled field; when the handler stores exactly what the field holds, there is nothing to put back.', where: 'Handlers that always store event.target.value (or checked) in the state the field shows.' },
  'rows-worked-out-first': { about: 'view', why: 'Going over list.map(f) shows for each item what going over the list shows for f(item).', where: 'Lists, in order; a filter in between stays part of the list.' },
  'copy-in-the-same-order': { about: 'view', why: 'Array.from(list) and [...list] have the items of the list in the same order.', where: 'Going over it in the view; elsewhere the copy is another list.' },
  'constant-start': { about: 'framework', why: 'A field whose value is one constant is given it once and then keeps what is typed, as with defaultValue in React.', where: 'Constants only, on an input or textarea without a spread; not in Vue, where a field made by h() is written again on every render.' },
  'no-key-is-the-place': { about: 'framework', why: 'Without a key, items are matched by their place in the list, as with the index as key.', where: 'The index of that same list.' },
  'key-made-of-the-place': { about: 'framework', why: 'A key that is the place in the list with a number added or text around it is another one for each place, and the same one for the same place, just as the place itself.', where: 'Constants only: with a value that can change, every row is made anew when it does.' },
  'nobody-hears-the-result': { about: 'framework', why: 'What an Angular listener gives back goes nowhere: an output calls it and drops what it gives.', where: 'For `(event)="…"` on a component. A function given as an input is called by the component itself, which can use what it gives.' },
  'new-node-looks-the-same': { about: 'framework', why: 'React keeps an element when only its content changes, others make a new one; a plain element holds nothing that is lost.', where: 'Not for fields, media, components, elements with a ref or a handler, or with a transition or animation class.' },
  'written-in-place': { about: 'view', why: 'A component without state of its own shows the same when its markup is written where it is used.', where: 'Components of the same file without state, refs or effects.' },
  'default-stands-in-for-undefined': { about: 'framework', why: 'A default is used when the prop is undefined or left out.', where: 'In Angular only when it is left out; the report says so.' },
  'default-made-once': { about: 'framework', why: 'Vue, Svelte and Angular work out the default of a prop once; a constant beside the component holds it.', where: 'React makes a list or object again at every render, so not where an effect follows the prop.' },
  'attach-by-function': { about: 'framework', why: 'A ref function that stores the element in a ref does what giving the ref itself does.', where: 'Functions that do nothing else.' },

  'constant-key': { about: 'framework', why: 'A key that never changes never makes a new element.', where: 'Not between two branches of a condition, where different keys keep two elements apart.' },
  'portal-default-is-body': { about: 'framework', why: "A portal without a target and one to document.body (or the selector 'body') put their content in the same place.", where: 'The body only.' },
  'declared-type': { about: 'view', why: 'A value is of the kind the React file declares for it.', where: 'Only to know which kinds a value can be shown as; a cast or any can make a type wrong.' },

  'markup-is-a-function': { about: 'framework', why: 'Markup a parent gives is a function in Vue and Svelte and a template object in Angular, and undefined when none is given.', where: 'On those sides only: in React it is whatever the parent wrote, a text or a number too.' },
  'markup-that-is-nothing': { about: 'view', why: 'Markup a parent gives that is null or undefined shows nothing on any side, and what stands in for it shows instead.', where: 'In React true and false show nothing either; a template writes them as words, so there they count as a text.' },
  'rest-carries-children': { about: 'framework', why: 'In React the content of a component is its prop `children`, so an element that is given all other props of the component shows it.', where: 'Not when the element has content of its own, which wins, and not for elements that hold none.' },
  'rest-holds-no-named-prop': { about: 'framework', why: 'The rest of the props holds none that the component takes by name, so such a prop on an element is the same before the rest and after it.', where: 'The rest of the component\'s own props only: any other object may hold one of that name.' },

  // ---- names ----
  'same-role': { about: 'names', why: 'A name inside a component cannot be seen from outside; state with the same first value and the same uses is the same state.', where: 'Everything that depends on it is then checked under that pairing.' },
  'same-file': { about: 'names', why: 'The two paths lead to the same file: one is the alias or the converted name of the other, or the file a component of it was given.', where: 'Same exported name, and the path ends the same; a component file has the name of its component.' },
  'library-counterpart': { about: 'names', why: "The package publishes the same thing for each framework (lucide-react and @lucide/vue).", where: 'Packages listed in libraries.ts, by the names listed there.' },
  'attribute-handed-to-a-library': { about: 'view', why: 'An icon or part of a library puts an aria-* or data-* prop on its element, where true and the word "true" are the same.', where: 'Only names with aria- or data-, and only components whose file is not at hand; one of the project may test the value, and then the two are not the same.' },
  'compared-where-used': { about: 'names', why: 'Nothing outside a component can see how it names or splits its own values and functions, only what comes of them, and that is compared wherever they are used.', where: 'Only when every such place was shown to be the same.' },
  'not-used-anywhere': { about: 'names', why: 'Something nothing uses does nothing.', where: 'Derived values, functions and constants; state that is written counts as used.' },
} as const satisfies Record<string, Rule>;

export type RuleName = keyof typeof RULES;

/** Rules that rewrite expressions only. When the code was the same as written they were not needed, and are not listed. */
export const isValueRule = (name: RuleName): boolean => RULES[name].about === 'value';
