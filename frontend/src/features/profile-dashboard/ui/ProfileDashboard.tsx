import { useQuery } from '@tanstack/react-query';

import { useDashboardItems } from '../model/useDashboardItems';

import { DashboardCard } from './DashboardCard';
import { DashboardSkeleton } from './DashboardSkeleton';

import { categoryLabel } from '@/entities/category';
import { postListOptions } from '@/entities/post';
import { useViewerId } from '@/entities/session';
import { User } from '@/entities/user';

import { AppRouter } from '@/shared/config/app-router';

export function ProfileDashboard(_: { userId: User['id'] }) {
  const { dashboardItems, isLoading, error, status } = useDashboardItems();
  const saved = useQuery(
    postListOptions(useViewerId(), { favorites: true, limit: 3 }),
  );

  if (isLoading || !dashboardItems) {
    return <DashboardSkeleton />;
  }

  if (error) {
    return (
      <div className='flex items-center justify-center'>
        <p>
          <span className='text-2xl font-bold'>{status}:</span>
          {error.message}
        </p>
      </div>
    );
  }
  return (
    <div className='flex flex-col gap-y-5'>
      <DashboardCard
        href={AppRouter.profile.posts}
        title='Активные посты'
        items={dashboardItems.activePosts}
      />
      <DashboardCard
        href={AppRouter.profile.messages}
        title='Последние сообщения'
        items={dashboardItems.lastComments}
      />
      <DashboardCard
        href={AppRouter.favorites}
        getItemHref={AppRouter.posts.getRoute}
        title='Избранное'
        emptyText={
          saved.isPending
            ? 'Загрузка…'
            : saved.isError
              ? 'Не удалось загрузить избранное.'
              : 'Здесь появятся сохранённые посты.'
        }
        items={
          saved.data?.posts.map((post) => ({
            id: String(post.id),
            title: post.title,
            category: categoryLabel(post.category),
            updatedAt: post.updatedAt ?? post.createdAt,
            views: post.postStats.viewsCount,
            commentsCount: post.postStats.commentsCount,
          })) ?? []
        }
      />
    </div>
  );
}
