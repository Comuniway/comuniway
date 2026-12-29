'use client';

import { queryOptions } from '@tanstack/react-query';
import { z } from 'zod';

import { postGet, postsList, type PostsListData } from '@/shared/api/generated';
import {
  postGetQueryKey,
  postsListQueryKey,
} from '@/shared/api/generated/@tanstack/react-query.gen';

// The viewer scopes the client cache only. The API reads the session cookie.
type ViewerId = string | null | undefined;

// Partial cards have fallbacks. Reject malformed values before caching the page.
const count = z.int().nonnegative();
const postListSchema = z.object({
  totalCountEstimated: count,
  posts: z.array(
    z.object({
      id: z.int().positive(),
      title: z.string().optional(),
      category: z.string().optional(),
      createdAt: z.string().optional(),
      tags: z.array(z.string()).optional(),
      author: z
        .object({
          id: z.int().optional(),
          username: z.string().optional(),
          displayName: z.string().optional(),
        })
        .optional(),
      postStats: z
        .object({
          commentsCount: count.optional(),
          viewsCount: count.optional(),
          likesCount: count.optional(),
          liked: z.boolean().optional(),
          favorited: z.boolean().optional(),
        })
        .optional(),
    }),
  ),
});

export function postListOptions(
  viewerId: ViewerId,
  query: PostsListData['query'],
) {
  return queryOptions({
    queryKey: [...postsListQueryKey({ query }), viewerId] as const,
    queryFn: async ({ signal }) => {
      const { data } = await postsList({ query, signal, throwOnError: true });
      postListSchema.parse(data);
      return data;
    },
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
