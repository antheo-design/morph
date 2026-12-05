import { create } from 'zustand';

export interface User {
  id: string;
  name: string;
}

interface AuthState {
  user: User | null;
  logout: () => void;
}

export const useAuthStore = create<AuthState>()((set) => ({
  user: null,
  logout: () => set({ user: null }),
}));
