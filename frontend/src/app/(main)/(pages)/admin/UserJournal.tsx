import { useState } from 'react';
import { LuChevronRight, LuHistory, LuUserCog } from 'react-icons/lu';
import { useQuery } from '@tanstack/react-query';

import AdminPager from './AdminPager';
import { titles } from './Journal';
import { useAdminQueries } from './model';
import { accountDate, softButton } from './userModel';

import { adminJournalList } from '@/shared/api/generated';
import { cn } from '@/shared/lib/classNames';
import { Bone } from '@/shared/ui';

const columns =
  'grid min-w-0 items-center gap-2 @[920px]/users:grid-cols-[14%_16%_19%_30%_1fr_20px]';
const limit = 6;
export default function UserJournal({ open }: { open: (id: number) => void }) {
  const { key, privateQuery, viewerId } = useAdminQueries();
  const [page, setPage] = useState(1);
  const journal = useQuery({
    ...privateQuery,
    queryKey: [...key, 'users', 'journal', page],
    enabled: !!viewerId,
    queryFn: async ({ signal }) =>
      (
        await adminJournalList({
          signal,
          throwOnError: true,
          cache: 'no-store',
          query: { page, limit, scope: 'accounts' },
        })
      ).data,
  });
  return (
    <section
      aria-label='История действий'
      className='min-w-0 rounded-2xl border border-[#292d3f] bg-[#151925]'
    >
      <div className='flex min-h-[76px] flex-wrap items-center justify-between gap-2 border-b border-[#292d3f] px-4 py-4 sm:px-[26px]'>
        <h2 className='text-[21px] font-semibold'>Действия модераторов</h2>
        <p className='flex items-center gap-2.5 text-[15px] font-medium text-[#a2a9c0]'>
          <LuHistory aria-hidden size={18} />
          История мер в отношении пользователей
        </p>
      </div>
      {journal.isError ? (
        <div className='grid justify-items-center gap-3 p-6'>
          <p role='alert'>Не удалось загрузить журнал.</p>
          <button
            type='button'
            className={softButton}
            onClick={() => void journal.refetch()}
          >
            Повторить
          </button>
        </div>
      ) : journal.isPending ? (
        <Bone className='m-5 h-24 rounded-xl' />
      ) : (
        <>
          <div
            aria-hidden
            className={cn(
              columns,
              'hidden min-h-[68px] border-b border-[#292d3f] px-[29px] text-[15px] font-semibold text-[#a2a9c0] @[920px]/users:grid',
            )}
          >
            <span>Когда</span>
            <span>Кто выполнил</span>
            <span>Пользователь</span>
            <span>Действие</span>
            <span>Дело</span>
          </div>
          <ul className='grid min-w-0 gap-1 p-3'>
            {journal.data.items.map((entry) => (
              <li key={entry.id}>
                <button
                  type='button'
                  disabled={!entry.targetId}
                  onClick={() => entry.targetId && open(entry.targetId)}
                  className={cn(
                    columns,
                    'min-h-[91px] w-full rounded-[11px] border-b border-[#292d3f] px-4 py-3 text-left font-semibold wrap-anywhere enabled:hover:bg-[#211d35]',
                  )}
                >
                  <time
                    dateTime={entry.at}
                    className='font-medium text-[#b7bbd0]'
                  >
                    {accountDate(entry.at)}
                  </time>
                  <span>
                    <span className='@[920px]/users:sr-only'>
                      Кто выполнил —{' '}
                    </span>
                    @{entry.actor}
                  </span>
                  <span>
                    <span className='@[920px]/users:sr-only'>
                      Пользователь —{' '}
                    </span>
                    @{entry.label}
                  </span>
                  <span className='flex items-center gap-3'>
                    <LuUserCog
                      className='shrink-0 text-[#c1a1ff]'
                      size={20}
                      aria-hidden
                    />
                    {titles[entry.action]}
                  </span>
                  <span className='text-[#c1a1ff]'>
                    {entry.reportId ? '№ ' + entry.reportId : 'Без жалобы'}
                  </span>
                  {entry.targetId && (
                    <LuChevronRight
                      size={17}
                      aria-hidden
                      className='hidden @[920px]/users:block'
                    />
                  )}
                </button>
              </li>
            ))}
          </ul>
          {!journal.data.items.length && (
            <p className='p-6 text-center text-[#a2a9c0]'>
              Действий с аккаунтами пока не было.
            </p>
          )}
          <div className='px-5 pb-4'>
            <AdminPager
              page={page}
              pages={Math.ceil(journal.data.total / limit)}
              navigate={setPage}
            />
          </div>
        </>
      )}
    </section>
  );
}
