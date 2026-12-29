import { apps } from './app-set.js';

/** Money, lists of things, tables and what is picked from them. */
apps([
  {
    file: 'pricing-cards', component: 'PricingCards', spies: ['onChoose'],
    looks: {
      'Simple pricing': { text: [30, 36], color: '#18181b', weight: 700, align: 'center' }, 'Most popular': { text: [12, 16], color: '#ffffff', weight: 600 }, Free: { text: [18, 28], color: '#000000', weight: 600 },
      '/ month': { text: [14, 20], color: '#71717b' }, '1 project': { text: [14, 20], color: '#52525c' }, Monthly: { text: [14, 20], color: '#18181b', weight: 500 }, Yearly: { text: [14, 20], color: '#71717b', weight: 500 },
    },
    steps: [['press', 'Choose Pro'], ['press', 'Yearly', 'radio'], ['press', 'Choose Team'], ['press', 'Yearly', 'radio']],
    ends: 'Save $24 a year', calls: [['onChoose', 'pro', false], ['onChoose', 'team', true]],
  },
  {
    file: 'product-grid', component: 'default', spies: ['onLike'],
    steps: [['press', 'Like Desk lamp'], ['choose', 'Sort by', 'Price: high to low'], ['press', 'Like Canvas tote'], ['choose', 'Sort by', 'Price: low to high'], ['press', 'Like Desk lamp']],
    ends: '♥', calls: [['onLike', 'lamp', true], ['onLike', 'tote', true], ['onLike', 'lamp', false]],
  },
  {
    file: 'checkout-summary', component: 'CheckoutSummary', spies: ['onPay'],
    steps: [['press', 'More Paper filters'], ['type', 'Coupon code', 'nope'], ['press', 'Apply'], ['type', 'Coupon code', '\b\b\b\bsave10\n'], ['press', 'Pay $36.90'], ['press', 'Fewer Coffee beans'], ['press', 'Fewer Coffee beans'], ['press', 'Fewer Paper filters'], ['press', 'Fewer Paper filters'], ['press', 'Pay $0.00']],
    ends: 'Your basket is empty.', calls: [['onPay', { total: 3690, coupon: 'SAVE10' }]],
  },
  {
    file: 'invoice', component: 'Invoice', spies: ['onPaid'],
    // 1.5rem on a line of 1.5 that the article hands down; the cells take over its 14 points
    looks: {
      Invoice: { text: [24, 36], color: '#1f2937', weight: 700 }, 'Due 31 January': { text: [14, 21], color: '#92400e' }, Description: { text: [14, 21], weight: 700, align: 'left' }, Amount: { weight: 700, align: 'right' },
      'Design work': { text: [14, 21], color: '#1f2937' }, '£1080': { align: 'right' }, Total: { text: [14, 21], weight: 700 },
    },
    looksThen: { Paid: { text: [14, 21], color: '#166534' } },
    steps: [['press', 'Mark as paid']],
    ends: /Paid/, calls: [['onPaid', 'INV-0042']],
  },
  {
    file: 'team-table', component: 'TeamTable',
    steps: [['press', 'Select Ben Ruiz', 'checkbox'], ['press', 'Spend'], ['press', 'Spend ↑'], ['press', 'Select all', 'checkbox'], ['press', 'Name'], ['press', 'Name ↑']],
    ends: '3 selected',
  },
  {
    file: 'filter-badges', component: 'FilterBadges', spies: ['onChange'],
    steps: [['press', 'Remove Waiting'], ['press', 'Remove Open'], ['press', 'Reset'], ['press', 'Remove Overdue']],
    ends: 'Reset', calls: [['onChange', ['Open', 'Overdue', 'Assigned to me', 'Archived']], ['onChange', ['Overdue', 'Assigned to me', 'Archived']], ['onChange', ['Open', 'Waiting', 'Assigned to me', 'Archived']]],
  },
  {
    file: 'star-rating', component: 'StarRating', spies: ['onRate'],
    steps: [['press', '4 stars'], ['press', '1 star'], ['press', '5 stars']],
    ends: 'Great (5/5)', calls: [['onRate', 4], ['onRate', 1], ['onRate', 5]],
  },
  {
    file: 'order-timeline', component: 'OrderTimeline',
    // 0.8125rem; the mark is white where the entry around it is done
    looks: { 'Order placed': { weight: 600, color: '#000000' }, 'Mon 09:14': { text: [13, undefined], color: '#6b7280' }, '✓': { text: [11, undefined], color: '#ffffff' }, 'Show 2 updates': { color: '#2563eb' } },
    steps: [['press', 'Show 2 updates'], ['press', 'Hide details'], ['press', 'Show 2 updates']],
    ends: 'Arrived at the sorting centre',
  },
  {
    file: 'month-calendar', component: 'MonthCalendar', spies: ['onSelect'],
    steps: [['press', '14'], ['press', 'Next month'], ['press', '3'], ['press', '1'], ['press', 'Previous month'], ['press', 'Previous month']],
    ends: 'January 2026', calls: [['onSelect', '2026-02-14'], ['onSelect', '2026-03-03']],
  },
  {
    file: 'stat-tiles', component: 'StatTiles',
    looks: { 'Last 7 days': { text: [16, 24], weight: 600 }, '7d': { text: [12, 16], color: '#ffffff', weight: 500 }, '30d': { text: [12, 16], color: '#6a7282', weight: 500 } },
    looksThen: { '7d': { color: '#6a7282' }, '30d': { color: '#ffffff' } },
    steps: [['press', '30d'], ['press', '7d'], ['press', '30d']],
    ends: '1,204',
  },
  {
    // styles that are typed, returned by a function and handed to props of their own
    file: 'usage-bars', component: 'UsageBars', spies: ['onPick'],
    props: { rows: [{ name: 'Builds', used: 42, limit: 50 }, { name: 'Storage', used: 3, limit: 20 }] },
    steps: [['press', 'Tight'], ['press', 'Storage'], ['press', 'Builds'], ['press', 'Roomy']],
    ends: '42 of 50 used, 84%', calls: [['onPick', 'Storage'], ['onPick', 'Builds']],
  },
  {
    file: 'page-nav', component: 'PageNav', spies: ['onPage'],
    steps: [['press', 'Next'], ['press', 'Page 12'], ['press', 'Next'], ['press', 'Previous'], ['press', 'Library']],
    ends: 'Page 11 of 12', opened: ['https://example.com/library'], calls: [['onPage', 2], ['onPage', 12], ['onPage', 11]],
  },
  {
    file: 'file-row', component: 'FileRow', spies: ['onDone'],
    // `text-[10px]` says nothing of the line, which stays one and a half times the text
    looks: { 'brand-guidelines-final-v3.pdf': { text: [14, 20], color: '#1d293d', weight: 500 }, '0%': { text: [14, 20], color: '#62748e' }, pdf: { text: [10, 15], color: '#ffffff', weight: 700 } },
    steps: [['wait', 1000], ['wait', 600], ['press', 'Retry'], ['wait', 2000], ['wait', 1000]],
    ends: 'Uploaded', calls: [['onDone']],
  },
]);
