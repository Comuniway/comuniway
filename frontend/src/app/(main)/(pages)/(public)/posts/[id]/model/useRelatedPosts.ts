'use client';

import { useQuery } from '@tanstack/react-query';

import { RelatedPost } from './post-details.types';

import { postListOptions } from '@/entities/post';
import { useViewerId } from '@/entities/session';

import { formatInt } from '@/shared/lib/helpers/formatInt';

const RELATED_POSTS_COUNT = 3;

const useRelatedPosts = (postId: number, category?: string) => {
  const options = postListOptions(useViewerId(), {
    limit: RELATED_POSTS_COUNT + 1,
    category,
  });
  return useQuery({
    ...options,
    enabled: Boolean(category) && options.enabled,
    select: (data): RelatedPost[] =>
      data.posts
        .filter((post) => post.id !== postId && post.category === category)
        .slice(0, RELATED_POSTS_COUNT)
        .map((post) => ({
          id: String(post.id),
          title: post.title,
          position: post.id,
          commentsCount: post.postStats.commentsCount,
          views: formatInt(post.postStats.viewsCount),
        })),
  });
};

export default useRelatedPosts;
