'use client';

import {
  onlineManager,
  useIsMutating,
  useMutation,
  useQueryClient,
} from '@tanstack/react-query';

import { postDetailKey } from '@/entities/post';
import { useViewerId } from '@/entities/session';
import { invalidateMembers } from '@/entities/user';

import {
  type MessageAuthor,
  postAddComment,
  type PostCreateCommentRequest,
  type PostWithCommentsListResponse,
} from '@/shared/api/generated';
import {
  forumOverviewQueryKey,
  myCommentsQueryKey,
  postsListQueryKey,
} from '@/shared/api/generated/@tanstack/react-query.gen';

class UnconfirmedComment extends Error {}

const commentKey = (postId: number, viewer: string | null | undefined) =>
  ['add-comment', viewer, postId] as const;

export function useCommentPending(postId: number) {
  const viewer = useViewerId();
  return useIsMutating({ mutationKey: commentKey(postId, viewer) }) > 0;
}

export const useAddComment = (
  postId: number,
  author: MessageAuthor | null,
  onSent: (text: string) => void,
) => {
  const queryClient = useQueryClient();
  const viewer = useViewerId();
  const queryKey = postDetailKey(postId, viewer);
  const mutationKey = commentKey(postId, viewer);
  const pending = useCommentPending(postId);

  const mutation = useMutation({
    mutationKey,
    // Never queue a private draft for replay under a different session.
    networkMode: 'always',
    retry: false,
    gcTime: 0,
    mutationFn: async (body: PostCreateCommentRequest) => {
      if (!onlineManager.isOnline()) throw new Error('Offline');
      const { data } = await postAddComment({
        path: { postId },
        body,
        throwOnError: true,
      });
      if (!Number.isSafeInteger(data?.id) || data.id <= 0)
        throw new UnconfirmedComment();
    },
    onMutate: async (body) => {
      await queryClient.cancelQueries({ queryKey });

      const previous =
        queryClient.getQueryData<PostWithCommentsListResponse>(queryKey);

      if (previous && author) {
        const pendingId = -Date.now();
        queryClient.setQueryData<PostWithCommentsListResponse>(queryKey, {
          ...previous,
          postStats: {
            ...previous.postStats,
            commentsCount: previous.postStats.commentsCount + 1,
          },
          comments: [
            ...previous.comments,
            {
              id: pendingId,
              author,
              contentMd: body.contentMd,
              createdAt: new Date().toISOString(),
            },
          ],
        });
        return pendingId;
      }
    },
    onError: (_error, _variables, pendingId) => {
      if (pendingId === undefined) return;
      // Roll back only our optimistic entry. The account may have changed.
      queryClient.setQueryData<PostWithCommentsListResponse>(
        queryKey,
        (post) => {
          if (!post?.comments.some(({ id }) => id === pendingId)) return;
          return {
            ...post,
            comments: post.comments.filter(({ id }) => id !== pendingId),
            postStats: {
              ...post.postStats,
              commentsCount: Math.max(0, post.postStats.commentsCount - 1),
            },
          };
        },
      );
    },
    onSuccess: (_, body) => {
      onSent(body.contentMd);
      invalidateMembers(queryClient);
      void queryClient.invalidateQueries({ queryKey: myCommentsQueryKey() });
      void queryClient.invalidateQueries({ queryKey: postsListQueryKey() });
      void queryClient.invalidateQueries({ queryKey: forumOverviewQueryKey() });
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey }),
  });
  return {
    mutate: (body: PostCreateCommentRequest) => {
      // The next click may arrive before React renders the pending state.
      if (!queryClient.isMutating({ mutationKey })) mutation.mutate(body);
    },
    isPending: mutation.isPending || pending,
    error:
      mutation.error instanceof UnconfirmedComment
        ? 'Сервер не подтвердил отправку. Проверьте комментарии перед повтором.'
        : mutation.isError
          ? 'Не удалось отправить комментарий. Попробуйте ещё раз.'
          : null,
  };
};
