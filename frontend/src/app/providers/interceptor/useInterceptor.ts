'use client';

import { useAuthStore } from '@/entities/session';

import { client } from '@/shared/api/generated/client.gen';

let isInitialized = false;
export default function useInterceptor() {
  if (isInitialized) return;
  isInitialized = true;
  // The immutable session snapshot changes on logout and login, even if
  // both the previous and current user have the same authenticated status.
  const sessions = new WeakMap<
    Request,
    ReturnType<typeof useAuthStore.getState>
  >();
  client.interceptors.request.use((request) => {
    sessions.set(request, useAuthStore.getState());
    return request;
  });
  client.interceptors.response.use((response, request) => {
    const current = useAuthStore.getState();
    if (
      response.status === 401 &&
      current.status !== 'anonymous' &&
      sessions.get(request) === current
    ) {
      current.actions.logout('expired');
    }
    return response;
  });
}
