import { useState } from 'react';
import { LuChevronRight, LuHistory, LuShieldCheck } from 'react-icons/lu';
import { useQuery } from '@tanstack/react-query';

import { ListResults, useListSearch } from './AdminCollection';
import { titles } from './Journal';
import { useAdminQueries } from './model';
import { accountDate } from './userModel';

import { adminJournalList } from '@/shared/api/generated';
import { cn } from '@/shared/lib/classNames';

const scopes = { posts: 'Посты', categories: 'Категории', reports: 'Жалобы' };
const pageSize = 6;
const grid =
  'grid min-w-0 items-center gap-2 px-4 sm:px-6 @min-[55rem]:grid-cols-[minmax(0,430fr)_minmax(0,518fr)_minmax(0,300fr)_minmax(150px,227fr)] @min-[55rem]:gap-0';

export default function ContentHistory() {
  const [scope, setScope] = useState<keyof typeof scopes>('posts');
  const { key, privateQuery, viewerId } = useAdminQueries();
  const search = useListSearch();
  const query = { scope, page: search.page, limit: pageSize };
  const list = useQuery({
    ...privateQuery,
    queryKey: [...key, 'activity-log', query],
    enabled: !!viewerId,
    queryFn: async ({ signal }) =>
      (
        await adminJournalList({
          signal,
          throwOnError: true,
          cache: 'no-store',
          query,
        })
      ).data,
  });
  return (
    <section className='@container min-w-0 rounded-2xl border border-[#292d3f] bg-[#151925] pb-3'>
      <div className='flex flex-wrap items-center justify-between gap-3 px-6 pt-5'>
        <h2 className='text-[21px] font-semibold'>История изменений</h2>
        <select
          aria-label='Область журнала'
          value={scope}
          onChange={(event) => {
            search.setPage(1);
            setScope(event.target.value as keyof typeof scopes);
          }}
          className='min-h-11 rounded-[10px] border border-[#35394c] bg-[#101320] px-4 text-[15px]'
        >
          {Object.entries(scopes).map(([v, label]) => (
            <option key={v} value={v}>
              {label}
            </option>
          ))}
        </select>
      </div>
      <p className='flex items-center gap-2 px-6 pt-3 pb-2 text-[15px] text-[#b7bbd0]'>
        <LuShieldCheck size={18} aria-hidden />
        Здесь видны ваши действия и действия модераторов.
      </p>
      <div
        className={cn(
          grid,
          'hidden min-h-14 border-b border-[#292d3f] text-[15px] font-semibold text-[#a2a9c0] @min-[55rem]:grid',
        )}
      >
        <span>Действие</span>
        <span>Материал</span>
        <span>Сотрудник</span>
        <span>Дата и время</span>
      </div>
      <ListResults
        search={search}
        perPage={pageSize}
        total={list.data?.total}
        error={list.error}
        retry={() => void list.refetch()}
      >
        {list.data?.items.map((item) => (
          <details key={item.id} className='group border-b border-[#292d3f]'>
            <summary
              className={cn(
                grid,
                'min-h-[100px] cursor-pointer list-none py-4 hover:bg-[#221d35] [&::-webkit-details-marker]:hidden',
              )}
            >
              <span className='flex min-w-0 items-center gap-3 pr-3'>
                <span className='grid size-10 shrink-0 place-items-center rounded-[10px] bg-[#c1a1ff]/10 text-[#c1a1ff]'>
                  <LuHistory aria-hidden size={19} />
                </span>
                <span className='grid min-w-0 gap-1'>
                  <span className='font-semibold wrap-anywhere'>
                    {titles[item.action]}
                  </span>
                  <span className='truncate text-sm text-[#a2a9c0]'>
                    {item.note}
                  </span>
                </span>
              </span>
              <span className='grid min-w-0 gap-1 pr-3'>
                <span className='truncate font-semibold'>{item.label}</span>
                <span className='text-sm text-[#a2a9c0]'>
                  {item.targetId !== undefined ? '№ ' + item.targetId : ''}
                  {item.reportId ? ' · Жалоба № ' + item.reportId : ''}
                </span>
              </span>
              <span className='truncate pr-3 font-semibold'>{item.actor}</span>
              <span className='flex items-center justify-between gap-1 text-[15px] text-[#b7bbd0]'>
                <time dateTime={item.at}>{accountDate(item.at)}</time>
                <LuChevronRight
                  aria-hidden
                  className='shrink-0 group-open:rotate-90'
                />
              </span>
            </summary>
            <div className='grid gap-2 bg-[#101320] px-6 py-5 wrap-anywhere'>
              <p>{item.label}</p>
              <p className='whitespace-pre-wrap text-[#b7bbd0]'>{item.note}</p>
              <p className='text-sm text-[#a2a9c0]'>
                @{item.actor} · ID {item.actorId}
              </p>
            </div>
          </details>
        ))}
      </ListResults>
    </section>
  );
}
