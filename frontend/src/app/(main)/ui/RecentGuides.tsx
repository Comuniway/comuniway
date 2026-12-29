'use client';

import { LuBookOpenText } from 'react-icons/lu';
import Image from 'next/image';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';

import LoadError from './LoadError';

import { categoryLabel } from '@/entities/category';
import { postListOptions } from '@/entities/post';
import { useViewerId } from '@/entities/session';

import { AppRouter } from '@/shared/config/app-router';
import { isMediaUrl } from '@/shared/guards/isMediaUrl';
import { formatTimeAgo } from '@/shared/lib/helpers/formatTimeAgo';
import { getFileType } from '@/shared/lib/helpers/getFileTypes';
import { Tag } from '@/shared/ui';

export default function RecentGuides() {
  const { data, isPending, refetch } = useQuery(
    postListOptions(useViewerId(), { type: 'Гайд', limit: 4 }, 'home'),
  );
  if (isPending || data?.posts.length === 0) return null;

  return (
    <section aria-labelledby='guides-heading' className='mt-16'>
      <h2 id='guides-heading' className='mb-8 text-xl font-bold lg:text-2xl'>
        <Link className='hover:text-purple-86' href={AppRouter.blog.root}>
          Гайды сообщества
        </Link>
      </h2>
      {!data ? (
        <LoadError message='Не удалось загрузить гайды.' retry={refetch} />
      ) : (
        <ul className='grid grid-cols-1 gap-5 sm:grid-cols-2 xl:grid-cols-4'>
          {data.posts.map(
            ({ id, category, title, createdAt, author, files }) => {
              const cover = files?.find(
                (url) => isMediaUrl(url) && getFileType(url) === 'image',
              );
              return (
                <li key={id} className='min-w-0'>
                  <Link
                    href={AppRouter.posts.getRoute(String(id))}
                    className='bg-dark-1b group flex h-full flex-col overflow-hidden rounded-2xl'
                  >
                    <div className='bg-gradient-purple-2 text-purple-86 relative grid h-40 place-items-center'>
                      {cover ? (
                        <Image
                          src={cover}
                          alt=''
                          fill
                          className='object-cover'
                        />
                      ) : (
                        <LuBookOpenText size={54} aria-hidden />
                      )}
                    </div>
                    <div className='flex flex-1 flex-col items-start gap-3 p-5'>
                      <Tag size='md' className='max-w-full'>
                        <span className='truncate'>
                          {categoryLabel(category)}
                        </span>
                      </Tag>
                      <h3 className='group-hover:text-purple-86 line-clamp-3 text-lg leading-snug font-bold wrap-anywhere transition-colors'>
                        {title}
                      </h3>
                      <p className='text-gray-9e mt-auto text-sm wrap-anywhere'>
                        {author.displayName || author.username} ·{' '}
                        <time dateTime={createdAt}>
                          {formatTimeAgo(createdAt)}
                        </time>
                      </p>
                    </div>
                  </Link>
                </li>
              );
            },
          )}
        </ul>
      )}
    </section>
  );
}
