'use client';

import { useAuthStore } from '@/entities/session';

import { client } from '@/shared/api/generated/client.gen';

let isInitialized = false;
export default function useInterceptor() {
  if (isInitialized) return;
  isInitialized = true;
  client.interceptors.response.use((response) => {
    const { actions, status } = useAuthStore.getState();
    if (response.status === 401 && status !== 'anonymous') actions.logout();
    return response;
  });
}
