import { LuAward, LuLockKeyhole } from 'react-icons/lu';
import Link from 'next/link';

import type { Achievement } from '@/shared/api/generated';
import { AppRouter } from '@/shared/config/app-router';
import { cn } from '@/shared/lib/classNames';
import { Tile } from '@/shared/ui';

export function ProfileAchivements({
  achievements,
  own = false,
  details = false,
}: {
  achievements: Achievement[];
  own?: boolean;
  details?: boolean;
}) {
  const badges = details
    ? achievements
    : achievements.filter((item) => item.earned);
  if (!badges.length && !own) return null;
  return (
    <Tile className='flex min-w-0 flex-col gap-y-5'>
      {!details && (
        <h3 className='text-lg font-bold'>
          {own ? (
            <Link href={AppRouter.award} className='hover:underline'>
              Достижения
            </Link>
          ) : (
            'Достижения'
          )}
        </h3>
      )}
      {badges.length ? (
        <ul className={cn('grid gap-4', details && 'md:grid-cols-3')}>
          {badges.map(({ id, name, description, earned }) => {
            const Icon = earned ? LuAward : LuLockKeyhole;
            return (
              <li
                key={id}
                className={cn(
                  'flex items-center gap-x-3',
                  details && 'bg-dark-0e/60 rounded-2xl p-4',
                )}
              >
                <Icon
                  className={cn(
                    'shrink-0',
                    earned ? 'text-purple-86' : 'text-gray-9e',
                  )}
                  size={details ? 36 : 24}
                  aria-hidden
                />
                <div>
                  <p className='font-semibold'>{name}</p>
                  {details && (
                    <>
                      <p className='text-gray-9e text-sm'>{description}</p>
                      <p
                        className={cn(
                          'mt-2 text-sm',
                          earned ? 'text-purple-86' : 'text-gray-9e',
                        )}
                      >
                        {earned ? 'Получено' : 'Пока не получено'}
                      </p>
                    </>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className='text-gray-9e'>
          Здесь появятся ваши достижения на форуме.
        </p>
      )}
      {own && !details && (
        <Link className='text-purple-86 hover:underline' href={AppRouter.award}>
          Все достижения
        </Link>
      )}
    </Tile>
  );
}
