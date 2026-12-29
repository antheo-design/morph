/**
 * What the site's agents show in the tests here. They come with no sample content of their own: without props a card has
 * its header and one quiet line, and there would be nothing to compare.
 */

export const TRACE = {
  spans: [
    { id: 'plan', name: 'Answer the refund question', kind: 'model', startMs: 0, durationMs: 2860, tokensIn: 2180, tokensOut: 410, cost: 0.013, input: 'Can order 4471 still be refunded?', output: 'Yes: within 30 days, to the original card.' },
    { id: 'policy', name: 'Find the refund policy', kind: 'retrieval', parent: 'plan', startMs: 120, durationMs: 380, tokensOut: 1240, input: 'refund window, card payments', output: '4 passages, best match 0.91' },
    { id: 'order', name: 'get_order(4471)', kind: 'tool', parent: 'plan', startMs: 120, durationMs: 420, input: '{ "order": 4471 }', output: '{ "placed": "Nov 21", "total": 84.00 }' },
    { id: 'label', name: 'check_return_label()', kind: 'tool', parent: 'plan', startMs: 600, durationMs: 260, status: 'error', input: '{ "order": 4471 }', output: 'Timed out after 250 ms' },
  ],
};

export const TREE = {
  root: {
    id: 'lead', name: 'Lead', task: 'Ship the coupon fix', status: 'running', cost: 0.16,
    children: [
      { id: 'find', name: 'Researcher', task: 'Read the coupon docs', status: 'done', cost: 0.31 },
      { id: 'fix', name: 'Coder', task: 'Reorder the coupons', status: 'running', cost: 0.28, children: [{ id: 'tests', name: 'Tests', task: 'Cover stacked coupons', status: 'queued', cost: 0 }] },
      { id: 'copy', name: 'Writer', task: 'Coupons help page', why: 'Will edit the help page', status: 'waiting', cost: 0.19 },
    ],
  },
  budget: 4,
};

export const QUESTIONS = {
  questions: [
    { id: 'scope', label: 'Scope', prompt: 'Which screens should I fix the coupon total on?', hint: 'Checkout reads the same number.', allowCustom: true, options: [{ id: 'cart', title: 'Cart only', detail: '1 screen' }, { id: 'checkout', title: 'Cart and checkout', detail: '3 screens', suggested: true }] },
    { id: 'checks', label: 'Checks', prompt: 'What should I check before I finish?', multi: true, options: [{ id: 'tests', title: 'Run the checkout tests', detail: '40s' }, { id: 'dark', title: 'Look in light and dark' }] },
  ],
};

export const MEMORY = {
  defaultMemories: [
    { id: 'case', fact: 'Use sentence case for every button and heading.', scope: 'workspace', source: 'Brand guide', learnedAt: '2d ago', pinned: true },
    { id: 'bugs', fact: 'Lead bug reports with the failing file and line.', scope: 'personal', source: 'You said so', learnedAt: '3d ago' },
    { id: 'retry', fact: 'Working on the billing retry queue this week.', scope: 'session', source: 'This chat', learnedAt: '15m ago' },
  ],
};

export const IDEAS = {
  groups: [{ id: 'you', label: 'For you' }, { id: 'code', label: 'Engineering' }],
  prompts: [
    { id: 'week', title: 'Plan the launch week', detail: 'Seven days, one checklist', group: 'you' },
    { id: 'reply', title: 'Draft a reply', detail: 'To the last mail', prompt: 'Draft a reply to [person]', group: 'you' },
    { id: 'flaky', title: 'Find the flaky test', detail: 'From the last ten runs', group: 'code' },
  ],
};

export const FACTS = {
  answer: 'Yes, order 4471 can still be refunded. Online orders have 30 days from delivery, and the card sees the money within 3 days.',
  sources: [
    { id: 'policy', title: 'Refund policy', location: 'docs/refund-policy.md', kind: 'file', date: 'Updated Oct 2', quote: 'Online orders can be refunded within 30 days of delivery.', highlight: 'within 30 days of delivery' },
    { id: 'timing', title: 'Refunds', location: 'docs/refunds.md', kind: 'file', quote: 'Refunds take 5 to 10 business days to appear.', highlight: '5 to 10 business days' },
  ],
  claims: [
    { id: 'window', text: 'Online orders have 30 days from delivery', sourceId: 'policy' },
    { id: 'timing', text: 'within 3 days', sourceId: 'timing', supported: false, fix: 'within 5 to 10 business days' },
  ],
};
