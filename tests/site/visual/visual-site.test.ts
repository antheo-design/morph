import { siteFile } from '../site-root.js';
import { registerVisualCases, type Case } from '../../visual-cases.js';

// Real components of the Antheo site, rendered in React and in every target with real Chrome (see tests/visual/visual.test.ts).
const CASES: Case[] = [
  { name: 'Antheo ShinyButton', file: siteFile('buttons', 'shiny-button', 'ShinyButton.tsx'), exportName: 'ShinyButton', interactive: ['hover', 'active'], angular: true },
  { name: 'Antheo ArcLoader', file: siteFile('loaders', 'loaders', 'arc.tsx'), exportName: 'ArcLoader', interactive: [], angular: true },
  { name: 'Antheo VerificationCode', file: siteFile('essentials', 'verification-code', 'VerificationCode.tsx'), exportName: 'VerificationCode', interactive: ['active'], angular: true },
];

registerVisualCases(CASES);
