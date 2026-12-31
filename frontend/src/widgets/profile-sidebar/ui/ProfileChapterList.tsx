'use client';

import { HTMLAttributes } from 'react';

import { profileChapters } from '../model/profile-chapters';

import { ProfileChapterItem } from './ProfileChapterItem';

import { useViewerId } from '@/entities/session';
import { useUnreadCount } from '@/entities/user';

import { moderationAvailable } from '@/shared/config/admin';
import { AppRouter } from '@/shared/config/app-router';
import { cn } from '@/shared/lib/classNames';
import { Tile } from '@/shared/ui';

export function ProfileChapterList(props: HTMLAttributes<HTMLDivElement>) {
  const hasUnreadNotifications = (useUnreadCount(useViewerId()).data ?? 0) > 0;
  return (
    <Tile
      radius='md'
      className={cn(
        // До xl меню — просто ряд вкладок без плитки
        'overflow-hidden max-xl:border-0 max-xl:bg-transparent max-xl:p-0',
        props.className,
      )}
    >
      <ul className='grid grid-cols-2 sm:grid-cols-3 lg:flex lg:flex-wrap xl:flex-col xl:gap-y-2.5'>
        {profileChapters.map((item) => {
          if (
            (item.id === 'moderation' || item.id === 'support') &&
            !moderationAvailable()
          )
            return null;
          const isNotificationTab = item.href === AppRouter.notification;

          return (
            <ProfileChapterItem
              key={item.id}
              {...item}
              hasNotifications={
                isNotificationTab ? hasUnreadNotifications : undefined
              }
            />
          );
        })}
      </ul>
    </Tile>
  );
}
