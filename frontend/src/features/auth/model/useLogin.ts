'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import { useMutation, useQueryClient } from '@tanstack/react-query';

import { useAuthStore } from '@/entities/session';

import { authSecurityGet } from '@/shared/api/generated';
import {
  authLoginMutation,
  userMeOptions,
} from '@/shared/api/generated/@tanstack/react-query.gen';
import { moderationAvailable } from '@/shared/config/admin';
import { AppRouter } from '@/shared/config/app-router';
import { authReturn } from '@/shared/lib/helpers/authReturn';
import { completeGuestTransfer } from '@/shared/lib/helpers/guestDraft';

export const useLogin = () => {
  const queryClient = useQueryClient();
  const router = useRouter();
  const { route } = authReturn(useSearchParams().get('from'));

  const setStatus = useAuthStore((state) => state.actions.setStatus);

  const loginMutation = useMutation({
    ...authLoginMutation(),
    gcTime: 0,
    retry: false,
    networkMode: 'always',

    onSuccess: async (account) => {
      await queryClient.cancelQueries({ queryKey: userMeOptions().queryKey });
      completeGuestTransfer(route === AppRouter.posts.new ? account.id : null);
      queryClient.setQueryData(userMeOptions().queryKey, account);
      setStatus('authenticated');

      await queryClient.invalidateQueries({
        queryKey: userMeOptions().queryKey,
      });

      if (account.role === 'superAdmin' && moderationAvailable()) {
        const state = await authSecurityGet({ cache: 'no-store' }).catch(
          () => null,
        );
        if (!state?.data?.enabled) {
          router.replace(AppRouter.admin);
          return;
        }
      }
      router.replace(route);
    },

    onError: () => {
      setStatus('anonymous');
    },
  });

  return loginMutation;
};
