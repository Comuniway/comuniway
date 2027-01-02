import { useState } from 'react';
import {
  LuArrowRight,
  LuBell,
  LuBellRing,
  LuCheck,
  LuSettings2,
} from 'react-icons/lu';
import { useQuery } from '@tanstack/react-query';

import AdminPager from './AdminPager';
import type { DeskFilter } from './Desk';
import { pageSize, saveError, useAdminQueries } from './model';
import {
  card,
  type Notify,
  primaryButton,
  useModerationWrite,
} from './moderationModel';
import { accountDate, softButton } from './userModel';

import {
  type AdminAlert,
  adminAlertRead,
  type AdminAlertReceipt,
  adminAlertsConfigure,
  type AdminAlertSettings,
  adminAlertsList,
} from '@/shared/api/generated';
import { cn } from '@/shared/lib/classNames';

const labels: Record<AdminAlert['kind'], string> = {
  urgent: 'Срочные жалобы',
  appeal: 'Новая апелляция',
  assignment: 'Назначено мне',
  overdue: 'Срок рассмотрения истёк',
  staff: 'Активность команды',
  server: 'Состояние сервера',
  spike: 'Всплеск сигналов',
  disk: 'Мало места на диске',
};
const kinds = (Object.keys(labels) as AdminAlert['kind'][]).filter(
  (kind) => kind !== 'staff' && kind !== 'server',
);

export function useAlerts(enabled: boolean, page: number) {
  const { key, privateQuery } = useAdminQueries();
  return useQuery({
    ...privateQuery,
    queryKey: [...key, 'alerts', page],
    enabled,
    queryFn: async ({ signal }) =>
      (
        await adminAlertsList({
          query: { page, limit: pageSize },
          signal,
          throwOnError: true,
          cache: 'no-store',
        })
      ).data,
  });
}

function Preferences({
  settings,
  close,
  notify,
}: {
  settings: AdminAlertSettings;
  close: () => void;
  notify: Notify;
}) {
  const [draft, setDraft] = useState(settings);
  const save = useModerationWrite(async (body: AdminAlertSettings) =>
    adminAlertsConfigure({ body, throwOnError: true }),
  );
  const stale = settings.revision !== draft.revision;
  return (
    <form
      className={card}
      onSubmit={(e) => {
        e.preventDefault();
        if (!stale && !save.isPending)
          save.mutate(draft, {
            onSuccess: () => {
              close();
              notify('Настройки уведомлений сохранены');
            },
          });
      }}
    >
      <fieldset disabled={save.isPending}>
        <legend className='font-semibold'>Мои уведомления</legend>
        <p className='mt-1 text-sm leading-6 text-slate-400'>
          Изменения видны только вам. Отключение уведомлений не меняет очередь и
          сроки. Предупреждения об активности команды остаются включёнными.
        </p>
        <div className='mt-3 grid gap-x-5 sm:grid-cols-2 lg:grid-cols-3'>
          {kinds.map((k) => (
            <label
              key={k}
              className='flex min-h-11 cursor-pointer items-center gap-3 text-sm text-slate-200'
            >
              <input
                type='checkbox'
                className='size-5 shrink-0 accent-violet-500'
                checked={draft[k]}
                onChange={(e) => setDraft({ ...draft, [k]: e.target.checked })}
              />
              {k === 'disk' ? 'Сервер и диск' : labels[k]}
            </label>
          ))}
        </div>
      </fieldset>
      <p className='text-sm leading-6 text-slate-400'>
        Срочными считаются жалобы с высоким или критическим приоритетом. О диске
        напомним при заполнении на 80% и 90%. Всплеск — от 10 сигналов за 15
        минут при росте частоты минимум втрое по сравнению с предыдущим часом.
      </p>
      {(save.error || stale) && !save.isPending && (
        <p role='alert' className='text-sm text-rose-300'>
          {stale
            ? 'Настройки уже изменились. Закройте форму и проверьте актуальные значения.'
            : saveError(save.error)}
        </p>
      )}
      <div className='flex flex-wrap gap-3'>
        <button className={primaryButton} disabled={save.isPending || stale}>
          Сохранить настройки
        </button>
        <button
          type='button'
          className={softButton}
          onClick={close}
          disabled={save.isPending}
        >
          Отмена
        </button>
      </div>
    </form>
  );
}

type Props = {
  onServer?: () => void;
  feed: ReturnType<typeof useAlerts>;
  page: number;
  setPage: (v: number) => void;
  navigate: (
    tab: 'team' | 'media' | 'desk' | 'automod',
    initial?: DeskFilter,
  ) => void;
  notify: Notify;
};
function description(item: AdminAlert) {
  switch (item.kind) {
    case 'spike':
      return 'За последние 15 минут поступило сигналов — ' + item.count + '.';
    case 'disk':
      return (
        'Занято ' +
        item.count +
        '% диска сервера. Проверьте доступное место в медиатеке.'
      );
    case 'urgent':
      return item.title + ' · Открытых жалоб ' + item.count;
    default:
      return item.title;
  }
}

