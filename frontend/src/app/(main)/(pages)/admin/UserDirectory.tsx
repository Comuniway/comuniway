import type { RefObject } from 'react';
import {
  LuArrowDownWideNarrow,
  LuChevronDown,
  LuChevronRight,
  LuInfo,
  LuSearch,
  LuUsers,
  LuX,
} from 'react-icons/lu';

import AdminPager from './AdminPager';
import { AccountStatus, Avatar, roleColor } from './UserDetails';
import { roles, softButton, states } from './userModel';

import type {
  AdminUserPage,
  AdminUserSearch,
  UserRole,
} from '@/shared/api/generated';
import { cn } from '@/shared/lib/classNames';
import { Bone } from '@/shared/ui';

export const usersPerPage = 6;
interface Props {
  search: RefObject<HTMLInputElement | null>;
  term: string;
  setTerm: (value: string) => void;
  filters: AdminUserSearch;
  filter: (changes: AdminUserSearch) => void;
  reset: () => void;
  page: number;
  changePage: (page: number) => void;
  data?: AdminUserPage;
  loading: boolean;
  error: boolean;
  retry: () => void;
  selected?: number;
  select: (id: number) => void;
}

const grid =
  'grid min-w-0 items-center @[720px]/directory:grid-cols-[34%_13.3%_24.7%_1fr_18px]';
const sortControl =
  'h-[50px] min-w-0 rounded-[10px] border border-[#343a4f] bg-[#101320] text-[#b7bbd0] focus-within:border-[#a26aff]';
const choices = [
  { label: 'Все', key: 'all' },
  { label: 'В сети', key: 'online' },
  { label: 'Участники', key: 'members' },
  { label: 'Невоспитанный', key: 'rude' },
] as const;

