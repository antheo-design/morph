import { apps } from './app-set.js';

/** Forms and everything that is typed into, ticked, switched and chosen. */
apps([
  {
    file: 'sign-in-form', component: 'SignInForm', spies: ['onSignIn'],
    steps: [['type', 'Email', 'ada'], ['type', 'Password', 'secret'], ['press', 'Show password'], ['press', 'Sign in'], ['type', 'Email', '@acme.co'], ['press', 'Remember me', 'checkbox'], ['press', 'Hide password'], ['press', 'Sign in'], ['press', 'Forgot password?'], ['press', 'Create one']],
    opened: ['https://example.com/forgot', 'https://example.com/join'], calls: [['onSignIn', { email: 'ada@acme.co', password: 'secret', remember: false }]],
  },
  {
    file: 'address-form', component: 'AddressForm', spies: ['onSave'],
    steps: [['press', 'Save address'], ['type', 'Full name', 'Ada Osei'], ['choose', 'Country', 'Germany'], ['type', 'Postleitzahl', '10115'], ['press', 'work', 'radio'], ['type', 'Notes for the courier', 'Ring twice'], ['press', 'This is a gift We leave the price off the note.', 'checkbox'], ['press', 'Save address']],
    ends: '10/120', calls: [['onSave', { name: 'Ada Osei', country: 'DE', postcode: '10115', kind: 'work', notes: 'Ring twice', gift: true }]],
  },
  {
    file: 'tag-input', component: 'TagInput', spies: ['onChange'],
    steps: [['type', 'Tags', 'Ink,'], ['type', 'Tags', 'react\n'], ['type', 'Tags', '\b'], ['press', 'Remove design'], ['type', 'Tags', 'one\ntwo\nthree\nfour\n']],
    ends: 'You have reached the limit.',
    calls: [['onChange', ['design', 'react', 'ink']], ['onChange', ['design', 'react']], ['onChange', ['react']], ['onChange', ['react', 'one']], ['onChange', ['react', 'one', 'two']], ['onChange', ['react', 'one', 'two', 'three']], ['onChange', ['react', 'one', 'two', 'three', 'four']]],
  },
  {
    file: 'todo-app', component: 'TodoApp',
    steps: [['type', 'New task', 'Water the plants\n'], ['press', '✓Buy milk', 'checkbox'], ['press', 'done'], ['press', 'open'], ['press', 'Delete Call the bank'], ['press', 'all']],
    ends: 'Water the plants',
  },
  {
    file: 'notification-settings', component: 'NotificationSettings', spies: ['onChange'],
    steps: [['press', 'Weekly digest', 'switch'], ['press', 'Email', 'switch'], ['press', 'Pause all', 'switch'], ['press', 'Push', 'switch']],
    ends: 'Paused for everyone', calls: [['onChange', { email: true, push: true, digest: true, marketing: false }], ['onChange', { email: false, push: true, digest: true, marketing: false }]],
  },
  {
    file: 'unit-card', component: 'UnitCard',
    steps: [['press', 'One more'], ['type', 'Kilograms', '\b1x5'], ['press', 'One less'], ['type', 'Kilograms', '\b\b\b'], ['type', 'Kilograms', '90']],
    ends: 'Above the middle range',
  },
  {
    file: 'search-results', component: 'SearchResults', spies: ['onOpen'],
    steps: [['type', 'Search docs', 'rout'], ['wait', 250], ['press', 'Router API'], ['type', 'Search docs', 'x'], ['wait', 250], ['press', 'Clear search'], ['wait', 250], ['type', 'Search docs', 'zz'], ['wait', 250]],
    ends: 'No results for', calls: [['onOpen', 'Router API']],
  },
  {
    file: 'marketing-hero', component: 'MarketingHero', spies: ['onJoin'],
    steps: [['press', 'Start for free'], ['type', 'Email address', 'ada@acme.co'], ['press', 'Start for free']],
    ends: 'Thanks! We wrote to ada@acme.co.', calls: [['onJoin', 'ada@acme.co']],
  },
  {
    file: 'share-dialog', component: 'ShareDialog', spies: ['onInvite'],
    steps: [['press', 'Share'], ['type', 'name@company.com', 'sam@acme.co'], ['press', 'Invite'], ['press', 'Close'], ['press', 'Share (1)'], ['press', 'Done']],
    ends: '(1)', calls: [['onInvite', ['sam@acme.co']]],
  },
  {
    file: 'kanban-board', component: 'KanbanBoard',
    steps: [['press', '+ Add a card'], ['type', 'What needs doing?', 'Plan the party'], ['press', 'Add card'], ['choose', 'Move Write the brief', 'Done'], ['press', '+ Add a card'], ['press', 'Cancel'], ['choose', 'Move Fix the login redirect', 'To do']],
    ends: 'Nothing here',
  },
  {
    // the lines between the entries are for what stands in the list, and an entry is a component whose root they do not reach
    file: 'comment-thread', component: 'CommentThread',
    steps: [['press', '4 likes'], ['press', 'Reply'], ['type', 'Reply to Noor', 'Thank you!'], ['press', 'Post'], ['press', '5 likes'], ['press', 'Like']],
    ends: 'Thank you!',
  },
  {
    file: 'chat-thread', component: 'ChatThread',
    steps: [['press', 'Send'], ['type', 'Write a message', 'On my way'], ['press', 'Send'], ['type', 'Write a message', 'Bring coats\n']],
    ends: 'Bring coats',
  },
]);
