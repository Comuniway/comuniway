'use client';

import { useQuery } from '@tanstack/react-query';

import { dashboardComment, dashboardPost } from '../model/useDashboardItems';

import { DashboardCard } from './DashboardCard';

import { postListOptions } from '@/entities/post';
import { useViewerId } from '@/entities/session';
import { useMyComments } from '@/entities/user';

import {
  usePageNavigation,
  usePageNumber,
} from '@/shared/hooks/usePageNavigation';
import { Pagination } from '@/shared/ui';

const limit = 15;

export function CommentHistory() {
  const page = usePageNumber();
  const comments = useMyComments(useViewerId(), page, limit);
  const navigation = usePageNavigation(page, comments.data?.total, limit);
  return (
    <div>
      <DashboardCard
        title='Комментарии к постам'
        query={comments}
        items={comments.data?.comments.map(dashboardComment) ?? []}
        emptyText='Вы ещё не оставляли комментарии.'
      />
      <Pagination label='Страницы комментариев' {...navigation} />
    </div>
  );
}

export function MemberPosts({ authorId }: { authorId: number }) {
  const page = usePageNumber();
  const posts = useQuery(
    postListOptions(useViewerId(), { page, limit, authorId }),
  );
  const navigation = usePageNavigation(
    page,
    posts.data?.totalCountEstimated,
    limit,
  );
  return (
    <div className='min-w-0'>
      <DashboardCard
        title='Публикации'
        query={posts}
        items={posts.data?.posts.map(dashboardPost) ?? []}
        emptyText='Публикаций пока нет.'
      />
      <Pagination {...navigation} />
    </div>
  );
}
