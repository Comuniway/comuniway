import { HTMLAttributes } from 'react';
import Link from 'next/link';

import { Post } from '../model/post.types';

import { PostBadges } from './PostBadges';

import { AppRouter } from '@/shared/config/app-router';
import { cn } from '@/shared/lib/classNames';
import { formatCount } from '@/shared/lib/helpers/formatCount';
import { formatInt } from '@/shared/lib/helpers/formatInt';
import { formatTimeAgo } from '@/shared/lib/helpers/formatTimeAgo';
import { ProfileAvatar, Tag } from '@/shared/ui';

interface PostCardProps extends HTMLAttributes<HTMLElement> {
  post: Post;
}

export const PostCard = ({
  className,
  children,
  post: {
    pinned,
    locked,
    avatarUrl,
    id,
    authorId,
    authorName,
    commentsCount,
    category,
    title,
    views,
    createdAt,
  },
  ...restAttrs
}: PostCardProps) => (
  <article className={cn(className)} aria-label={title} {...restAttrs}>
    <header className='flex min-w-0 gap-x-4 lg:items-center'>
      <ProfileAvatar
        aria-hidden
        authorName={authorName}
        avatarUrl={avatarUrl}
        width={50}
        height={50}
        className='mt-2 size-12.5 lg:mt-0'
      />
      <div className='grid min-w-0 grid-cols-1 gap-y-2.25'>
        <PostBadges pinned={pinned} locked={locked} />
        <h2 className='line-clamp-2 max-w-65 text-start text-lg leading-5.5 wrap-anywhere 2xl:max-w-80'>
          <Link
            href={AppRouter.posts.getRoute(String(id))}
            className='focus-visible:underline focus-visible:decoration-2 focus-visible:underline-offset-2'
          >
            {title}
          </Link>
        </h2>
        <Tag size='lg' className='max-w-full md:hidden'>
          <span className='truncate'>{category}</span>
        </Tag>
        <div className='text-gray-9e flex flex-wrap items-center gap-x-1.5'>
          {authorId ? (
            <Link
              className='hover:text-purple-86 truncate'
              href={AppRouter.user.getRoute(String(authorId))}
            >
              {authorName}
            </Link>
          ) : (
            <p className='truncate'>{authorName}</p>
          )}
          {createdAt && (
            <>
              <span className='bg-gray-9e size-0.75 rounded-full' />
              <time dateTime={createdAt} suppressHydrationWarning>
                {formatTimeAgo(createdAt)}
              </time>
            </>
          )}
        </div>
        <div className='text-gray-9e flex flex-wrap gap-x-5 gap-y-1 whitespace-nowrap lg:hidden'>
          <span>
            {formatCount(
              commentsCount,
              'комментарий',
              'комментария',
              'комментариев',
            )}
          </span>
          <span>
            {formatCount(views, 'просмотр', 'просмотра', 'просмотров')}
          </span>
        </div>
        {children}
      </div>
    </header>
    <Tag
      size='lg'
      className='hidden max-w-full md:inline-flex md:justify-self-center xl:px-2'
    >
      <span className='truncate'>{category}</span>
    </Tag>
    <span className='hidden text-lg lg:inline'>
      <span className='sr-only'>Комментариев </span>
      {commentsCount}
    </span>
    <span className='hidden whitespace-nowrap lg:inline'>
      <span className='sr-only'>Просмотров </span>
      {formatInt(views)}
    </span>
  </article>
);
