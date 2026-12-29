import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PACKAGE_ROOT } from '../helpers.js';
import { apps, FIXTURES } from './app-set.js';

/** What is read, opened and closed: parts of pages, and things that change by themselves. */
apps([
  {
    file: 'site-navbar', component: 'default', spies: ['onStart'], says: ['native-sticky'],
    steps: [['press', 'Open menu'], ['press', 'Get started'], ['press', 'Pricing'], ['press', 'Open menu'], ['press', 'Acme']],
    ends: 'Docs', calls: [['onStart', '(event)']], opened: ['https://example.com/pricing', 'https://example.com'],
  },
  {
    file: 'site-footer', component: 'default', props: { brand: 'North', year: 2027 },
    // the links take their size from the list and their colour from the footer
    looks: { North: { text: [18, 28], color: '#ffffff', weight: 600 }, 'Small tools for busy teams.': { text: [14, 20], color: '#a1a1a1' }, Features: { text: [14, 20], color: '#a1a1a1' }, Legal: { text: [14, 20], color: '#ffffff', weight: 600 } },
    steps: [['press', 'Changelog'], ['press', 'Terms']], opened: ['https://example.com/changelog', 'https://example.com/terms'],
  },
  {
    file: 'faq-section', component: 'FaqSection',
    steps: [['press', 'Do you offer refunds?+'], ['press', 'Do you offer refunds?+'], ['press', 'Still stuck?'], ['press', 'help@example.com']],
    ends: 'a person will answer', opened: ['mailto:help@example.com'],
  },
  {
    file: 'empty-state', component: 'EmptyState', spies: ['onCreate', 'onImport'], props: { title: 'Nothing here yet' },
    looks: { 'Nothing here yet': { text: [16, 24], color: '#18181b', weight: 600, align: 'center' }, 'Create your first project, or bring one in from somewhere else.': { text: [14, 20], color: '#71717b', align: 'center' } },
    steps: [['press', 'New project'], ['press', 'Import']],
    calls: [['onCreate', '(event)'], ['onImport', '(event)']],
  },
  {
    file: 'onboarding-stepper', component: 'OnboardingStepper', spies: ['onFinish'],
    steps: [['press', 'Next'], ['press', 'Back'], ['press', 'Next'], ['press', 'Next'], ['press', 'Finish']],
    ends: 'All set. Welcome aboard!', calls: [['onFinish']],
  },
  {
    file: 'profile-header', component: 'ProfileHeader',
    steps: [['press', 'Follow'], ['press', 'Following'], ['press', 'Follow']],
    ends: '12.5k',
  },
  {
    file: 'notification-list', component: 'NotificationList',
    steps: [['press', 'Unread', 'tab'], ['press', 'Priya commented on Q3 roadmap 2m', 'link'], ['press', 'Mark all as read']],
    ends: 'You are all caught up.',
  },
  {
    file: 'image-gallery', component: 'ImageGallery',
    steps: [['press', 'Next photo'], ['press', 'Next photo'], ['press', 'Next photo'], ['press', 'Previous photo'], ['press', 'Show Market street']],
    ends: '2 / 3',
  },
  {
    // `-space-x-3` pulls each avatar over the one before it, and an avatar is a component that does not hear of it
    file: 'avatar-stack', component: 'AvatarStack',
    steps: [['press', 'Show all'], ['press', 'Show fewer'], ['press', 'Show all']],
    ends: 'Show fewer',
  },
  {
    file: 'code-block', component: 'CodeBlock',
    steps: [['press', 'Wrap'], ['press', 'Copy'], ['wait', 1000], ['wait', 600], ['press', 'Copy']],
    ends: 'Copied',
  },
  {
    // the cover is a gradient around a point, which Skia draws
    file: 'music-player', component: 'MusicPlayer',
    steps: [['press', 'Play'], ['wait', 3000], ['press', 'Pause'], ['wait', 2000], ['choose', 'Seek', '5'], ['press', 'Play'], ['wait', 1000], ['press', 'Next track'], ['wait', 1000], ['press', 'Previous track']],
    ends: '-3:05',
  },
  {
    file: 'weather-card', component: 'WeatherCard',
    steps: [['press', 'Show °F'], ['press', 'Show °C'], ['press', 'Show °F']],
    ends: '64°',
  },
  {
    // what stands over the whole app needs a place there, which the output asks for
    file: 'toast-stack', component: 'ToastStack', says: ['native-overlay'], notes: /Put <OverlayHost> of morph-native\/look-overlay around the app/,
    steps: [['press', 'Save'], ['wait', 2000], ['press', 'Publish'], ['wait', 2100], ['press', 'Save'], ['press', 'Dismiss']],
    ends: 'Changes saved',
  },
]);

test('every component of the set is in one of the three lists', () => {
  const listed = ['app-forms', 'app-shop', 'app-pages'].flatMap((name) => [...readFileSync(join(PACKAGE_ROOT, `tests/native/${name}.test.ts`), 'utf8').matchAll(/^ {4}(?:\/\/.*\n {4})?file: '([\w-]+)'/gm)].map((m) => m[1]));
  const there = readdirSync(FIXTURES).filter((f) => f.endsWith('.tsx')).map((f) => f.replace('.tsx', ''));
  assert.deepEqual(listed.sort(), there.sort());
});
