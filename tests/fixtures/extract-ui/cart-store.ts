import { create } from 'zustand';

interface CartState {
  count: number;
  clear: () => void;
}

export const useCart = create<CartState>()((set) => ({
  count: 2,
  clear: () => set({ count: 0 }),
}));