function FilterHeading({
  title,
  label,
  value,
  options,
  change,
}: {
  title: string;
  label: string;
  value?: string;
  options: Record<string, string>;
  change: (value: string) => void;
}) {
  return (
    <label
      className={cn(
        'inline-flex min-w-0 cursor-pointer items-center gap-1 text-[13px] focus-within:text-[#c1a1ff] @[720px]/directory:text-[15px]',
        value && 'text-[#c1a1ff]',
      )}
    >
      <span className='relative max-w-full min-w-0 rounded focus-within:ring-2 focus-within:ring-violet-400'>
        <span className='flex min-w-0 items-center gap-1'>
          <span className='truncate'>{value ? options[value] : title}</span>
          <LuChevronDown size={14} className='shrink-0' aria-hidden />
        </span>
        <select
          aria-label={label}
          value={value ?? ''}
          onChange={(e) => change(e.target.value)}
          className='absolute inset-0 h-full w-full cursor-pointer scheme-dark opacity-0'
        >
          <option value=''>
            {label === 'Роль' ? 'Все роли' : 'Все состояния'}
          </option>
          {Object.entries(options).map(([id, name]) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
      </span>
    </label>
  );
}

export function UserDirectory({
  search,
  term,
  setTerm,
  filters,
  filter,
  reset,
  page,
  changePage,
  data,
  loading,
  error,
  retry,
  selected,
  select,
}: Props) {
  const { scope, role, status, order } = filters;
  const limited = scope === 'team' || scope === 'restricted';
  const total = data?.total ?? 0;
  const start = (page - 1) * usersPerPage;
  const active =
    scope === 'online'
      ? 'online'
      : role === 'member'
        ? 'members'
        : role === 'rude'
          ? 'rude'
          : !role
            ? 'all'
            : undefined;
  return (
    <div className='@container/directory flex min-w-0 flex-col overflow-hidden rounded-2xl border border-[#292d3f] bg-[#151925] @[1080px]/users:min-h-[797px]'>
      <form
        role='search'
        aria-label='Поиск пользователей'
        className='grid min-w-0 gap-3.5 px-3 pt-5 @[520px]/directory:grid-cols-[minmax(0,1fr)_30%] @[520px]/directory:px-[21px]'
        onSubmit={(e) => {
          e.preventDefault();
          filter({});
        }}
      >
        <div
          className={cn(
            sortControl,
            'flex items-center gap-3 pr-1 pl-4 text-[#a2a9c0]',
          )}
        >
          <LuSearch aria-hidden size={21} className='shrink-0' />
          <input
            ref={search}
            type='text'
            autoComplete='off'
            spellCheck={false}
            aria-label='Поиск по имени, ID или почте'
            placeholder='Имя, @ник или ID пользователя'
            maxLength={320}
            value={term}
            onChange={(e) => setTerm(e.target.value)}
            className='min-w-0 flex-1 text-base font-medium text-[#f8f9fe] outline-none placeholder:text-[#a2a9c0]'
          />
          {term && (
            <button
              type='button'
              aria-label='Очистить поиск'
              className='grid size-10 shrink-0 place-items-center rounded-lg hover:bg-white/5 hover:text-white'
              onClick={() => {
                setTerm('');
                filter({ search: undefined });
                search.current?.focus();
              }}
            >
              <LuX size={17} aria-hidden />
            </button>
          )}
        </div>
        <div className={cn(sortControl, 'relative flex items-center')}>
          <LuArrowDownWideNarrow
            size={20}
            aria-hidden
            className='pointer-events-none absolute left-4 hidden @[675px]/directory:block'
          />
          <select
            aria-label='Сортировка'
            value={order ?? ''}
            onChange={(e) =>
              filter({
                order: (e.target.value ||
                  undefined) as AdminUserSearch['order'],
              })
            }
            className='h-full w-full appearance-none truncate rounded-[10px] bg-transparent px-3 text-[15px] font-semibold scheme-dark outline-none @[675px]/directory:pl-[49px]'
          >
            <option value=''>По умолчанию</option>
            <option value='oldest'>Сначала старые</option>
            <option value='name'>По никнейму</option>
          </select>
        </div>
      </form>
      <div className='mt-[17px] flex min-h-[42px] flex-wrap items-center gap-2.5 px-3 text-[15px] font-semibold @[520px]/directory:px-[21px]'>
        {limited ? (
          <p className='flex items-center gap-2.5 font-medium text-[#b7bbd0]'>
            <LuInfo size={18} aria-hidden className='shrink-0' />
            {scope === 'team'
              ? 'Суперадмины, модераторы и участники с действующими полномочиями.'
              : 'Здесь показаны только действующие ограничения доступа.'}
          </p>
        ) : (
          choices.map((choice) => (
            <button
              key={choice.key}
              type='button'
              className='flex min-h-[42px] items-center gap-2 rounded-[10px] border border-[#292d3f] bg-[#1c2130] px-3 text-[#b7bbd0] hover:border-[#7047a9] aria-pressed:border-[#7047a9] aria-pressed:bg-[#2e224d] aria-pressed:text-[#c1a1ff]'
              aria-pressed={choice.key === active}
              title={
                choice.key === 'online'
                  ? 'Активный сеанс и вход или посещение за последние пять минут'
                  : undefined
              }
              onClick={() =>
                filter({
                  scope: choice.key === 'online' ? 'online' : undefined,
                  role:
                    choice.key === 'members'
                      ? 'member'
                      : choice.key === 'rude'
                        ? 'rude'
                        : undefined,
                })
              }
            >
              {choice.key === 'online' && (
                <span className='size-1.5 rounded-full bg-[#62dbaf]' />
              )}
              {choice.label}{' '}
              {data?.counts && (
                <span className='min-w-[21px] text-sm tabular-nums'>
                  {data.counts[choice.key]}
                </span>
              )}
            </button>
          ))
        )}
        {(status || role || order || term || scope === 'online') && (
          <button
            type='button'
            onClick={reset}
            className='min-h-9 text-sm text-[#c1a1ff] hover:text-white'
          >
            Сбросить фильтры
          </button>
        )}
      </div>
      <div
        className={cn(
          grid,
          'mt-2 grid-cols-[minmax(0,1fr)_auto] gap-x-4 border-b border-[#292d3f] px-4 py-3 text-[15px] leading-6 font-semibold text-[#a2a9c0] @[720px]/directory:gap-0 @[720px]/directory:px-[33px]',
        )}
      >
        <span className='hidden @[720px]/directory:block'>Пользователь</span>
        <span className='hidden @[720px]/directory:block'>ID</span>
        <FilterHeading
          title='Роль'
          label='Роль'
          options={roles}
          value={role}
          change={(val) =>
            filter({ role: (val || undefined) as UserRole | undefined })
          }
        />
        <FilterHeading
          title='Доступ'
          label='Состояние'
          options={states}
          value={status}
          change={(val) =>
            filter({ status: (val || undefined) as AdminUserSearch['status'] })
          }
        />
      </div>
      {error ? (
        <div className='grid justify-items-center gap-4 p-8'>
          <p role='alert'>Не удалось загрузить список пользователей.</p>
          <button type='button' className={softButton} onClick={retry}>
            Повторить
          </button>
        </div>
      ) : loading ? (
        <div role='status' className='grid gap-3 p-4'>
          <span className='sr-only'>Загрузка пользователей…</span>
          <Bone className='h-20 rounded-xl' />
          <Bone className='h-20 rounded-xl' />
        </div>
      ) : data && data.items.length ? (
        <ul className='grid min-w-0 gap-[3px] px-2 py-[11px] @[520px]/directory:px-[13px]'>
          {data.items.map((user) => {
            const name = user.displayName || user.username;
            return (
              <li key={user.id} className='min-w-0'>
                <button
                  type='button'
                  aria-pressed={selected === user.id}
                  aria-label={'Открыть карточку @' + user.username}
                  aria-describedby={'status-' + user.id}
                  onClick={() => select(user.id)}
                  className={cn(
                    grid,
                    'group relative min-h-[84px] w-full grid-cols-[minmax(0,1fr)_auto] gap-y-2 rounded-xl border border-transparent px-2 py-2 text-left transition-colors before:absolute before:inset-x-5 before:bottom-0 before:h-px before:bg-[#292d3f] hover:bg-[#211d35] aria-pressed:border-[#7651b9] aria-pressed:bg-[#282042] aria-pressed:before:hidden aria-pressed:after:absolute aria-pressed:after:top-1/2 aria-pressed:after:left-0 aria-pressed:after:h-[46px] aria-pressed:after:w-1 aria-pressed:after:-translate-y-1/2 aria-pressed:after:rounded-sm aria-pressed:after:bg-[#a26aff] @[520px]/directory:px-[19px]',
                  )}
                >
                  <span className='flex min-w-0 items-center gap-2 pr-2 @[520px]/directory:gap-4'>
                    <Avatar user={user} />
                    <span className='grid min-w-0 gap-0.5'>
                      <span className='truncate text-[17px] leading-[26px] font-semibold'>
                        {name}
                      </span>
                      <span className='truncate text-sm leading-[23px] font-medium text-[#a2a9c0]'>
                        @{user.username}
                      </span>
                    </span>
                  </span>
                  <span className='truncate pr-1 text-[15px] font-medium text-[#b7bbd0]'>
                    #{user.id}
                  </span>
                  <span
                    className={cn(
                      'truncate text-[14px] font-semibold @[720px]/directory:text-[15px]',
                      roleColor[user.role],
                    )}
                  >
                    {roles[user.role]}
                  </span>
                  <span id={'status-' + user.id}>
                    <AccountStatus user={user} />
                  </span>
                  <LuChevronRight
                    size={18}
                    aria-hidden
                    className='hidden text-[#a2a9c0] group-aria-pressed:text-[#c1a1ff] @[720px]/directory:block'
                  />
                </button>
              </li>
            );
          })}
        </ul>
      ) : (
        <div className='grid justify-items-center gap-3 px-4 py-16 text-center'>
          <LuUsers size={32} className='text-[#c1a1ff]' aria-hidden />
          <h2 className='text-xl font-semibold'>
            {page === 1
              ? 'Пользователи не найдены'
              : 'На этой странице больше нет пользователей'}
          </h2>
          {page > 1 ? (
            <button
              type='button'
              className={softButton}
              onClick={() => changePage(1)}
            >
              В начало списка
            </button>
          ) : (
            <p className='text-sm text-[#a2a9c0]'>
              Попробуйте другое имя или измените фильтры.
            </p>
          )}
        </div>
      )}
      {!!data?.items.length && !error && !loading && (
        <div className='mt-auto flex min-h-[61px] flex-wrap items-center justify-between gap-2 border-t border-[#292d3f] px-4 py-2 @[520px]/directory:px-[22px]'>
          <span
            role='status'
            className='text-[15px] font-medium text-[#a2a9c0] @[520px]/directory:pl-1.5'
          >
            {start + 1}–{start + data.items.length} из {total} в выборке
          </span>
          <AdminPager
            page={page}
            pages={Math.ceil(total / usersPerPage)}
            navigate={changePage}
          />
        </div>
      )}
    </div>
  );
}