export default function Alerts({
  onServer,
  feed,
  page,
  setPage,
  navigate,
  notify,
}: Props) {
  const [edit, setEdit] = useState(false);
  const mark = useModerationWrite(async (body: AdminAlertReceipt) =>
    adminAlertRead({ body, throwOnError: true }),
  );
  const data = feed.data;
  if (feed.isError)
    return (
      <div role='alert' className={card}>
        Не удалось загрузить уведомления.
        <button
          type='button'
          className={softButton}
          onClick={() => void feed.refetch()}
        >
          Повторить
        </button>
      </div>
    );
  if (!data) return <p role='status'>Загружаем уведомления…</p>;
  const pages = Math.max(1, Math.ceil(data.total / pageSize));
  return (
    <section aria-label='Служебные уведомления' className='grid min-w-0 gap-4'>
      <div className='flex flex-wrap items-start justify-between gap-3'>
        <div>
          <h2 className='text-xl font-semibold'>Уведомления администрации</h2>
          <p className='mt-1 text-sm text-slate-400'>
            Непрочитанных {data.unread} · Всего активных {data.total}
          </p>
        </div>
        {!edit && (
          <button
            type='button'
            className={softButton}
            onClick={() => setEdit(true)}
          >
            <LuSettings2 aria-hidden />
            Настроить уведомления
          </button>
        )}
      </div>
      {edit && (
        <Preferences
          settings={data.settings}
          close={() => setEdit(false)}
          notify={notify}
        />
      )}
      <p className='text-sm leading-6 text-slate-400'>
        Здесь только актуальные события. Прочтение не закрывает обращение. После
        решения оно исчезнет из списка.
      </p>
      {mark.isError && (
        <p className='text-sm text-rose-300' role='alert'>
          {saveError(mark.error)}
        </p>
      )}
      {page > pages ? (
        <button type='button' className={softButton} onClick={() => setPage(1)}>
          К началу списка
        </button>
      ) : !data.items.length ? (
        <div className={card + ' justify-items-center py-10 text-center'}>
          <LuBell size={24} className='text-violet-300' aria-hidden />
          <p role='status'>
            {kinds.some((k) => data.settings[k])
              ? 'Активных уведомлений нет'
              : 'Включены только предупреждения об активности команды'}
          </p>
        </div>
      ) : (
        <ul className='grid min-w-0 gap-3'>
          {data.items.map((item) => (
            <li
              className={cn(
                card,
                'gap-3',
                !item.read && 'border-violet-400/40',
              )}
              key={item.receipt.key}
            >
              <div className='flex flex-wrap items-center justify-between gap-2'>
                <h3 className='flex items-center gap-2 font-semibold'>
                  {!item.read && (
                    <>
                      <LuBellRing
                        size={17}
                        aria-hidden
                        className='shrink-0 text-violet-300'
                      />
                      <span className='sr-only'>Новое</span>
                    </>
                  )}
                  {labels[item.kind]}
                </h3>
                <time dateTime={item.at} className='text-sm text-slate-400'>
                  {item.kind === 'disk' ? 'Проверено ' : ''}
                  {accountDate(item.at)}
                </time>
              </div>
              <p className='text-sm leading-6 wrap-anywhere text-slate-300'>
                {description(item)}
              </p>
              <div className='flex flex-wrap items-center gap-2'>
                <button
                  type='button'
                  className={softButton}
                  onClick={() =>
                    item.kind === 'server'
                      ? onServer?.()
                      : item.caseKey
                        ? navigate('desk', { caseKey: item.caseKey })
                        : navigate(
                            item.kind === 'staff'
                              ? 'team'
                              : item.kind === 'disk'
                                ? 'media'
                                : 'automod',
                          )
                  }
                >
                  {item.kind === 'server'
                    ? 'К серверу'
                    : item.caseKey
                      ? 'К обращению'
                      : item.kind === 'staff'
                        ? 'К команде'
                        : item.kind === 'disk'
                          ? 'К хранилищу'
                          : 'К сигналам'}
                  <LuArrowRight aria-hidden size={16} />
                </button>
                {!item.read && (
                  <button
                    type='button'
                    className={softButton}
                    disabled={mark.isPending}
                    onClick={() => mark.mutate(item.receipt)}
                  >
                    <LuCheck aria-hidden size={16} />
                    Прочитано
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      {page <= pages && (
        <AdminPager page={page} pages={pages} navigate={setPage} />
      )}
    </section>
  );
}
