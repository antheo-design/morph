import { useAuthStore } from './auth-store';

export function StoreWhole() {
  const auth = useAuthStore();
  return <p className="text-sm">{auth.user ? auth.user.name : 'Guest'}</p>;
}
