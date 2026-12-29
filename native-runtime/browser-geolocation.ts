import * as Location from 'expo-location';

export interface Position {
  coords: { latitude: number; longitude: number; altitude: number | null; accuracy: number; altitudeAccuracy: number | null; heading: number | null; speed: number | null };
  timestamp: number;
}

export interface PositionError {
  code: 1 | 2 | 3;
  message: string;
  readonly PERMISSION_DENIED: 1;
  readonly POSITION_UNAVAILABLE: 2;
  readonly TIMEOUT: 3;
}

type Found = (position: Position) => void;
type Failed = (error: PositionError) => void;

const failure = (code: 1 | 2 | 3, message: string): PositionError => ({ code, message, PERMISSION_DENIED: 1, POSITION_UNAVAILABLE: 2, TIMEOUT: 3 });

function positionOf({ coords, timestamp }: Location.LocationObject): Position {
  return { coords: { ...coords, accuracy: coords.accuracy ?? 0 }, timestamp };
}

async function allowed(failed?: Failed | null): Promise<boolean> {
  const { granted } = await Location.requestForegroundPermissionsAsync();
  if (!granted) failed?.(failure(1, 'User denied Geolocation'));
  return granted;
}

const accuracy = (high?: boolean) => ({ accuracy: high ? Location.Accuracy.Highest : Location.Accuracy.Balanced });
const watches = new Map<number, { stop?: () => void }>();
let last = 0;

/** `navigator.geolocation`, which asks for the permission where the browser would. */
export const geolocation = {
  getCurrentPosition(found: Found, failed?: Failed | null, options?: { enableHighAccuracy?: boolean }): void {
    allowed(failed)
      .then(async (yes) => {
        if (yes) found(positionOf(await Location.getCurrentPositionAsync(accuracy(options?.enableHighAccuracy))));
      })
      .catch((error: unknown) => failed?.(failure(2, String(error))));
  },
  watchPosition(found: Found, failed?: Failed | null, options?: { enableHighAccuracy?: boolean }): number {
    const id = ++last;
    const watch: { stop?: () => void } = {};
    watches.set(id, watch);
    allowed(failed)
      .then(async (yes) => {
        if (!yes || !watches.has(id)) return;
        const subscription = await Location.watchPositionAsync(accuracy(options?.enableHighAccuracy), (at) => found(positionOf(at)));
        // cleared while it was being set up
        if (watches.has(id)) watch.stop = () => subscription.remove();
        else subscription.remove();
      })
      .catch((error: unknown) => failed?.(failure(2, String(error))));
    return id;
  },
  clearWatch(id: number): void {
    watches.get(id)?.stop?.();
    watches.delete(id);
  },
};
