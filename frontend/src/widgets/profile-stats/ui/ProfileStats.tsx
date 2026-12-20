'use client';

import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';

import { useViewerId } from '@/entities/session';

import { myPostStats } from '@/shared/api/generated';
import { myPostStatsQueryKey } from '@/shared/api/generated/@tanstack/react-query.gen';
import { AppRouter } from '@/shared/config/app-router';
import { cn } from '@/shared/lib/classNames';
import { formatInt } from '@/shared/lib/helpers/formatInt';
import { Tile } from '@/shared/ui';

export function ProfileStats({ rank }: { rank: number }) {
  const viewerId = useViewerId();
  const { data, isError, refetch } = useQuery({
    queryKey: [...myPostStatsQueryKey(), viewerId],
    queryFn: async ({ signal }) =>
      (await myPostStats({ signal, throwOnError: true })).data,
    enabled: !!viewerId,
    meta: { viewerId },
    staleTime: 0,
  });
  const count = (value?: number) =>
    value === undefined ? '—' : formatInt(value);
  const stats = [
    {
      id: 'rank',
      quantity: formatInt(rank),
      label: 'Ранг',
    },
    {
      id: 'posts-quantity',
      quantity: count(data?.postsCount),
      label: 'Посты',
      href: AppRouter.profile.posts,
    },
    {
      id: 'likes',
      quantity: count(data?.likesGiven),
      label: 'Поставлено лайков',
    },
    {
      id: 'recived-likes',
      quantity: count(data?.likesReceived),
      label: 'Получено лайков',
    },
    {
      id: 'bookmarks',
      quantity: count(data?.favoritesCount),
      label: 'Избранное',
      href: AppRouter.favorites,
    },
  ];
  return (
    <section>
      <Tile color='solid'>
        <ul
          className={cn(
            'grid grid-cols-1 gap-y-4',
            'sm:grid-cols-2 sm:gap-5',
            'lg:divide-gray-9e/10 lg:flex lg:divide-x',
          )}
        >
          {stats.map(({ id, label, quantity, href }) => (
            <li
              key={id}
              className={cn(
                'border-gray-9e/10 rounded-xl px-4 py-4 text-center',
                'sm:rounded-2xl sm:last:col-span-2',
                'max-lg:bg-gray-9e/5 max-lg:border-gray-9e/10 max-lg:border max-lg:shadow-2xl',
                'lg:flex-1 lg:rounded-none lg:py-2.5',
              )}
            >
              <h2 className='text-2xl font-bold'>{quantity}</h2>
              <p className='text-gray-9e text-sm whitespace-nowrap'>
                {href ? (
                  <Link className='text-pink-d5 hover:underline' href={href}>
                    {label}
                  </Link>
                ) : (
                  label
                )}
              </p>
            </li>
          ))}
        </ul>
        {isError && (
          <button
            type='button'
            className='text-pink-d5 mt-3'
            onClick={() => void refetch()}
          >
            Загрузить статистику повторно
          </button>
        )}
      </Tile>
    </section>
  );
}
