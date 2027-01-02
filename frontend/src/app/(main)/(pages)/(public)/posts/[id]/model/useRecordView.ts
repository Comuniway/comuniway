'use client';

import { useEffect, useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';

import {
  type PostListResponse,
  postView,
  type PostWithCommentsListResponse,
} from '@/shared/api/generated';
import {
  postGetQueryKey,
  postsListQueryKey,
} from '@/shared/api/generated/@tanstack/react-query.gen';

// GETs may be preloaded or refetched for a reaction. Only a visible, rendered post counts.
export default function useRecordView(postId: number | undefined) {
  const lastOpened = useRef<number | null>(null);
  const client = useQueryClient();
  useEffect(() => {
    if (!postId) return;
    const record = () => {
      if (
        document.visibilityState !== 'visible' ||
        lastOpened.current === postId
      )
        return;
      lastOpened.current = postId;
      void postView({ path: { postId } }).then(({ data }) => {
        if (!data) return;
        const bump = <T extends { postStats: { viewsCount: number } }>(
          post: T,
        ): T => ({
          ...post,
          postStats: {
            ...post.postStats,
            viewsCount: Math.max(
              post.postStats?.viewsCount ?? 0,
              data.viewsCount,
            ),
          },
        });
        client.setQueriesData<PostWithCommentsListResponse>(
          { queryKey: postGetQueryKey({ path: { postId } }) },
          (old) => old && bump(old),
        );
        client.setQueriesData<PostListResponse>(
          { queryKey: postsListQueryKey() },
          (old) =>
            old && {
              ...old,
              posts: old.posts.map((post) =>
                post.id === postId ? bump(post) : post,
              ),
            },
        );
        void client.invalidateQueries({
          queryKey: postsListQueryKey({ query: { sortBy: 'views' } }),
          refetchType: 'none',
        });
      });
    };
    record();
    document.addEventListener('visibilitychange', record);
    return () => document.removeEventListener('visibilitychange', record);
  }, [postId, client]);
}
