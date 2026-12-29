import { Component as Base, useEffect, useImperativeHandle, useRef, useState, type ReactNode, type Ref } from 'react';
import { StyleSheet, Text } from 'react-native';
import { follow, ONLY_ACTIONS, opened, openState, packState } from './capsule/runtime/store';
import type { Capsule, CapsuleLeft } from './capsule/types';
import { useLook } from './look';
import { shown } from './shown';

export interface StageRef {
  /** Starts the component again, going on from a state. */
  open: (capsule: Capsule) => void;
  /** Brings the running component to a state, for two that go side by side. */
  follow: (capsule: Capsule) => Promise<void>;
  pack: () => Capsule;
}

const RESETS = new Set(shown.resets);
const BOXES = new Set(shown.boxes);
/** setting one part of the state may show components with state of their own, which are set next */
const ROUNDS = 8;

const packing = () => ({ root: shown.name, time: Date.now() });
const painted = (): Promise<void> => new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)));

/** The component, and the way in and out for its state. */
export function Stage({ ref, left }: { ref: Ref<StageRef>; left: (what: CapsuleLeft[]) => void }) {
  const [run, setRun] = useState(0);
  const newest = useRef<Capsule | null>(null);
  useImperativeHandle(ref, () => {
    const open = (capsule: Capsule): void => {
      newest.current = null;
      openState(capsule);
      setRun((n) => n + 1);
    };
    return {
      open,
      pack: () => packState(packing()),
      follow: async (capsule) => {
        newest.current = capsule;
        for (let round = 0; round < ROUNDS && newest.current === capsule; round++) {
          const { set, stuck } = follow(capsule, packing());
          if (stuck.some((s) => s.why === ONLY_ACTIONS)) return open(capsule);
          if (!set) return;
          await painted();
        }
      },
    };
  }, []);
  return (
    <Caught key={run}>
      <Opened done={left}>
        <shown.Component {...shown.props} />
      </Opened>
    </Caught>
  );
}

/** Its effect runs after those of the component inside it, when what the first values could not bring is given back. */
function Opened({ done, children }: { done: (left: CapsuleLeft[]) => void; children: ReactNode }) {
  const once = useRef(false);
  useEffect(() => {
    if (once.current) return;
    once.current = true;
    done(opened(RESETS, BOXES));
  }, [done]);
  return children;
}

class Caught extends Base<{ children: ReactNode }, { error: Error | null }> {
  override state: { error: Error | null } = { error: null };
  static getDerivedStateFromError(error: unknown): { error: Error } {
    return { error: error instanceof Error ? error : new Error(String(error)) };
  }
  override render(): ReactNode {
    return this.state.error ? <Failed why={this.state.error.message} /> : this.props.children;
  }
}

function Failed({ why }: { why: string }) {
  const look = useLook();
  return (
    <Text selectable style={[styles.failed, { color: look.wrong }]}>
      {shown.name} stopped: {why}
    </Text>
  );
}

const styles = StyleSheet.create({ failed: { fontSize: 13, lineHeight: 18 } });
