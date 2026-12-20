import Link from 'next/link';

import { DashboardItemTypes } from '../model/dashboard-item.types';

import { DashboardItem } from './DashboardItem';

import { Tile } from '@/shared/ui';

interface DashboardCardProps {
  href: string;
  getItemHref?: (id: string) => string;
  emptyText?: string;
  title: string;
  items: DashboardItemTypes[];
}
export function DashboardCard(props: DashboardCardProps) {
  const { href, title, items, getItemHref, emptyText } = props;
  return (
    <Tile size='lg' className='flex flex-col gap-y-7.5'>
      <div className='flex flex-wrap justify-between gap-x-10'>
        <h3 className='text-lg font-bold'>{title}</h3>
        <Link href={href} className='text-purple-86 text-lg'>
          Смотреть все
        </Link>
      </div>
      {!items.length && emptyText && (
        <p className='text-gray-9e'>{emptyText}</p>
      )}
      <ul className='flex flex-col gap-y-7.5'>
        {items.map((item) => {
          const itemHref = getItemHref
            ? getItemHref(item.id)
            : `${href}/${item.id}`;
          return <DashboardItem key={item.id} {...item} href={itemHref} />;
        })}
      </ul>
    </Tile>
  );
}
