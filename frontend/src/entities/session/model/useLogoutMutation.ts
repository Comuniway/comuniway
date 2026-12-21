'use client';

import { useRouter } from 'next/navigation';
import { useMutation, useQueryClient } from '@tanstack/react-query';

import { useAuthStore } from './auth.store';

import { authLogout, authLogoutAll } from '@/shared/api/generated';
import { userMeQueryKey } from '@/shared/api/generated/@tanstack/react-query.gen';
import { AppRouter } from '@/shared/config/app-router';

export const useLogoutMutation = () => {
  const queryClient = useQueryClient();
  const authActions = useAuthStore((s) => s.actions);

  const router = useRouter();

  return useMutation({
    retry: false,
    networkMode: 'always',
    mutationFn: async ({ all = false }: { all?: boolean }) => {
      if (all) await authLogoutAll({ throwOnError: true });
      else await authLogout({ throwOnError: true });
    },
    onSuccess: () => {
      authActions.logout();

      queryClient.removeQueries({ queryKey: userMeQueryKey() });
      queryClient.removeQueries({
        predicate: (query) => !!query.meta?.viewerId,
      });

      router.replace(AppRouter.main);
    },
  });
};
