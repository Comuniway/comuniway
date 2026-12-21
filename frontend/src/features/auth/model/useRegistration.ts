'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import { useMutation, useQueryClient } from '@tanstack/react-query';

import {
  forumOverviewQueryKey,
  membersListQueryKey,
  userCreateMutation,
} from '@/shared/api/generated/@tanstack/react-query.gen';
import { AppRouter } from '@/shared/config/app-router';
import { authReturn } from '@/shared/lib/helpers/authReturn';

export const useRegistration = () => {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { suffix } = authReturn(useSearchParams().get('from'));
  const registrationMutate = useMutation({
    ...userCreateMutation(),
    gcTime: 0,
    retry: false,
    networkMode: 'always',
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: membersListQueryKey() });
      void queryClient.invalidateQueries({ queryKey: forumOverviewQueryKey() });
      // Creating a user does not issue a session cookie.
      router.replace(`${AppRouter.auth.login}&registered=1${suffix}`);
    },
  });

  return registrationMutate;
};
