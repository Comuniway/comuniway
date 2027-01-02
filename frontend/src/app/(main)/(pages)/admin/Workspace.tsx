import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';

import { ListResults, useListSearch } from './AdminCollection';
import { pageSize, useAdminQueries } from './model';
import { card, primaryButton } from './moderationModel';
import { accountDate, softButton } from './userModel';
import WorkspaceDialog from './WorkspaceDialog';

import { decisionNames } from '@/entities/appeal';
import { categoryLabel } from '@/entities/category';

import {
  adminWorkspace,
  type StaffAccess,
  type WorkspaceItem,
} from '@/shared/api/generated';

export default function Workspace({ access }: { access: StaffAccess }) {
  // Drop the current page and any open dialog on a grant/scope change.
  return <ScopedQueue key={JSON.stringify(access)} access={access} />;
}

function ScopedQueue({ access }: { access: StaffAccess }) {
  const { viewerId, key, privateQuery } = useAdminQueries();
  const search = useListSearch();
  const [dialog, setDialog] = useState<{
    item: WorkspaceItem;
    escalate: boolean;
  }>();
  const [message, setMessage] = useState('');
  const superAdmin = access.rank === 4;
  const cases = useQuery({
    ...privateQuery,
    enabled: !!viewerId && access.rank > 0,
    queryKey: [...key, 'workspace', access, search.page],
    queryFn: async ({ signal }) =>
      (
        await adminWorkspace({
          signal,
          cache: 'no-store',
          throwOnError: true,
          query: { page: search.page, limit: pageSize },
        })
      ).data,
  });
  const refresh = () => void cases.refetch();
  const stillVisible =
    dialog &&
    !cases.error &&
    cases.data?.items.some(
      (row) =>
        row.kind === dialog.item.kind &&
        row.id === dialog.item.id &&
        row.revision === dialog.item.revision &&
        row.canModerate === dialog.item.canModerate,
    );
  const open = (item: WorkspaceItem, escalate = false) => {
    setMessage('');
    setDialog({ item, escalate });
  };

  return (
    <section className='grid min-w-0 gap-4' aria-label='Очередь модерации'>
      <div className='flex flex-wrap items-center justify-between gap-3'>
        <div>
          <h2 className='text-lg font-semibold'>
            {superAdmin ? 'Переданные дела' : 'На рассмотрении'}
            {!cases.error && cases.data && (
              <span className='ml-2 text-slate-400'>{cases.data.total}</span>
            )}
          </h2>
          <p className='mt-1 text-sm text-slate-300'>
            {superAdmin
              ? 'Обращения, которые команда передала главным администраторам.'
              : 'Сначала самые старые обращения из доступных вам разделов.'}
          </p>
        </div>
        <button
          type='button'
          className={softButton}
          onClick={refresh}
          disabled={cases.isFetching}
        >
          Обновить
        </button>
      </div>
      {message && (
        <p role='status' className='text-sm text-emerald-300'>
          {message}
        </p>
      )}
      <ListResults
        search={search}
        total={cases.data?.total}
        error={cases.error}
        retry={refresh}
      >
        {cases.data?.items.map((item) => {
          const appeal = item.kind === 'appeal';
          return (
            <article
              key={item.kind + item.id}
              className={card + ' text-sm wrap-anywhere'}
            >
              <div className='flex flex-wrap items-center justify-between gap-2'>
                <span className='rounded-lg bg-violet-400/10 px-2.5 py-1 font-medium text-violet-200'>
                  {appeal ? 'Апелляция' : 'Жалоба'} №{item.id}
                </span>
                <time
                  dateTime={item.createdAt}
                  className='text-xs text-slate-400'
                >
                  {accountDate(item.createdAt)}
                </time>
              </div>
              {item.escalatedBy && (
                <div className='rounded-xl bg-amber-400/10 p-3 text-amber-100'>
                  <p className='font-medium'>Передал @{item.escalatedBy}</p>
                  <p className='mt-1 whitespace-pre-wrap'>
                    {item.escalationReason}
                  </p>
                </div>
              )}
              <div>
                <h3 className='font-semibold'>{item.title}</h3>
                <p className='mt-1 text-slate-300'>
                  {item.category && categoryLabel(item.category) + ' · '}
                  {appeal
                    ? decisionNames[item.subject]
                    : item.subject === 'comment'
                      ? 'Комментарий'
                      : 'Пост'}{' '}
                  · @{item.author}
                </p>
              </div>
              <p className='max-h-64 overflow-auto rounded-xl bg-black/25 p-3 leading-6 whitespace-pre-wrap'>
                {item.content}
              </p>
              {appeal && (
                <div>
                  <p className='font-semibold'>
                    Основание решения
                    {!item.decisionActive && ' · уже не действует'}
                  </p>
                  <p className='mt-1 whitespace-pre-wrap text-slate-300'>
                    {item.decisionReason}
                  </p>
                </div>
              )}
              <div>
                <p className='font-semibold'>
                  {appeal ? 'Обращение автора' : 'Причина жалобы'}
                </p>
                <p className='mt-1 whitespace-pre-wrap text-slate-300'>
                  {item.message}
                </p>
              </div>
              <div className='flex flex-wrap gap-2'>
                <button
                  type='button'
                  className={primaryButton}
                  onClick={() => open(item)}
                >
                  {appeal ? 'Рассмотреть апелляцию' : 'Рассмотреть жалобу'}
                </button>
                {!superAdmin && (
                  <button
                    type='button'
                    className={softButton}
                    onClick={() => open(item, true)}
                  >
                    Передать главному администратору
                  </button>
                )}
              </div>
            </article>
          );
        })}
      </ListResults>
      {dialog && stillVisible && (
        <WorkspaceDialog
          {...dialog}
          access={access}
          close={() => setDialog(undefined)}
          done={(text) => {
            setDialog(undefined);
            setMessage(text);
          }}
        />
      )}
    </section>
  );
}
