import { useState } from 'react';
import {
  LuArrowDownWideNarrow,
  LuArrowLeft,
  LuChevronRight,
  LuCirclePause,
  LuCirclePlay,
  LuHistory,
  LuSearch,
  LuShieldCheck,
  LuUserCog,
  LuUserMinus,
} from 'react-icons/lu';
import Image from 'next/image';

import AdminPager from './AdminPager';
import { Capabilities, Scope } from './StaffAccess';
import { accountDate } from './userModel';

import type {
  AdminCategory,
  StaffEvent,
  StaffMember,
  StaffMetrics,
  StaffTeam,
} from '@/shared/api/generated';
import { isApiUrl } from '@/shared/guards/isApiUrl.guard';
import { cn } from '@/shared/lib/classNames';
import { ProfileAvatar } from '@/shared/ui';

const panel =
  'min-w-0 overflow-hidden rounded-2xl border border-[#292d3f] bg-[#151925] wrap-anywhere';
const title = 'text-[21px] leading-8 font-semibold';
const separator = 'border-b border-[#292d3f]';
const field =
  'h-[50px] w-full min-w-0 rounded-[10px] border border-[#343a4f] bg-[#101320] pr-3 pl-[50px] text-[#b7bbd0] placeholder:text-[#a2a9c0] focus-visible:outline-2 focus-visible:outline-[#c1a1ff]';
const control =
  'inline-flex min-h-[54px] items-center justify-center gap-3 rounded-[10px] border px-3 text-center font-semibold hover:brightness-125';
const events: Record<string, string> = {
  createRole: 'Создание роли',
  editRole: 'Изменение роли',
  removeRole: 'Удаление роли',
  grant: 'Назначение',
  edit: 'Изменение доступа',
  suspend: 'Приостановка',
  resume: 'Возобновление',
  revoke: 'Отзыв прав',
};

function History({ items }: { items: StaffEvent[] }) {
  if (!items.length) return null;
  return (
    <details className='text-sm'>
      <summary className='cursor-pointer py-2 font-medium text-violet-200'>
        История изменений
      </summary>
      <ol className='max-h-80 divide-y divide-white/10 overflow-auto'>
        {items.map((item) => (
          <li key={item.id} className='grid gap-1 py-3'>
            <p className='font-semibold'>
              {events[item.action] ?? item.action} · {item.subject}
            </p>
            <p className='text-slate-400'>
              @{item.actor} · {accountDate(item.createdAt)}
            </p>
            {item.detail && <p className='text-slate-300'>{item.detail}</p>}
            <p>{item.reason}</p>
          </li>
        ))}
      </ol>
    </details>
  );
}

function Quality({ metrics }: { metrics: StaffMetrics }) {
  const ratio = metrics.appealed
    ? Math.round((metrics.reversed / metrics.appealed) * 100) +
      '% (' +
      metrics.reversed +
      ' из ' +
      metrics.appealed +
      ')'
    : 'Нет апелляций';
  return (
    <>
      <dl className='grid grid-cols-2 gap-3 rounded-xl bg-black/20 p-4 text-sm sm:grid-cols-3'>
        {[
          ['Разобрано жалоб', metrics.reviewed],
          [
            'Среднее время до решения',
            metrics.reviewed
              ? Math.round(metrics.averageMinutes) + ' мин'
              : '—',
          ],
          ['Просрочки', metrics.overdue],
          ['Наказания', metrics.sanctions],
          ['Отмены по апелляциям', ratio],
          ['Ошибочные скрытия', metrics.mistakenHides],
        ].map(([label, value]) => (
          <div key={label} className='flex flex-col gap-1'>
            <dt className='text-xs text-slate-400'>{label}</dt>
            <dd className='font-semibold'>{value}</dd>
          </div>
        ))}
      </dl>
      <p className='text-sm text-slate-400'>
        Последняя активность ·{' '}
        {metrics.lastActivity
          ? accountDate(metrics.lastActivity)
          : 'Нет решений'}
      </p>
    </>
  );
}

