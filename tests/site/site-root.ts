import { join, resolve } from 'node:path';
import { PACKAGE_ROOT } from '../helpers.js';

/**
 * Where the maintainers' own components live. These tests convert the real components of the Antheo site, which sit in the
 * monorepo this package is developed in (../../src/components from the package) and are not part of the published package.
 * MORPH_SITE_DIR names another folder of components; scripts/run-tests.mjs reads the same variable to decide whether the
 * site tests run at all.
 */
export const SITE_COMPONENTS = process.env.MORPH_SITE_DIR ? resolve(process.env.MORPH_SITE_DIR) : resolve(PACKAGE_ROOT, '..', '..', 'src', 'components');

/** The folder that holds src/components: the project root the Angular check resolves the components' imports from. */
export const SITE_ROOT = resolve(SITE_COMPONENTS, '..', '..');

/** A path inside the site components folder. */
export const siteFile = (...parts: string[]): string => join(SITE_COMPONENTS, ...parts);
