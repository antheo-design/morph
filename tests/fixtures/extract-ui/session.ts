import { useState } from 'react';

// a plain custom hook that happens to be named like a store hook: not a store, so never sliced
export function useAuthStore(): string {
  const [user] = useState('Ada');
  return user;
}
