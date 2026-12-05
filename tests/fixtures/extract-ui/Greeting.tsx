import { useAuthStore } from './session';

export function Greeting() {
  const user = useAuthStore();
  return <p className="text-sm">Hello {user}</p>;
}
