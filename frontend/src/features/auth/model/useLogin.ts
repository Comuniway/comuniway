'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import { useMutation, useQueryClient } from '@tanstack/react-query';

import { useAuthStore } from '@/entities/session';

import {
  authLoginMutation,
  userMeOptions,
} from '@/shared/api/generated/@tanstack/react-query.gen';
import { authReturn } from '@/shared/lib/helpers/authReturn';

export const useLogin = () => {
  const queryClient = useQueryClient();
  const router = useRouter();
  const { route } = authReturn(useSearchParams().get('from'));

  const setStatus = useAuthStore((state) => state.actions.setStatus);

  const loginMutation = useMutation({
    ...authLoginMutation(),

    onMutate: () => {
      setStatus('loading');
    },

    onSuccess: async () => {
      setStatus('authenticated');

      await queryClient.invalidateQueries({
        queryKey: userMeOptions().queryKey,
      });

      router.replace(route);
    },

    onError: () => {
      setStatus('anonymous');
    },
  });

  return loginMutation;
};
