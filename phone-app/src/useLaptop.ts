import { useEffect, useEffectEvent, useState } from 'react';
import { AppState } from 'react-native';
import type { Capsule } from './capsule/types';
import { Laptop, type Status } from './laptop';

export function useLaptop(state: (capsule: Capsule, sent: boolean) => void): { laptop: Laptop; status: Status } {
  const [status, setStatus] = useState<Status>({ at: 'away', why: null });
  const arrived = useEffectEvent(state);
  const [laptop, setLaptop] = useState<Laptop | null>(null);
  useEffect(() => {
    const made = new Laptop({ changed: setStatus, state: (capsule, sent) => arrived(capsule, sent) });
    setLaptop(made);
    const front = AppState.addEventListener('change', (now) => {
      if (now === 'active') made.wake();
    });
    return () => {
      front.remove();
      made.close();
    };
  }, []);
  return { laptop: laptop ?? IDLE, status };
}

/** Before the first effect ran there is no connection, and nothing on the screen that could ask for one. */
const IDLE = new Laptop({ changed: () => {}, state: () => {} });
