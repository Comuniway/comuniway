'use client';

import { queryOptions } from '@tanstack/react-query';

import { postGet, postsList, type PostsListData } from '@/shared/api/generated';
import {
  postGetQueryKey,
  postsListQueryKey,
} from '@/shared/api/generated/@tanstack/react-query.gen';

// The viewer scopes the client cache only. The API reads the session cookie.
type ViewerId = string | null | undefined;

export function postListOptions(
  viewerId: ViewerId,
  query: PostsListData['query'],
) {
  return queryOptions({
    queryKey: [...postsListQueryKey({ query }), viewerId] as const,
    queryFn: async ({ signal }) =>
      (await postsList({ query, signal, throwOnError: true })).data,
    enabled: viewerId !== undefined && (!query?.favorites || !!viewerId),
    meta: { viewerId },
  });
}

export const postDetailKey = (postId: number, viewerId: ViewerId) =>
  [...postGetQueryKey({ path: { postId } }), viewerId] as const;

export function postDetailOptions(viewerId: ViewerId, postId: number) {
  return queryOptions({
    queryKey: postDetailKey(postId, viewerId),
    queryFn: async ({ signal }) =>
      (await postGet({ path: { postId }, signal, throwOnError: true })).data,
    enabled: viewerId !== undefined && Number.isInteger(postId) && postId > 0,
    meta: { viewerId },
  });
}
