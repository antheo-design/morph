/**
 * Dead code in generated Vue, Svelte and Angular files, over a spread of real components from the maintainers' monorepo
 * (loaders, buttons, carousels, interactions, effects, backgrounds, blocks, essentials, ui). The detector and the
 * benchmark half of this assertion are in tests/unit/dead-code.test.ts. See inspectFiles in tests/dead-code-detector.ts
 * for the debugging aids.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inspectFiles } from '../../dead-code-detector.js';
import { siteFile } from '../site-root.js';

/** A spread of real components: loaders, buttons, carousels, interactions, effects, backgrounds, blocks, essentials, ui. */
const SITE = [
  'loaders/loaders/arc.tsx',
  'loaders/loaders/beacon.tsx',
  'loaders/loaders/bloom.tsx',
  'loaders/loaders/cells.tsx',
  'buttons/button/Button.tsx',
  'buttons/shiny-button/ShinyButton.tsx',
  'buttons/rainbow-button/RainbowButton.tsx',
  'buttons/halo-button/HaloButton.tsx',
  'carousels/cascade/cascade-stage.tsx',
  'carousels/circle/circle-stage.tsx',
  'interactions/shader-copy-button/ShaderCopyButton.tsx',
  'interactions/reaction-bar/ReactionBar.tsx',
  'interactions/peek-card/PeekCard.tsx',
  'effects/crt/crt-effect.tsx',
  'effects/foil/foil-effect.tsx',
  'effects/glass/previews/FlutedPreview.tsx',
  'backgrounds/beams.tsx',
  'backgrounds/field-lines.tsx',
  'blocks/ink-blocks/api-keys/ApiKeys.tsx',
  'blocks/invite-panel/InvitePanel.tsx',
  'blocks/preferences/Preferences.tsx',
  'essentials/action-bar/ActionBar.tsx',
  'essentials/dropzone/Dropzone.tsx',
  'essentials/feedback/Feedback.tsx',
  'essentials/toast/Toast.tsx',
  'essentials/verification-code/VerificationCode.tsx',
  'ui/modal.tsx',
  'ui/switch.tsx',
].map((f) => siteFile(f));

test('generated Vue, Svelte and Angular files contain no dead code, for real site components', { timeout: 30 * 60_000 }, async () => {
  const { lines, inspected } = await inspectFiles('site', SITE, SITE);
  assert.equal(lines.length, 0, `dead code in generated files:\n${lines.join('\n')}`);
  assert.ok(inspected.vue >= SITE.length && inspected.svelte >= SITE.length, `inspected ${JSON.stringify(inspected)} files`);
});
