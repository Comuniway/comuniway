'use client';

import {
  LuEye,
  LuMessageSquare,
  LuMessagesSquare,
  LuThumbsUp,
} from 'react-icons/lu';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';

import LoadError from './LoadError';

import { categoryLabel } from '@/entities/category';
import { postListOptions } from '@/entities/post';
import { useViewerId } from '@/entities/session';

import { AppRouter } from '@/shared/config/app-router';
import { useSiteSettings } from '@/shared/config/site-settings';
import { formatTimeAgo } from '@/shared/lib/helpers/formatTimeAgo';
import { Button, ProfileAvatar, Tag, ViewAllLink } from '@/shared/ui';

export default function LatestPosts() {
  const { posts } = useSiteSettings();
  const { data, isPending, refetch } = useQuery(
    postListOptions(useViewerId(), { limit: 5 }),
  );

  return (
    <div className='w-full min-w-0 flex-1'>
      <div className='mb-8 flex flex-wrap items-center justify-between gap-5'>
        <h2 id='discussions-heading' className='text-xl font-bold lg:text-2xl'>
          Последние обсуждения
        </h2>
        <ViewAllLink href={AppRouter.posts.root} label='Перейти на форум' />
      </div>
      {isPending ? (
        <p role='status' className='text-gray-9e py-10'>
          Загружаем обсуждения…
        </p>
      ) : !data ? (
        <LoadError message='Не удалось загрузить обсуждения.' retry={refetch} />
      ) : !data.posts.length ? (
        <div className='bg-dark-1b/50 flex flex-col items-center gap-4 rounded-xl p-8 text-center'>
          <LuMessagesSquare className='text-purple-86' size={32} aria-hidden />
          <h3 className='text-xl font-bold'>
            {posts ? 'Начните первое обсуждение' : 'Обсуждений пока нет'}
          </h3>
          <p className='text-gray-9e'>
            Здесь появятся вопросы и публикации участников.
          </p>
          {posts && (
            <Button href={AppRouter.posts.new} size='sm'>
              Создать пост
            </Button>
          )}
        </div>
      ) : (
        <ul className='divide-y divide-white/10 overflow-hidden rounded-xl'>
          {data.posts.map(
            ({ id, title, category, author, createdAt, postStats }) => {
              const name = author.displayName || author.username;
              return (
                <li key={id}>
                  <Link
                    href={AppRouter.posts.getRoute(String(id))}
                    className='bg-dark-1b/50 hover:bg-dark-1b flex flex-col gap-3 px-5 py-5 transition-colors'
                  >
                    <div className='flex flex-wrap-reverse items-center justify-between gap-2'>
                      <h3 className='line-clamp-2 min-w-0 grow basis-64 text-lg font-semibold wrap-anywhere'>
                        {title}
                      </h3>
                      <Tag size='md' className='max-w-full'>
                        <span className='truncate'>
                          {categoryLabel(category)}
                        </span>
                      </Tag>
                    </div>
                    <div className='text-gray-9e flex flex-wrap items-center gap-x-3 gap-y-2 text-sm'>
                      <div className='flex min-w-0 items-center gap-2'>
                        <ProfileAvatar
                          authorName={name}
                          avatarUrl={author.avatarUrl}
                          width={24}
                          height={24}
                          className='size-6 shrink-0'
                        />
                        <span className='truncate'>{name}</span>
                      </div>
                      <time dateTime={createdAt}>
                        {formatTimeAgo(createdAt)}
                      </time>
                      <span className='ml-auto flex shrink-0 gap-3 tabular-nums'>
                        <span className='flex items-center gap-1.5'>
                          <LuThumbsUp size={16} aria-hidden />
                          <span className='sr-only'>Лайков</span>
                          {postStats.likesCount}
                        </span>
                        <span className='flex items-center gap-1.5'>
                          <LuMessageSquare size={16} aria-hidden />
                          <span className='sr-only'>Комментариев</span>
                          {postStats.commentsCount}
                        </span>
                        <span className='flex items-center gap-1.5'>
                          <LuEye size={16} aria-hidden />
                          <span className='sr-only'>Просмотров</span>
                          {postStats.viewsCount}
                        </span>
                      </span>
                    </div>
                  </Link>
                </li>
              );
            },
          )}
        </ul>
      )}
    </div>
  );
}
