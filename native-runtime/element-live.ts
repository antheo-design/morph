import type { Ref } from 'react';
import { AccessibilityInfo, Platform, type HostInstance } from 'react-native';
import { attach } from './element-ref';

const said = new WeakMap<object, string>();

/**
 * The `ref` of a live region, whose words are read out when they change (`aria-live`, `role="status"`, `role="alert"`).
 * Android does it by itself; for iOS this tells the screen reader. It looks at the words each time the element renders:
 * an alert is read as it appears, a polite one once its words are others.
 */
export function readOut(live: 'polite' | 'assertive' | 'off' | null | undefined, ref?: Ref<HostInstance>): (node: HostInstance) => () => void {
  return (node) => {
    const detach = attach(ref, node);
    if (Platform.OS === 'ios' && (live === 'polite' || live === 'assertive')) {
      const words = node.textContent;
      const before = said.get(node);
      said.set(node, words);
      if (words && words !== before && (before !== undefined || live === 'assertive')) AccessibilityInfo.announceForAccessibilityWithOptions(words, { queue: live === 'polite' });
    }
    return detach;
  };
}
