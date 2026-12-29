'use client';

import { create } from 'zustand';
import { immer } from 'zustand/middleware/immer';

import { AuthStore } from './auth-store';
import { clearSessionSnapshot } from './session-snapshot';

export const useAuthStore = create<AuthStore>()(
  immer((set) => ({
    status: 'loading',
    sessionExpired: false,

    actions: {
      logout: (reason) => {
        clearSessionSnapshot();

        set((state) => {
          state.sessionExpired =
            reason === 'expired' && state.status === 'authenticated';
          state.status = 'anonymous';
        });
      },

      setStatus: (status) =>
        set((state) => {
          state.status = status;
          state.sessionExpired = false;
        }),
    },
  })),
);
