'use client';

import { ReactNode, useEffect, useMemo } from 'react';
import { useQueryClient } from '@tanstack/react-query';

import useInterceptor from './useInterceptor';

import {
  saveSessionSnapshot,
  SESSION_SNAPSHOT_KEY,
  useAuthStore,
  ViewerIdContext,
} from '@/entities/session';
import { mapAuthMeToUser, useAuthMeQuery } from '@/entities/user';

import { userMeQueryKey } from '@/shared/api/generated/@tanstack/react-query.gen';
import { isApiUrl } from '@/shared/guards/isApiUrl.guard';

const InterceptorProvider = ({ children }: { children: ReactNode }) => {
  useInterceptor();

  const status = useAuthStore((state) => state.status);
  const queryClient = useQueryClient();
  const { setStatus } = useAuthStore.getState().actions;

  const isEnabled = status === 'loading' || status === 'authenticated';

  const { data, isError } = useAuthMeQuery({
    enabled: isEnabled,
  });
  // Только профиль, без объекта с accessToken: в снимок не должно попадать
  // ничего, что лежит рядом с токеном.
  const userData = useMemo(() => (data ? mapAuthMeToUser(data) : null), [data]);

  useEffect(() => {
    if (status === 'anonymous') {
      queryClient.removeQueries({ queryKey: userMeQueryKey() });
      queryClient.removeQueries({
        predicate: (query) => !!query.meta?.viewerId,
      });
    }
  }, [status, queryClient]);

  useEffect(() => {
    if (status !== 'loading') return;
    if (userData) setStatus('authenticated');
    else if (isError) setStatus('anonymous');
  }, [status, userData, isError, setStatus]);

  useEffect(() => {
    // Cookies are shared across tabs. Resolve the new viewer before rendering private pages.
    function onSessionChange(event: StorageEvent) {
      if (event.key !== SESSION_SNAPSHOT_KEY) return;
      const queryKey = userMeQueryKey();
      if (
        event.newValue &&
        event.oldValue &&
        useAuthStore.getState().status === 'authenticated'
      ) {
        // Profile name or photo changed. Revalidate without dropping an open editor.
        void queryClient.invalidateQueries({ queryKey });
        return;
      }
      setStatus('loading');
      queryClient.removeQueries({
        predicate: (query) => !!query.meta?.viewerId,
      });
      void queryClient.resetQueries({ queryKey });
    }

    window.addEventListener('storage', onSessionChange);
    return () => window.removeEventListener('storage', onSessionChange);
  }, [queryClient, setStatus]);

  // Снимок для следующей полной перезагрузки: хедер покажет профиль сразу,
  // не дожидаясь /user/me. Аватарку берём ту же, что выберет ProfileAvatar.
  useEffect(() => {
    if (status !== 'authenticated' || !userData) return;

    saveSessionSnapshot({
      name: userData.name,
      avatarUrl: isApiUrl(userData.avatarUrl) ? userData.avatarUrl : null,
    });
  }, [status, userData]);

  const viewerId =
    status === 'anonymous'
      ? null
      : status === 'authenticated'
        ? userData?.id
        : undefined;
  return (
    <ViewerIdContext.Provider value={viewerId}>
      {children}
    </ViewerIdContext.Provider>
  );
};

export default InterceptorProvider;
