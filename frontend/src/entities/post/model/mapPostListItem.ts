import { Post } from './post.types';

import type { PostListItem } from '@/shared/api/generated';

export const mapPostListItem = (post: PostListItem): Post => ({
  id: post.id,
  tags: post.tags ?? [],
  stats:
    post.postStats?.liked != null &&
    post.postStats.favorited != null &&
    post.postStats.likesCount != null
      ? post.postStats
      : undefined,
  avatarUrl: post.author?.avatarUrl ?? '',
  title: post.title?.trim() || 'Пост без названия',
  authorId: post.author?.id,
  authorName:
    post.author?.displayName?.trim() ||
    post.author?.username?.trim() ||
    'Автор не указан',
  category: post.category || 'Без раздела',
  commentsCount: post.postStats?.commentsCount ?? 0,
  views: post.postStats?.viewsCount ?? 0,
  createdAt: Number.isFinite(Date.parse(post.createdAt))
    ? post.createdAt
    : undefined,
});
