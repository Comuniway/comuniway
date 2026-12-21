'use client';

import {
  dashboardComment,
  dashboardPost,
  useDashboardItems,
} from '../model/useDashboardItems';

import { DashboardCard } from './DashboardCard';

import { AppRouter } from '@/shared/config/app-router';

export function ProfileDashboard({ userId }: { userId: string }) {
  const { posts, comments, saved } = useDashboardItems(userId);
  return (
    <div className='grid min-w-0 grid-cols-1 content-start gap-y-5'>
      <DashboardCard
        href={AppRouter.profile.posts}
        title='Активные посты'
        query={posts}
        items={posts.data?.posts.map(dashboardPost) ?? []}
        emptyText='Вы ещё не публиковали посты.'
      />
      <DashboardCard
        href={AppRouter.profile.messages}
        title='Последние комментарии'
        query={comments}
        items={comments.data?.comments.map(dashboardComment) ?? []}
        emptyText='Вы ещё не оставляли комментарии.'
      />
      <DashboardCard
        href={AppRouter.favorites}
        title='Избранное'
        query={saved}
        items={saved.data?.posts.map(dashboardPost) ?? []}
        emptyText='Здесь появятся сохранённые посты.'
      />
    </div>
  );
}
