'use client';

import { useRouter } from 'next/navigation';
import { useMutation, useQueryClient } from '@tanstack/react-query';

import { postDetailKey } from '@/entities/post';
import { useViewerId } from '@/entities/session';
import { invalidateMembers } from '@/entities/user';

import type {
  PostListResponse,
  PostSetReactionData,
  PostWithCommentsListResponse,
} from '@/shared/api/generated';
import {
  myPostStatsQueryKey,
  postGetQueryKey,
  postSetReactionMutation,
  postsListQueryKey,
  tagsListQueryKey,
} from '@/shared/api/generated/@tanstack/react-query.gen';
import { useSiteSettings } from '@/shared/config/site-settings';
import { postLoginRoute } from '@/shared/lib/helpers/authReturn';

export function usePostReaction(postId: number) {
  const { likes } = useSiteSettings();
  const client = useQueryClient();
  const router = useRouter();
  const viewerId = useViewerId();
  const mutation = useMutation({
    ...postSetReactionMutation(),
    onSuccess: async (stats, { path }) => {
      // Only patch this account's caches. Other sessions must never inherit these flags.
      client.setQueryData<PostWithCommentsListResponse>(
        postDetailKey(postId, viewerId),
        (post) => post && { ...post, postStats: stats },
      );
      client.setQueriesData<PostListResponse>(
        {
          queryKey: postsListQueryKey(),
          predicate: (query) => query.meta?.viewerId === viewerId,
        },
        (data) =>
          data && {
            ...data,
            posts: data.posts.map((post) =>
              post.id === postId ? { ...post, postStats: stats } : post,
            ),
          },
      );
      void client.invalidateQueries({ queryKey: myPostStatsQueryKey() });
      void client.invalidateQueries({
        queryKey: postGetQueryKey({ path: { postId } }),
        refetchType: 'none',
      });
      void client.invalidateQueries({
        queryKey: postsListQueryKey(),
        refetchType: 'none',
      });
      if (path.reaction === 'favorite') {
        const query = { favorites: true };
        await Promise.all([
          client.invalidateQueries({ queryKey: postsListQueryKey({ query }) }),
          client.invalidateQueries({ queryKey: tagsListQueryKey({ query }) }),
        ]);
      } else {
        invalidateMembers(client);
        // A post can move across page boundaries after the ranking changes.
        await Promise.all(
          (['likes', 'popular'] as const).map((sortBy) =>
            client.invalidateQueries({
              queryKey: postsListQueryKey({ query: { sortBy } }),
            }),
          ),
        );
      }
    },
  });

  function setReaction(
    reaction: PostSetReactionData['path']['reaction'],
    active: boolean,
  ) {
    if (reaction === 'like' && !likes) return;
    if (viewerId === null) {
      router.push(postLoginRoute(postId));
      return;
    }
    if (!viewerId || mutation.isPending) return;
    mutation.mutate({ path: { postId, reaction }, body: { active } });
  }

  return {
    setReaction,
    likesEnabled: likes,
    busy: viewerId === undefined || mutation.isPending,
    failed: mutation.isError && !!viewerId,
  };
}
