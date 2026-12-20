'use client';

import { useQuery } from '@tanstack/react-query';

import type { DashboardItemTypes } from './dashboard-item.types';

import { categoryLabel } from '@/entities/category';
import { postListOptions } from '@/entities/post';
import { useViewerId } from '@/entities/session';
import { useMyComments } from '@/entities/user';

import type { MyComment, PostListItem } from '@/shared/api/generated';

export const dashboardPost = (post: PostListItem): DashboardItemTypes => ({
  id: String(post.id),
  title: post.title,
  category: categoryLabel(post.category),
  updatedAt: post.updatedAt ?? post.createdAt,
  views: post.postStats.viewsCount,
  commentsCount: post.postStats.commentsCount,
});

export const dashboardComment = (comment: MyComment): DashboardItemTypes => ({
  id: String(comment.postId),
  messageId: String(comment.id),
  message: comment.contentMd,
  title: comment.title,
  category: categoryLabel(comment.category),
  updatedAt: comment.createdAt,
  views: comment.viewsCount,
  commentsCount: comment.commentsCount,
});

export function useDashboardItems(userId: string) {
  const viewerId = useViewerId();
  const posts = useQuery(
    postListOptions(viewerId, {
      authorId: Number(userId),
      limit: 3,
      sortBy: 'last_activity',
    }),
  );
  const comments = useMyComments(viewerId, 1, 3);
  const saved = useQuery(
    postListOptions(viewerId, { favorites: true, limit: 3 }),
  );
  return { posts, comments, saved };
}
