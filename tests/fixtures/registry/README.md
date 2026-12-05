Registry items for `tests/unit/add-registry.test.ts`, which builds shadcn-format item JSON from these files and serves it
from a local server. `checkbox.tsx` is shadcn/ui's Checkbox (registry new-york-v4, MIT, see
`../radix/LICENSE-shadcn.md`) in its newer form (`radix-ui` package, `cn` from `@/lib/utils`); `utils.ts` is shadcn's
`cn`. `terms-card.tsx` is ours: a block that imports the checkbox through the registry path alias, `cn` from the npm
`cn` package (the September 2026 form) and Framer Motion from `motion/react`.
