# Learns: what Morph refuses once, it can be taught

Some React code has no form Morph knows for Vue, Svelte or Angular, and Morph refuses it. `learn` asks how the same thing
is written in React that Morph can convert. Whoever knows may answer. There are two ways:

- **The agent you already work in** (Claude Code, Codex, Cursor and others) writes the rule. Give it the [MCP server](gate.md#mcp-server), whose
  `morph_learn` tool hands it the question and judges its answer, or [`SKILL.md`](../SKILL.md), which does the same with two commands:

      npx antheo-morph learn src/Invoice.tsx                    # prints the question
      npx antheo-morph learn src/Invoice.tsx --rule rule.json   # judges the answer

  You ask your agent and your agent calls Morph. Morph calls no model, starts no other program and sees no sign-in.
- **A model with your API key:** `npx antheo-morph learn src/Invoice.tsx --provider anthropic`

`learn` does not start your `claude`, `codex` or `gemini` command for you.

The answer is a rule, and a rule is data, not code:

    {
      "name": "wrapped-if",
      "why": "Markup that is wrapped under a condition becomes a choice of two.",
      "on": "statements",
      "from": "let $x = $inner; if ($test) $x = $wrapped;",
      "to": "const inside = $inner; const $x = $test ? $wrapped(inside) : inside;",
      "holes": { "$x": { "is": "name", "holds": "node" }, "$test": { "is": "value" }, … }
    }

Kept rules are in `.morph/rules`, one file each. Commit them. `convert` and `batch` use them from then on, offline and the same way every
time, and name each place where they did. A rule is only tried on a file Morph would refuse: it cannot change one that converts.

## Why the model does not have to be trusted

Nothing it says is taken for true. A rule is kept only when all of this holds:

1. **It has the shape of a rule.** It may name React's exports and a few parts of the language, and nothing that acts: no `fetch`, no `document`.
2. **Both sides are the same for any code.** Its holes are filled with code that reads everything it may read, with one, three
   and no things in each run. A value that has to be of a kind is tried in every way that kind is written: a list with two things in it, one,
   none, and as many as another list; a function that takes whatever it is called with and hands it on. The component this makes is
   converted with the rule, and [Proof](proof.md) compares the result with the component as it was. "Not decided" is not enough.
3. **Your file converts with it**, and nothing is different where the rule was used.

Later on `convert` compares what it wrote with your file as you wrote it, not with what the rule made of it. A part that is not the
same, or could not be decided, where a rule was used names the rule.

A rule that is wrong goes back to the model with the reason ("React gives `index`, the Vue file gives `index + 1`"), at most three times.

The same goes for rule files. What a file says of its own proof is not believed: each rule is proved again the first time a version of Morph
meets it on a machine, so a rule somebody changed by hand is noticed and not used.

## What is sent

The smallest piece of the file that is still refused, usually a few lines. Names, texts, patterns, comments, types and import paths of
your project are replaced with neutral words first; numbers in the code stay. When an answer is refused, the next question says why. A reason
that is about the rule alone is sent as it is. One that is about your file is sent by its kind only ("in an event handler", or the code of the
error), and the terminal shows you the whole of it. Without `--provider` Morph sends nothing: the command prints the whole question. An agent that
answers it can read your files anyway, under its own settings. In code, the answer can come from anywhere:

    import { learn } from '@antheo/morph';
    await learn('src/Invoice.tsx', { writer: async ({ system, prompt }) => myRuleAsJson });

## What a rule can and cannot do

It can replace statements in the body of a component or hook, or one expression. It is used only where the code around it lets it: not
where another component looks at the markup before React shows it, not where a variable is read in a way the rule does not allow for, and not where a
name would change its meaning.

It cannot teach Morph a new library, move code between files, or change what a component does. The proof is about what a component shows and does, not
about when an object is a new one: code that compares objects by identity is left alone where the rule can see it.

Rules help Vue, Svelte, Angular and React Native alike, since they turn React into React. They are proved through Vue.
