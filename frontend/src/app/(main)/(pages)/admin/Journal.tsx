import { useState } from 'react';
import {
  LuFileText,
  LuFlag,
  LuImages,
  LuLayers,
  LuRadar,
  LuScale,
  LuUserCog,
} from 'react-icons/lu';
import { useQuery } from '@tanstack/react-query';

import { ListResults, SearchBox, useListSearch } from './AdminCollection';
import { pageSize, useAdminQueries } from './model';
import { accountDate, actionTitles, roles, selectStyle } from './userModel';

import {
  type AdminJournalEntry,
  adminJournalList,
} from '@/shared/api/generated';
import { restrictionTime } from '@/shared/lib/helpers/accountRestriction';

const scopes = {
  site: ['Управление сайтом', LuFileText],
  support: ['Поддержка', LuFileText],
  staff: ['Команда и права', LuUserCog],
  desk: ['Единая очередь', LuLayers],
  media: ['Медиафайлы', LuImages],
  appeals: ['Апелляции и шаблоны', LuScale],
  automod: ['Автомодерация', LuRadar],
  reports: ['Жалобы', LuFlag],
  accounts: ['Аккаунты', LuUserCog],
  posts: ['Посты', LuFileText],
  categories: ['Разделы', LuLayers],
} as const;
export const titles: Record<AdminJournalEntry['action'], string> = {
  ...actionTitles,
  site_settings: 'Изменение настроек сайта',
  site_help: 'База знаний',
  site_document: 'Страницы',
  site_announcement: 'Объявления',
  support_update: 'Изменение обращения',
  support_template: 'Шаблон поддержки',
  staff_role: 'Изменение роли команды',
  staff_grant: 'Изменение полномочий',
  staff_escalate: 'Дело передано главному администратору',
  desk_assign: 'Изменён ответственный',
  desk_note: 'Добавлен внутренний комментарий',
  desk_priority: 'Изменён приоритет',
  desk_deadlines: 'Изменены сроки рассмотрения',
  submit: 'Апелляция подана',
  review: 'Апелляция на рассмотрении',
  note: 'Сохранена внутренняя заметка',
  reverse: 'Решение отменено',
  shorten: 'Срок ограничения сокращён',
  uphold: 'Решение оставлено в силе',
  template_create: 'Шаблон создан',
  template_edit: 'Шаблон изменён',
  template_delete: 'Шаблон удалён',
  block: 'Изображение заблокировано во всех размещениях',
  quarantine: 'Файл помещён в карантин',
  release: 'Файл возвращён из карантина',
  purge: 'Файл удалён вручную',
  configure: 'Обновлены правила наблюдения',
  confirm: 'Сигнал подтверждён',
  clear: 'Ложное срабатывание',
  batch_hide: 'Материалы скрыты',
  batch_restore: 'Материалы восстановлены',
  batch_dismiss: 'Жалобы отклонены',
  dismiss: 'Жалоба отклонена',
  hide: 'Материал скрыт',
  resolve: 'Жалоба подтверждена',
  restore: 'Материал восстановлен',
  create: 'Раздел создан',
  edit: 'Раздел изменён',
  delete: 'Раздел удалён',
  order: 'Порядок разделов изменён',
  move: 'Пост перенесён',
  pin: 'Пост закреплён',
  unpin: 'Пост откреплён',
  lock: 'Обсуждение закрыто',
  unlock: 'Обсуждение открыто',
};
const subjects = {
  desk: 'Очередь',
  staff: 'Команда',
  site: 'Сайт',
  support: 'Поддержка',
  media: 'Файл',
  appeal: 'Апелляция',
  template: 'Шаблон',
  batch: 'Операция',
  signal: 'Сигнал',
  settings: 'Версия',
  category: 'Раздел',
  profile: 'Профиль',
  comment: 'Комментарий',
  post: 'Пост',
};

function JournalRow({ item }: { item: AdminJournalEntry }) {
  const [scope, Icon] = scopes[item.scope];
  return (
    <li className='flex min-w-0 gap-3 px-4 py-5 sm:gap-4 sm:px-7'>
      <span className='grid size-9 shrink-0 place-items-center rounded-xl bg-violet-400/10 text-violet-300'>
        <Icon size={18} aria-hidden />
        <span className='sr-only'>{scope}</span>
      </span>
      <div className='grid min-w-0 grow gap-2 text-sm leading-6 wrap-anywhere'>
        <div className='flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1'>
          <h3 className='text-base font-semibold'>
            {titles[item.action]}
            {(item.action === 'mute' || item.action === 'ban') &&
              ' ' + restrictionTime(item.expiresAt)}
          </h3>
          <time dateTime={item.at} className='text-slate-400'>
            {accountDate(item.at)}
          </time>
        </div>
        <p className='text-violet-200'>
          {item.reportId !== undefined && (
            <span>Жалоба №{item.reportId} · </span>
          )}
          {item.targetId !== undefined && (
            <span>
              {subjects[item.subject]} №{item.targetId} ·{' '}
            </span>
          )}
          {item.subject === 'profile' && '@'}
          {item.label}
        </p>
        {item.previousRole && item.newRole && (
          <p>
            {roles[item.previousRole]} → {roles[item.newRole]}
          </p>
        )}
        {item.note && (
          <p className='whitespace-pre-line text-slate-300'>{item.note}</p>
        )}
        <span className='text-xs text-slate-400'>
          @{item.actor} · ID {item.actorId}
        </span>
      </div>
    </li>
  );
}

export default function Journal() {
  const { key, privateQuery, viewerId } = useAdminQueries();
  const search = useListSearch();
  const [scope, setScope] = useState<AdminJournalEntry['scope'] | ''>('');
  const query = {
    q: search.query || undefined,
    scope: scope || undefined,
    page: search.page,
    limit: pageSize,
  };
  const list = useQuery({
    ...privateQuery,
    queryKey: [...key, 'activity-log', query],
    enabled: !!viewerId && !search.waiting,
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
    <section aria-label='Журнал действий' className='grid min-w-0 gap-5'>
      <div className='grid min-w-0 gap-3 sm:grid-cols-[minmax(0,1fr)_220px]'>
        <SearchBox
          search={search}
          placeholder='Администратор, название или ID'
        />
        <select
          className={selectStyle}
          aria-label='Область журнала'
          value={scope}
          onChange={(e) => {
            setScope(e.target.value as typeof scope);
            search.setPage(1);
          }}
        >
          <option value=''>Все действия</option>
          {Object.entries(scopes).map(([k, [name]]) => (
            <option key={k} value={k}>
              {name}
            </option>
          ))}
        </select>
      </div>
      <ListResults
        search={search}
        total={list.data?.total}
        error={list.error}
        retry={() => void list.refetch()}
      >
        <ol className='bg-dark-1b min-w-0 divide-y divide-white/10 rounded-2xl border border-white/[0.08]'>
          {list.data?.items.map((item) => (
            <JournalRow key={item.id} item={item} />
          ))}
        </ol>
      </ListResults>
    </section>
  );
}
