import Link from 'next/link';

import type { DashboardItemTypes } from '../model/dashboard-item.types';

import { DashboardItem } from './DashboardItem';
import { DashboardSkeleton } from './DashboardSkeleton';

import { Tile } from '@/shared/ui';

interface DashboardCardProps {
  title: string;
  href?: string;
  emptyText: string;
  items: DashboardItemTypes[];
  query: {
    isPending: boolean;
    isError: boolean;
    refetch: () => Promise<unknown>;
  };
}

export function DashboardCard({
  title,
  href,
  emptyText,
  items,
  query,
}: DashboardCardProps) {
  return (
    <Tile size='lg' className='grid min-w-0 grid-cols-1 content-start gap-y-5'>
      <div className='flex flex-wrap justify-between gap-2'>
        <h3 className='text-lg font-bold'>{title}</h3>
        {href && (
          <Link
            href={href}
            className='text-purple-86 text-base hover:underline'
            aria-label={`Смотреть все — ${title}`}
          >
            Смотреть все
          </Link>
        )}
      </div>
      {query.isPending ? (
        <DashboardSkeleton />
      ) : query.isError ? (
        <p role='alert' className='text-gray-9e'>
          Не удалось загрузить список.{' '}
          <button
            type='button'
            className='text-pink-d5 hover:underline'
            onClick={() => void query.refetch()}
          >
            Повторить
          </button>
        </p>
      ) : !items.length ? (
        <p className='text-gray-9e'>{emptyText}</p>
      ) : (
        <ul aria-label={title} className='grid min-w-0 grid-cols-1 gap-y-5'>
          {items.map((item) => (
            <DashboardItem key={item.messageId ?? item.id} {...item} />
          ))}
        </ul>
      )}
    </Tile>
  );
}
