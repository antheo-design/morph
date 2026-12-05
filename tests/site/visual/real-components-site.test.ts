import { siteFile } from '../site-root.js';
import { registerRealComponentTests, type Case } from '../../real-component-cases.js';

// Real components of the Antheo site (their defaults), rendered in React and in each Tier 1 target with real Chrome
// (see tests/visual/real-components.test.ts).
const antheo = (name: string, path: string[], exportName: string, fill = false): Case => ({ name: `Antheo ${name}`, file: siteFile(...path), exportName, props: {}, fill });

const CASES: Case[] = [
  antheo('ReactionBar', ['interactions', 'reaction-bar', 'ReactionBar.tsx'], 'ReactionBar'),
  antheo('CarouselTypeColumn', ['carousels', 'variants', 'column.tsx'], 'CarouselTypeColumn', true),
  antheo('FadeMotion', ['creative', 'fade-motion', 'FadeMotion.tsx'], 'FadeMotion', true),
  antheo('ArcLoader', ['loaders', 'loaders', 'arc.tsx'], 'ArcLoader'),
];

registerRealComponentTests(CASES);
