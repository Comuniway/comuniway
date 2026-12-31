'use client';

import { HTMLAttributes } from 'react';
import Image from 'next/image';
import { useSearchParams } from 'next/navigation';

import { newPostRoute } from '@/entities/category';

import notfoundresp from '@/shared/assets/images/not-found-resp.png';
import { useSiteSettings } from '@/shared/config/site-settings';
import { cn } from '@/shared/lib/classNames';
import { Button, Tile } from '@/shared/ui';

export function NotFoundResp(
  props: Omit<HTMLAttributes<HTMLDivElement>, 'color'>,
) {
  const { className, ...restAttrs } = props;
  const category = useSearchParams().get('category');
  const { posts } = useSiteSettings();
  return (
    <Tile
      color='bordered'
      size='compact'
      className={cn('relative flex h-100 flex-col gap-y-5', className)}
      {...restAttrs}
    >
      <Image
        src={notfoundresp}
        alt=''
        className='pointer-events-none absolute right-0.5 bottom-0 -z-1 opacity-50'
      />
      <h2 className='text-lg font-bold'>Не нашли ответа?</h2>
      <p className='text-gray-9e'>
        {posts
          ? 'Задайте свой вопрос сообществу прямо сейчас'
          : 'Попробуйте изменить поисковый запрос или фильтры.'}
      </p>
      {posts && (
        <Button
          size='lg'
          href={newPostRoute(category)}
          className='w-full 2xl:ml-auto 2xl:w-fit'
        >
          Создать новый пост
        </Button>
      )}
    </Tile>
  );
}