export function StaffHistory({ items }: { items: StaffEvent[] }) {
  const [index, setIndex] = useState(1);
  const pages = Math.max(1, Math.ceil(items.length / 5));
  const page = Math.min(index, pages);
  const start = (page - 1) * 5;
  return (
    <section className={panel}>
      <div className='px-6 pt-5 pb-3'>
        <h2 className={title}>История ролей</h2>
        <p className='mt-4 flex gap-3 text-[15px] text-[#b7bbd0]'>
          <LuHistory className='mt-1 shrink-0' aria-hidden />
          Назначения, изменения прав и отзыв доступа.
        </p>
      </div>
      <div className='overflow-x-auto'>
        <table className='w-full min-w-[790px] table-fixed text-left'>
          <thead className='text-[15px] text-[#a2a9c0]'>
            <tr>
              {[
                'Действие',
                'Пользователь или роль',
                'Кто изменил',
                'Дата и время',
              ].map((column) => (
                <th key={column} className='px-6 py-5 font-semibold'>
                  {column}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {items.slice(start, start + 5).map((item) => (
              <tr
                key={item.id}
                className='border-t border-[#292d3f] text-[#b7bbd0]'
              >
                <td className='px-6 py-5'>
                  <p className='font-semibold text-[#f8f9fe]'>
                    {events[item.action] ?? item.action}
                  </p>
                  <p className='mt-1 text-sm'>{item.reason}</p>
                </td>
                <td className='px-6 py-5'>
                  {item.subject}
                  <p className='mt-1 text-sm'>{item.detail}</p>
                </td>
                <td className='px-6 py-5'>@{item.actor}</td>
                <td className='px-6 py-5'>{accountDate(item.createdAt)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <footer className='flex flex-wrap items-center justify-between gap-3 border-t border-[#292d3f] px-6 py-6 text-[#a2a9c0]'>
        {items.length
          ? `Записи ${start + 1}–${Math.min(start + 5, items.length)} из ${items.length}`
          : 'Изменений пока нет'}
        <AdminPager page={page} pages={pages} navigate={setIndex} />
      </footer>
    </section>
  );
}

const memberName = (person: StaffMember) =>
  person.rank === 4 ? 'Суперадмин' : person.roleName || 'Без роли';

function MemberStatus({ person }: { person: StaffMember }) {
  return (
    <span className='inline-flex flex-wrap items-center gap-2'>
      <span
        className={cn(
          'inline-flex min-h-[30px] w-fit items-center gap-2 rounded-[9px] px-3 text-sm font-semibold',
          person.active
            ? 'bg-[#62dbaf]/10 text-[#62dbaf]'
            : person.suspended
              ? 'bg-[#f2b769]/10 text-[#f2b769]'
              : 'bg-white/5 text-[#b7bbd0]',
        )}
      >
        <span
          aria-hidden
          className='size-1.5 shrink-0 rounded-full bg-current'
        />
        {person.active
          ? 'Активен'
          : person.suspended
            ? 'На паузе'
            : 'Нет доступа'}
      </span>
      {person.factorEnabled !== undefined && (
        <span
          className={
            person.factorEnabled
              ? 'text-xs font-medium text-emerald-300'
              : 'text-xs font-medium text-amber-200'
          }
        >
          {person.factorEnabled ? '2FA подключена' : 'Нет 2FA'}
        </span>
      )}
    </span>
  );
}
function Portrait({
  person,
  large = false,
}: {
  person: StaffMember;
  large?: boolean;
}) {
  const size = large ? 111 : 52;
  return (
    <span
      className={cn(
        'relative block shrink-0 rounded-full bg-[#151925]',
        large ? 'size-[82px] p-[6px] sm:size-[123px]' : 'size-[52px]',
      )}
    >
      <ProfileAvatar
        width={size}
        height={size}
        authorName={person.name}
        avatarUrl={person.avatarUrl}
        className='size-full'
      />
      {person.online && (
        <span
          className={cn(
            'absolute rounded-full border-[#151925] bg-[#62dbaf]',
            large
              ? 'right-[6%] bottom-[6%] size-[21px] border-[3px]'
              : 'right-0 bottom-0 size-[15px] border-2',
          )}
        >
          <span className='sr-only'>В сети</span>
        </span>
      )}
    </span>
  );
}
function RecordChart({ metrics }: { metrics?: StaffMetrics }) {
  const total = metrics?.recentCases;
  const permanent = metrics?.recentPermanentBans ?? 0;
  const temporary = metrics?.recentTemporaryBans ?? 0;
  const parts = [
    {
      label: 'Без блокировки',
      count: (total ?? 0) - permanent - temporary,
      color: 'bg-[#9960fa]',
    },
    { label: 'Временный бан', count: temporary, color: 'bg-[#efb55f]' },
    ...(permanent
      ? [{ label: 'Бессрочный бан', count: permanent, color: 'bg-[#fa829c]' }]
      : []),
  ];
  return (
    <div className='min-h-[177px] border-b border-[#292d3f] py-6'>
      <h3 className='flex items-center justify-between gap-3 text-[19px] font-semibold'>
        Дела за 30 дней<span className='text-[23px]'>{total ?? '—'}</span>
      </h3>
      <div
        aria-hidden
        className={cn(
          'my-5 flex h-[13px] gap-1.5 rounded-[5px]',
          !total && 'bg-[#292d3f]',
        )}
      >
        {total
          ? parts
              .filter((p) => p.count > 0)
              .map((p) => (
                <span
                  key={p.label}
                  className={cn('rounded-[5px]', p.color)}
                  style={{ flex: p.count }}
                />
              ))
          : null}
      </div>
      <dl className='grid gap-x-6 gap-y-2 sm:grid-cols-2'>
        {parts.map((part) => (
          <div
            key={part.label}
            className='flex items-center justify-between gap-2'
          >
            <dt className='flex items-center gap-2 text-[15px] text-[#b7bbd0]'>
              <span
                aria-hidden
                className={cn('size-[10px] shrink-0 rounded-full', part.color)}
              />
              {part.label}
            </dt>
            <dd className='font-semibold'>
              {total === undefined ? '—' : part.count}
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

type DirectoryProps = {
  team: StaffTeam;
  metrics?: StaffMetrics[];
  viewerId?: string | null;
  memberId?: number;
  select: (id: number) => void;
  categories: AdminCategory[];
  edit: (
    member: StaffMember,
    revoke?: boolean,
    toggleSuspension?: boolean,
  ) => void;
  access: boolean;
  rolesView: boolean;
  changePage: (access: boolean) => void;
};
type PersonProps = Pick<
  DirectoryProps,
  'viewerId' | 'categories' | 'edit' | 'changePage' | 'rolesView'
> & { person: StaffMember; quality?: StaffMetrics; history: StaffEvent[] };

function Summary({
  person,
  quality,
  viewerId,
  edit,
  changePage,
  rolesView,
}: PersonProps) {
  const canEdit = person.rank !== 4 && String(person.userId) !== viewerId;
  return (
    <article className={cn(panel, 'flex flex-col')}>
      <div className='relative min-h-[119px] bg-[#292143] p-5 text-right'>
        <Image
          src={
            isApiUrl(person.bannerUrl)
              ? person.bannerUrl
              : '/admin-role-cover.png'
          }
          alt=''
          fill
          sizes='(min-width: 1440px) 643px, 100vw'
          className='object-cover opacity-80'
        />
        {canEdit && !!person.roleId && (
          <button
            type='button'
            className='relative mr-2 inline-flex size-[38px] items-center justify-center rounded-[10px] bg-[#0d101d]/90 align-top hover:text-[#c1a1ff]'
            onClick={() => edit(person)}
            aria-label={'Изменить доступ для @' + person.name}
            title='Изменить доступ'
          >
            <LuUserCog size={18} aria-hidden />
          </button>
        )}
        <span className='relative inline-flex max-w-full items-center gap-3 rounded-[10px] bg-[#0d101d]/90 px-4 py-[7px] font-semibold'>
          <LuShieldCheck className='shrink-0 text-[#c1a1ff]' aria-hidden />
          {memberName(person)}
        </span>
      </div>
      <div className='grow px-4 sm:px-[27px]'>
        <div
          className={cn(
            separator,
            'relative flex min-h-[107px] flex-wrap items-start gap-3 pt-3 pb-5 sm:gap-5',
          )}
        >
          <div className='-mt-[67px] sm:-ml-1'>
            <Portrait person={person} large />
          </div>
          <div className='min-w-[7rem] flex-1'>
            <h2 className='text-xl leading-[34px] font-semibold sm:text-[25px]'>
              {person.name}
            </h2>
            <p className='mt-1 text-[15px] text-[#a2a9c0]'>@{person.name}</p>
          </div>
          <div className='sm:mt-4'>
            <MemberStatus person={person} />
          </div>
        </div>
        <dl
          className={cn(separator, 'grid min-h-[107px] grid-cols-2 gap-3 py-5')}
        >
          <div>
            <dt className='text-[15px] text-[#a2a9c0]'>В роли с</dt>
            <dd className='mt-2 text-[17px] font-semibold'>
              {person.grantedAt && person.roleId
                ? new Date(person.grantedAt).toLocaleDateString('ru-RU', {
                    year: 'numeric',
                    month: 'short',
                    day: 'numeric',
                  })
                : '—'}
            </dd>
          </div>
          <div>
            <dt className='text-[15px] text-[#a2a9c0]'>Кто назначил</dt>
            <dd className='mt-2 text-[17px] font-semibold'>
              {person.grantedBy && person.roleId ? person.grantedBy : '—'}
            </dd>
          </div>
        </dl>
        <RecordChart metrics={quality} />
        <button
          type='button'
          className='my-6 flex min-h-[76px] w-full items-center gap-3 rounded-[11px] border border-[#292d3f] bg-[#121521] px-4 py-2 text-left hover:border-[#7651b9]'
          onClick={() => changePage(true)}
        >
          <span className='grid size-[38px] shrink-0 place-items-center rounded-[10px] bg-[#c1a1ff]/10 text-[#c1a1ff]'>
            <LuShieldCheck aria-hidden size={18} />
          </span>
          <span className='grow'>
            <span className='block font-semibold'>
              {rolesView ? 'Права сотрудника' : 'Права модератора'}
            </span>
            <span className='block text-sm text-[#a2a9c0]'>
              {person.rank === 4
                ? 'Все права во всех разделах'
                : person.active
                  ? person.allCategories
                    ? 'Все разделы'
                    : person.permissions.includes('reports')
                      ? 'Назначенные разделы'
                      : 'Только поддержка'
                  : 'Доступ не действует'}
            </span>
          </span>
          <LuChevronRight aria-hidden className='shrink-0 text-[#b7bbd0]' />
        </button>
        <p className='mb-6 flex items-center gap-3 text-[15px] text-[#a2a9c0]'>
          <LuHistory aria-hidden className='shrink-0' />
          Изменения доступа попадут в историю ролей.
        </p>
      </div>
      <footer className='flex min-h-[107px] flex-wrap items-center gap-4 border-t border-[#292d3f] px-4 py-5 sm:px-[27px]'>
        {canEdit ? (
          <>
            {!!person.roleId && (
              <button
                type='button'
                className={cn(
                  control,
                  'grow border-[#6d3145] bg-[#34212e] text-[#fa829c]',
                )}
                onClick={() => edit(person, true)}
              >
                <LuUserMinus aria-hidden />
                Снять роль
                <span className='sr-only'>
                  {' '}
                  · Отозвать права у @{person.name}
                </span>
              </button>
            )}
            {person.roleId && (person.active || person.suspended) ? (
              <button
                type='button'
                className={cn(
                  control,
                  'grow-[2] border-[#353a4c] bg-[#1c2130]',
                )}
                onClick={() => edit(person, false, true)}
              >
                {person.suspended ? (
                  <LuCirclePlay aria-hidden />
                ) : (
                  <LuCirclePause aria-hidden />
                )}
                {person.suspended
                  ? 'Возобновить доступ'
                  : 'Приостановить доступ'}
                <span className='sr-only'> для @{person.name}</span>
              </button>
            ) : (
              <button
                type='button'
                className={cn(
                  control,
                  'grow-[2] border-[#353a4c] bg-[#1c2130]',
                )}
                onClick={() => edit(person)}
              >
                <LuUserCog aria-hidden />
                {person.roleId ? 'Продлить доступ' : 'Назначить роль'}
                <span className='sr-only'> для @{person.name}</span>
              </button>
            )}
          </>
        ) : (
          <span className='text-[15px] text-[#b7bbd0]'>
            Права этого сотрудника нельзя изменить в панели.
          </span>
        )}
      </footer>
    </article>
  );
}

function Details({ person, quality, categories, history }: PersonProps) {
  return (
    <div className='grid min-w-0 gap-5 lg:grid-cols-2'>
      <section className={cn(panel, 'space-y-5 p-6')}>
        <h2 className={title}>Полномочия · @{person.name}</h2>
        <p className='text-[#b7bbd0]'>
          {person.rank === 4 ? (
            'Все права во всех разделах'
          ) : !person.active ? (
            'Доступ не действует'
          ) : person.permissions.includes('reports') ? (
            <Scope
              categories={categories}
              ids={person.categoryIds}
              global={person.allCategories}
            />
          ) : (
            'Только поддержка'
          )}
          {!!person.roleId &&
            (person.expiresAt
              ? ' · до ' + accountDate(person.expiresAt)
              : ' · бессрочно')}
        </p>
        {person.active && (
          <Capabilities
            rights={person.permissions}
            global={person.allCategories}
          />
        )}
        <History items={history} />
      </section>
      <section className={cn(panel, 'space-y-4 p-6')}>
        <h2 className={title}>Качество решений за всё время</h2>
        {quality ? (
          <Quality metrics={quality} />
        ) : (
          <p className='text-[#b7bbd0]'>Нет данных для этого сотрудника.</p>
        )}
        <details className='text-sm text-[#b7bbd0]'>
          <summary className='cursor-pointer text-[#c1a1ff]'>
            Как считаются показатели
          </summary>
          <p className='mt-2 leading-relaxed'>
            За 30 дней считаем решения, даже если одно решение закрыло несколько
            жалоб. За всё время учитываем каждую закрытую жалобу. Просрочка
            возможна только при заданном сроке. Доля отмен учитывает полностью
            отменённые решения по рассмотренным апелляциям.
          </p>
        </details>
      </section>
    </div>
  );
}

const filters = [
  ['Все', () => true],
  ['Действующие', (m: StaffMember) => m.active],
  ['На паузе', (m: StaffMember) => m.suspended],
  ['В сети', (m: StaffMember) => m.online],
  [
    'Без 2FA',
    (m: StaffMember) =>
      m.factorEnabled === false && !!(m.roleId || m.rank === 4),
  ],
] as const;
const line =
  'grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-2 px-[18px] text-left @[740px]:grid-cols-[34%_27%_16%_1fr_16px]';

export function StaffDirectory({
  team,
  metrics,
  viewerId,
  memberId,
  select,
  categories,
  edit,
  access,
  rolesView,
  changePage,
}: DirectoryProps) {
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState('activity');
  const [filter, setFilter] = useState(0);
  const [index, setIndex] = useState(1);
  const byId = new Map(metrics?.map((stat) => [stat.userId, stat]));
  const term = query.trim().replace(/^@/, '').toLocaleLowerCase('ru-RU');
  const matches = team.members.filter((m) =>
    m.name.toLocaleLowerCase('ru-RU').includes(term),
  );
  const latest = (m: StaffMember) =>
    Date.parse(byId.get(m.userId)?.lastActivity ?? '') || 0;
  const filtered = matches
    .filter(filters[filter][1])
    .sort((a, b) =>
      sort === 'name'
        ? a.name.localeCompare(b.name, 'ru')
        : latest(b) - latest(a) || b.rank - a.rank,
    );
  const pages = Math.max(1, Math.ceil(filtered.length / 6));
  const page = Math.min(index, pages);
  const rows = filtered.slice((page - 1) * 6, page * 6);
  const person =
    rows.find((m) => m.userId === memberId) ??
    rows.find((m) => m.rank !== 4) ??
    rows[0];
  const props = person
    ? {
        person,
        quality: byId.get(person.userId),
        history: team.history.filter((item) => item.userId === person.userId),
        viewerId,
        categories,
        edit,
        changePage,
        rolesView,
      }
    : null;
  if (access)
    return (
      <>
        <button
          type='button'
          onClick={() => changePage(false)}
          className='mb-4 inline-flex min-h-11 items-center gap-3 font-semibold text-[#c1a1ff]'
        >
          <LuArrowLeft aria-hidden />К команде
        </button>
        {props ? (
          <Details {...props} />
        ) : (
          <p>Выберите сотрудника в списке команды.</p>
        )}
      </>
    );
  return (
    <div className='grid min-w-0 gap-5'>
      <div className='grid min-w-0 gap-5 min-[88.125rem]:grid-cols-[minmax(0,864fr)_minmax(0,643fr)]'>
        <div className={cn(panel, '@container flex flex-col')}>
          <div className='grid gap-[14px] px-[21px] pt-5 @[580px]:grid-cols-[minmax(0,1fr)_244px]'>
            <label className='relative'>
              <LuSearch
                aria-hidden
                size={18}
                className='absolute top-4 left-[18px] text-[#a2a9c0]'
              />
              <input
                aria-label='Найти модератора'
                className={field}
                type='search'
                value={query}
                onChange={(event) => {
                  setQuery(event.target.value);
                  setIndex(1);
                }}
                placeholder='Имя или @ник модератора'
              />
            </label>
            <label className='relative'>
              <LuArrowDownWideNarrow
                aria-hidden
                size={18}
                className='absolute top-4 left-[18px] text-[#b7bbd0]'
              />
              <select
                aria-label='Сортировка команды'
                className={cn(field, 'text-[15px] font-semibold')}
                value={sort}
                onChange={(event) => {
                  setSort(event.target.value);
                  setIndex(1);
                }}
              >
                <option value='activity'>По активности</option>
                <option value='name'>По имени</option>
              </select>
            </label>
          </div>
          <div className='mt-[17px] mb-[18px] flex flex-wrap gap-2.5 px-[21px]'>
            {filters.map(([label, include], i) => (
              <button
                type='button'
                key={label}
                aria-pressed={i === filter}
                title={
                  i === 3
                    ? 'Активная сессия и посещение за последние пять минут'
                    : undefined
                }
                onClick={() => {
                  setFilter(i);
                  setIndex(1);
                }}
                className={cn(
                  'inline-flex min-h-[42px] items-center gap-2 rounded-[10px] border border-[#292d3f] bg-[#1c2130] px-3 text-[15px] font-semibold text-[#b7bbd0] hover:border-[#7047a9]',
                  i === filter &&
                    'border-[#7047a9] bg-[#2e224d] text-[#c1a1ff]',
                )}
              >
                {i === 3 && (
                  <span className='size-1.5 rounded-full bg-[#62dbaf]' />
                )}
                {label}
                <span className='min-w-6 text-sm'>
                  {matches.filter(include).length}
                </span>
              </button>
            ))}
          </div>
          <div
            className={cn(
              line,
              'mx-[13px] mb-3 hidden text-[15px] leading-7 font-semibold text-[#a2a9c0] @[740px]:grid',
            )}
          >
            <span>{rolesView ? 'Сотрудник' : 'Модератор'}</span>
            <span>Последнее действие</span>
            <span>Дел за 30 дн.</span>
            <span>Доступ</span>
          </div>
          <div className='flex-1 space-y-[3px] border-t border-[#292d3f] px-[13px] py-2.5'>
            {!rows.length && (
              <p role='status' className='p-5 text-[#b7bbd0]'>
                Нет сотрудников с такими параметрами.
              </p>
            )}
            {rows.map((m) => {
              const value = byId.get(m.userId);
              const selected = person?.userId === m.userId;
              return (
                <button
                  key={m.userId}
                  type='button'
                  className={cn(
                    line,
                    'relative min-h-[88px] w-full rounded-xl border border-transparent py-2 hover:bg-white/5',
                    selected
                      ? 'border-[#7651b9] bg-[#282042]'
                      : 'border-b-[#292d3f]',
                  )}
                  aria-pressed={selected}
                  onClick={() => select(m.userId)}
                >
                  {selected && (
                    <span className='absolute top-5 left-0 h-[46px] w-1 rounded bg-[#a26aff]' />
                  )}
                  <span className='flex min-w-0 items-center gap-4'>
                    <span className='hidden @[420px]:block'>
                      <Portrait person={m} />
                    </span>
                    <span className='min-w-0'>
                      <span className='block truncate text-[17px] font-semibold'>
                        {m.name}
                      </span>
                      <span className='block truncate text-sm text-[#a2a9c0]'>
                        @{m.name}
                      </span>
                    </span>
                  </span>
                  <span className='hidden text-[15px] text-[#b7bbd0] @[740px]:block'>
                    {value?.lastActivity
                      ? accountDate(value.lastActivity)
                      : '—'}
                  </span>
                  <span className='hidden pl-5 text-[17px] font-semibold @[740px]:block'>
                    {value?.recentCases ?? '—'}
                  </span>
                  <MemberStatus person={m} />
                  <LuChevronRight
                    aria-hidden
                    className='hidden text-[#b7bbd0] @[740px]:block'
                  />
                </button>
              );
            })}
          </div>
          <div className='flex min-h-11 flex-wrap items-center justify-between gap-2 border-t border-[#292d3f] px-6 py-2 text-sm text-[#a2a9c0]'>
            <span>
              Показано {rows.length} из {filtered.length}
            </span>
            {pages > 1 ? (
              <AdminPager page={page} pages={pages} navigate={setIndex} />
            ) : (
              <span>Выберите сотрудника, чтобы открыть карточку</span>
            )}
          </div>
        </div>
        {props && <Summary {...props} />}
      </div>
      {props && <Details {...props} />}
    </div>
  );
}
