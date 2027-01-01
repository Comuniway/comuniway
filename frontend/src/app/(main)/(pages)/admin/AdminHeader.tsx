import { type ReactNode, useEffect, useId, useRef, useState } from 'react';
import { IoMdNotifications } from 'react-icons/io';
import { LuRefreshCw, LuSearch } from 'react-icons/lu';
import { useQuery } from '@tanstack/react-query';

import { useListSearch } from './AdminCollection';
import { AdminLink } from './EditorExit';
import { type Tab, useAdminQueries } from './model';

import { useUser } from '@/entities/user';

import {
  adminPostsList,
  adminUsersSearch,
  type StaffAccess,
} from '@/shared/api/generated';
import { AppRouter } from '@/shared/config/app-router';
import { cn } from '@/shared/lib/classNames';
import { ProfileAvatar } from '@/shared/ui';

export type SearchTarget =
  | { kind: 'user'; id: number }
  | { kind: 'post'; query: string };

function AdminSearch({
  select,
  disabled,
}: {
  select: (target: SearchTarget) => void;
  disabled: boolean;
}) {
  const { term, setTerm, query, waiting } = useListSearch();
  const [open, setOpen] = useState(false);
  const id = useId();
  const box = useRef<HTMLDivElement>(null);
  const { key, privateQuery } = useAdminQueries();
  const enabled = open && !!query && !waiting && !disabled;
  const matches = useQuery({
    ...privateQuery,
    queryKey: [...key, 'lookup', query],
    enabled,
    refetchInterval: false,
    queryFn: async ({ signal }) => {
      const options = {
        signal,
        throwOnError: true,
        cache: 'no-store',
      } as const;
      const [users, posts] = await Promise.all([
        adminUsersSearch({
          ...options,
          body: { search: query.replace(/^[@#]/, '') },
          query: { limit: 4 },
        }),
        query.includes('@')
          ? undefined
          : adminPostsList({
              ...options,
              query: {
                q: query,
                visibility: 'all',
                limit: 4,
              },
            }),
      ]);
      return { users: users.data.items, posts: posts?.data.items ?? [] };
    },
  });
  useEffect(() => {
    if (!open) return;
    const outside = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [open]);
  const choose = (target: SearchTarget) => {
    setOpen(false);
    setTerm('');
    select(target);
  };
  const show = open && !!term.trim() && !disabled;
  const row =
    'flex min-h-11 w-full items-center gap-3 rounded-lg px-3 text-left text-sm hover:bg-white/5 focus-visible:bg-white/10';
  return (
    <div
      ref={box}
      className='relative min-w-0 flex-1 lg:max-w-[550px]'
      role='search'
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          box.current?.querySelector('input')?.focus();
          setOpen(false);
        }
      }}
    >
      <div className='flex h-[42px] items-center gap-2 rounded-[10px] border border-[#9e9e9e] pl-2 focus-within:border-[#c1a1ff] sm:h-[46px]'>
        <LuSearch aria-hidden size={20} className='shrink-0 text-[#9e9e9e]' />
        <input
          className='peer min-w-0 flex-1 pr-3 text-base outline-none placeholder:text-transparent sm:placeholder:text-[#9e9e9e] md:text-[18px]'
          type='search'
          aria-label='Поиск по Comuniway'
          placeholder='Поиск по Comuniway'
          disabled={disabled}
          maxLength={100}
          value={term}
          autoComplete='off'
          aria-controls={show ? id : undefined}
          onChange={(e) => {
            setTerm(e.target.value);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onClick={() => setOpen(true)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              box.current?.querySelector('button')?.focus();
            }
            if (e.key === 'Enter' && enabled && matches.data) {
              const first = matches.data.users[0];
              if (first) choose({ kind: 'user', id: first.id });
              else if (matches.data.posts.length)
                choose({
                  kind: 'post',
                  query: String(matches.data.posts[0].id),
                });
            }
          }}
        />
        <span
          aria-hidden
          className='pointer-events-none absolute left-[37px] hidden text-base text-[#9e9e9e] max-sm:peer-placeholder-shown:block'
        >
          Поиск
        </span>
      </div>
      {show && (
        <div
          id={id}
          className='absolute top-full left-0 z-30 mt-2 max-h-[60dvh] w-full min-w-[min(74vw,300px)] overflow-y-auto rounded-2xl border border-[#292d3f] bg-[#151925] p-2 text-sm shadow-2xl'
        >
          {waiting || matches.isFetching ? (
            <p role='status' className='p-3'>
              Ищем…
            </p>
          ) : matches.isError ? (
            <p role='alert' className='p-3'>
              Не удалось выполнить поиск.
            </p>
          ) : (
            matches.data && (
              <>
                {matches.data.users.map((user) => (
                  <button
                    type='button'
                    className={row}
                    key={'u' + user.id}
                    onClick={() => choose({ kind: 'user', id: user.id })}
                  >
                    <ProfileAvatar
                      width={30}
                      height={30}
                      avatarUrl={user.avatarUrl}
                      authorName={user.username}
                      className='size-[30px] shrink-0'
                    />
                    <span className='truncate'>
                      {user.displayName || user.username} · @{user.username}
                    </span>
                  </button>
                ))}
                {matches.data.posts.map((post) => (
                  <button
                    type='button'
                    className={row}
                    key={'p' + post.id}
                    onClick={() =>
                      choose({ kind: 'post', query: String(post.id) })
                    }
                  >
                    <span className='text-[#c1a1ff]'>#{post.id}</span>
                    <span className='truncate'>{post.title}</span>
                  </button>
                ))}
                {!matches.data.users.length && !matches.data.posts.length && (
                  <p role='status' className='p-3'>
                    Ничего не найдено
                  </p>
                )}
              </>
            )
          )}
        </div>
      )}
    </div>
  );
}

type Props = {
  menu: ReactNode;
  desktopMenu: ReactNode;
  access: StaffAccess;
  navigate: (tab: Tab) => void;
  unread?: number;
  refresh?: () => void;
  refreshing?: boolean;
  select?: (target: SearchTarget) => void;
  busy?: boolean;
  tab: Tab;
};
export default function AdminHeader({
  menu,
  desktopMenu,
  select,
  navigate,
  unread,
  busy,
  tab,
  refresh,
  refreshing,
  access,
}: Props) {
  const { user } = useUser();
  const title = user?.user.name ?? 'Профиль';
  return (
    <header className='relative z-20 flex h-[68px] items-center justify-between gap-2 border-b border-[#9e9e9e]/10 bg-[#0e1019] px-3 md:h-[85px] md:gap-6 md:px-6 2xl:px-9'>
      {menu}
      {desktopMenu}
      {select && access.rank === 4 ? (
        <AdminSearch key={tab} select={select} disabled={!!busy} />
      ) : (
        <div className='flex-1' />
      )}
      <div className='flex shrink-0 items-center gap-2 sm:gap-4 2xl:gap-[25px]'>
        {refresh && (
          <button
            type='button'
            className='z-10 grid size-8 place-items-center rounded-lg text-[#a2a9c0] hover:text-white sm:size-9 2xl:absolute 2xl:top-6 2xl:right-[306px]'
            aria-label='Обновить данные'
            title='Обновить данные'
            disabled={busy || refreshing}
            onClick={refresh}
          >
            <LuRefreshCw
              size={18}
              aria-hidden
              className={cn(refreshing && 'motion-safe:animate-spin')}
            />
          </button>
        )}
        {access.rank === 4 && (
          <button
            type='button'
            aria-pressed={tab === 'alerts'}
            disabled={busy}
            aria-label={
              'Уведомления администрации' + (unread ? ' · новых ' + unread : '')
            }
            onClick={() => navigate('alerts')}
            className='relative grid size-[30px] place-items-center text-white hover:text-[#c1a1ff]'
          >
            <IoMdNotifications aria-hidden size={29} />
            {!!unread && (
              <span className='bg-purple-86 absolute -top-2 -right-1 min-w-5 rounded-full px-1 text-[11px] leading-5 font-semibold'>
                {unread > 99 ? '99+' : unread}
              </span>
            )}
          </button>
        )}
        <AdminLink
          href={AppRouter.profile.root}
          className='flex min-h-11 items-center gap-2.5'
        >
          <ProfileAvatar
            authorName={title}
            avatarUrl={user?.user.avatarUrl}
            width={30}
            height={30}
            className='size-[30px] shrink-0'
          />
          <span className='hidden max-w-[153px] flex-col md:flex 2xl:w-[153px]'>
            <span className='truncate text-[18px] leading-[26px]'>{title}</span>
            <span className='truncate text-sm leading-5 text-[#9e9e9e]'>
              {access.rank === 4 ? 'Суперадмин' : access.roleName}
            </span>
          </span>
        </AdminLink>
      </div>
    </header>
  );
}
