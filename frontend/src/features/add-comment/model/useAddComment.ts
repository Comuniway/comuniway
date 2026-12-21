'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';

import { postDetailKey } from '@/entities/post';
import { useViewerId } from '@/entities/session';
import { invalidateMembers } from '@/entities/user';

import type {
  MessageAuthor,
  PostWithCommentsListResponse,
} from '@/shared/api/generated';
import {
  forumOverviewQueryKey,
  myCommentsQueryKey,
  postAddCommentMutation,
  postsListQueryKey,
} from '@/shared/api/generated/@tanstack/react-query.gen';

interface AddCommentContext {
  previous?: PostWithCommentsListResponse;
}

export const useAddComment = (postId: number, author: MessageAuthor | null) => {
  const queryClient = useQueryClient();
  const queryKey = postDetailKey(postId, useViewerId());
  const { mutationFn } = postAddCommentMutation();

  return useMutation({
    mutationFn,
    onMutate: async ({ body }): Promise<AddCommentContext> => {
      await queryClient.cancelQueries({ queryKey });

      const previous =
        queryClient.getQueryData<PostWithCommentsListResponse>(queryKey);

      if (previous && author) {
        queryClient.setQueryData<PostWithCommentsListResponse>(queryKey, {
          ...previous,
          postStats: {
            ...previous.postStats,
            commentsCount: previous.postStats.commentsCount + 1,
          },
          comments: [
            ...previous.comments,
            {
              id: -Date.now(),
              author,
              contentMd: body.contentMd,
              createdAt: new Date().toISOString(),
            },
          ],
        });
      }

      return { previous };
    },
    onError: (_error, _variables, context) => {
      if (context?.previous) {
        queryClient.setQueryData(queryKey, context.previous);
      }
    },
    onSuccess: () => {
      invalidateMembers(queryClient);
      void queryClient.invalidateQueries({ queryKey: myCommentsQueryKey() });
      void queryClient.invalidateQueries({ queryKey: postsListQueryKey() });
      void queryClient.invalidateQueries({ queryKey: forumOverviewQueryKey() });
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey }),
  });
};
