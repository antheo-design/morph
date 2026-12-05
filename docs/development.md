# Development

## Optional dependencies

Installed with the package as optional dependencies where your platform allows. Each fails with a message that names what to install.

| Package | Needed for | Without it |
|---|---|---|
| `playwright-core` (and Chrome or Edge) | `verify` | "verify needs the optional dependency playwright-core (npm install playwright-core) and an installed Chrome." |
| `@angular/compiler-cli`, `@angular/core`, `@angular/common`, `@angular/compiler` | Angular output and its validation | "Angular output needs the optional dependencies ... (npm install them)." |
| `@babel/core` | verifying Angular output (with `@angular/compiler-cli`) | "verify of Angular output needs the optional dependencies @babel/core and @angular/compiler-cli (npm install them)." |

Vue and Svelte conversion needs none of them.

## Develop

Run from the package folder: the repository root in the public repository, `packages/morph` in the maintainers' monorepo.

Building from source needs Node 22.22.3 or later in the 22 line, 24.15 or later in the 24 line, or 26 and later, because the source is compiled against the Angular packages and `@babel/core` 8. On an older Node, npm leaves those optional packages out without an error and `npm run build` reports type errors in the Angular files.

```sh
git clone https://github.com/antheo-design/morph.git
cd morph
npm install
```

```sh
npm run build        # compile TypeScript to dist/
npm test             # removes the compiled test folder, rebuilds it, then runs every suite this checkout can run: unit, integration, visual (headless Chrome) and security
npm run test:site    # only the tests that convert the maintainers' own site components (monorepo only)
npm run corpus       # batch ../../src/components --corpus scripts/corpus-dirs.json; rewrites corpus-summary.json (about 15 minutes)
npm run benchmark    # the 41-component benchmark across all web targets, writes .benchmark/benchmark.json
npm run check:pack   # dry-run npm pack; fails if anything outside dist/, README.md, SKILL.md, LICENSE and package.json would ship
```

`npm test` prints one line before it starts. `site tests: included (N files; maintainers' monorepo found)` means the folder `../../src/components` exists, so the tests under `tests/site/` run with the rest. `site tests: not run (N files need ../../src/components, which this checkout does not have)` means you are in a standalone clone: those N files are left out of the run, not skipped, and everything else must pass. Set `MORPH_SITE_DIR` to point the site tests at another folder of components. `npm run test:site` runs only `tests/site/` and fails if the folder is missing.

`--corpus` takes a JSON file that lists folders (an array of folder names, relative to the batch's input folder), as `--include` takes them. `npm run corpus` runs on the maintainers' monorepo only. `benchmark` accepts `--only=id,id`, `--targets=vue,svelte,angular`, `--jobs=2`, `--no-steps` (fixed states only) and `--keep` (write converted files to `.benchmark/out/`). The visual and security suites use the installed Chrome; pass `executablePath` to use another Chromium build.

---

[Back to the README](../README.md)
