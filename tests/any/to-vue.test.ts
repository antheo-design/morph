import { describe } from 'node:test';
import { everySample } from './every.js';

describe('any: every Vue sample to Vue, through React', () => {
  everySample('vue', {
    refused: {
      'built-in': ['react-package'],
      'lib-element-button': ['react-package'],
      'lib-reka-wrappers': ['react-package'],
      'lib-vuetify-group': ['slot-prop'],
      'refs-in-lists': ['validation-failed'],
      'render-function': ['jsx-in-expression', 'jsx-in-script'],
    },
    differs: {
      'effects-in-order': 'the hook that waits for the view has a layout effect of its own, which runs first',
      'elements-shared': 'an element that a composable gives',
      events: 'the type of a focus event, which Vue calls focus and here focusin',
      kept: 'v-memo',
      'lib-headless-disclosure': 'the panel of the second disclosure',
      'lib-naive-render': 'the main file is another component',
      lifecycle: 'onUpdated does not run',
      slots: 'the parts of a list',
      'slots-with-parts': 'a slot that gives values',
      'watch-forms': 'the order of the watchers',
    },
  });
});
