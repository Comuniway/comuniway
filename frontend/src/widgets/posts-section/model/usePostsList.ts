'use client';

import { useQuery } from '@tanstack/react-query';

import type { PostsFiltrationTypes } from '@/features/posts-filtration';

import { categoryLabel } from '@/entities/category';
import { mapPostListItem, postListOptions } from '@/entities/post';
import { useViewerId } from '@/entities/session';

import type { PostsListData } from '@/shared/api/generated';

const POSTS_PAGE_LIMIT = 20;

export const usePostsList = (
  page: number,
  category: string | undefined,
  tags: string[],
  scope: Pick<
    NonNullable<PostsListData['query']>,
    'favorites' | 'authorId' | 'q' | 'type'
  >,
  filters?: PostsFiltrationTypes,
) =>
  useQuery({
    ...postListOptions(
      useViewerId(),
      {
        page,
        limit: POSTS_PAGE_LIMIT,
        category,
        ...filters,
        ...scope,
        tags: tags.length ? tags : undefined,
      },
      'cards',
    ),
    select: (data) => ({
      posts: data.posts.map((post) =>
        mapPostListItem({ ...post, category: categoryLabel(post.category) }),
      ),
      totalCount: data.totalCountEstimated,
      totalPages: Math.max(
        1,
        Math.ceil(data.totalCountEstimated / POSTS_PAGE_LIMIT),
      ),
    }),
  });
