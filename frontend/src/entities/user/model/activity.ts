'use client';

import { type QueryClient, useQuery } from '@tanstack/react-query';

import {
  myComments,
  myNotifications,
  unreadNotifications,
} from '@/shared/api/generated';
import {
  memberGetOptions,
  membersListQueryKey,
  myCommentsQueryKey,
  myNotificationsQueryKey,
  unreadNotificationsQueryKey,
} from '@/shared/api/generated/@tanstack/react-query.gen';

export function useMemberProfile(id: string | null | undefined) {
  const userId = Number(id);
  return useQuery({
    ...memberGetOptions({ path: { userId } }),
    enabled: Number.isInteger(userId) && userId > 0 && userId <= 2147483647,
    staleTime: 0,
    retry: false,
    meta: { memberProfile: true },
  });
}

export function invalidateMembers(client: QueryClient) {
  void client.invalidateQueries({ queryKey: membersListQueryKey() });
  void client.invalidateQueries({
    predicate: (query) => query.meta?.memberProfile === true,
  });
}

export function useMyComments(
  viewerId: string | null | undefined,
  page: number,
  limit: number,
) {
  const query = { page, limit };
  return useQuery({
    queryKey: [...myCommentsQueryKey({ query }), viewerId],
    queryFn: async ({ signal }) =>
      (await myComments({ query, signal, throwOnError: true })).data,
    enabled: !!viewerId,
    meta: { viewerId },
    staleTime: 0,
  });
}

export function useMyNotifications(
  viewerId: string | null | undefined,
  page: number,
  limit: number,
) {
  const query = { page, limit };
  return useQuery({
    queryKey: [...myNotificationsQueryKey({ query }), viewerId],
    queryFn: async ({ signal }) =>
      (await myNotifications({ query, signal, throwOnError: true })).data,
    enabled: !!viewerId,
    meta: { viewerId },
    staleTime: 0,
    refetchInterval: 60000,
  });
}

export function useUnreadCount(viewerId: string | null | undefined) {
  return useQuery({
    queryKey: [...unreadNotificationsQueryKey(), viewerId],
    queryFn: async ({ signal }) =>
      (await unreadNotifications({ signal, throwOnError: true })).data.unread,
    enabled: !!viewerId,
    meta: { viewerId },
    staleTime: 15000,
    refetchInterval: 60000,
    retry: false,
  });
}
