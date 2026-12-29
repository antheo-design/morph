import { describe } from 'node:test';
import { everySample } from './every.js';

describe('any: every Vue sample to React', () => {
  everySample('react', {
    refused: {
      'built-in': ['react-package'],
      'lib-element-button': ['react-package'],
      'lib-reka-wrappers': ['react-package'],
    },
    differs: {
      'effects-in-order': 'the order effects of several kinds run in',
      'lib-carousel': 'the direction is worked out from an index that was already changed',
      'lib-vuetify-group': 'a group that its items join as they start',
      lifecycle: 'onUpdated runs once more',
      'watch-forms': 'the cleanup of a watchEffect runs before the watchers that stand above it',
    },
  });
});
