import {
  LuBan,
  LuBell,
  LuCircleCheck,
  LuExternalLink,
  LuHistory,
  LuLockKeyhole,
  LuLogOut,
  LuShieldCheck,
  LuUserCog,
  LuVolume2,
  LuVolumeX,
} from 'react-icons/lu';
import Link from 'next/link';

import AdminPager from './AdminPager';
import {
  accountDate,
  type AccountDialog,
  actionTitles,
  roles,
  softButton,
} from './userModel';

import { StatusBadge } from '@/entities/appeal';
import { RoleBadge } from '@/entities/user';

import type {
  AdminUser,
  AdminUserActionKind,
  AdminUserDetails,
} from '@/shared/api/generated';
import { AppRouter } from '@/shared/config/app-router';
import { cn } from '@/shared/lib/classNames';
import { restrictionTime } from '@/shared/lib/helpers/accountRestriction';
import { ProfileAvatar } from '@/shared/ui';

export function AccountRole({ user }: { user: AdminUser }) {
  return (
    <RoleBadge
      role={user.role}
      className={cn(
        'text-xs',
        user.role === 'member' && 'text-blue-200',
        user.role === 'moderator' && 'bg-violet-500/20 text-violet-200',
      )}
    />
  );
}

export function AccountStatus({ user }: { user: AdminUser }) {
  return (
    <span className='flex flex-wrap gap-1.5 text-xs font-medium'>
      {user.ban && (
        <span className='inline-flex items-center gap-1.5 rounded-lg bg-rose-500/10 px-2.5 py-1.5 text-rose-300'>
          <LuBan aria-hidden size={14} />
          Блокировка
        </span>
      )}
      {user.mute && (
        <span className='inline-flex items-center gap-1.5 rounded-lg bg-amber-400/10 px-2.5 py-1.5 text-amber-200'>
          <LuVolumeX aria-hidden size={14} />
          Мут
        </span>
      )}
      {!user.ban && !user.mute && (
        <span className='inline-flex items-center gap-1.5 rounded-lg bg-emerald-400/10 px-2.5 py-1.5 text-emerald-300'>
          <LuCircleCheck aria-hidden size={14} />
          Без ограничений
        </span>
      )}
    </span>
  );
}

function ActiveLimits({ user }: { user: AdminUser }) {
  return (['ban', 'mute'] as const).map((type) => {
    const limit = user[type];
    return (
      limit && (
        <div
          key={limit.id}
          className={cn(
            'grid gap-1.5 rounded-xl border p-4 text-sm leading-6 wrap-anywhere',
            type === 'ban'
              ? 'border-rose-400/20 bg-rose-500/5 text-rose-200'
              : 'border-amber-300/15 bg-amber-400/5 text-amber-200',
          )}
        >
          <strong>
            {actionTitles[type]} {restrictionTime(limit.expiresAt)}
          </strong>
          <p className='whitespace-pre-line text-slate-200'>{limit.reason}</p>
        </div>
      )
    );
  });
}

function ActionButtons({
  user,
  open,
}: {
  user: AdminUser;
  open: (action: AccountDialog) => void;
}) {
  const show = (action: AdminUserActionKind) => open({ action, account: user });
  return (
    <div className='grid gap-2 sm:flex sm:flex-wrap sm:gap-3'>
      {!user.ban && (
        <button
          type='button'
          className={softButton}
          onClick={() => show('warn')}
        >
          <LuBell size={17} aria-hidden />
          Предупредить
        </button>
      )}
      {user.mute ? (
        <button
          type='button'
          className={cn(softButton, 'text-emerald-300')}
          onClick={() => show('unmute')}
        >
          <LuVolume2 size={17} aria-hidden />
          Снять мут
        </button>
      ) : (
        !user.ban && (
          <button
            type='button'
            className={cn(softButton, 'text-amber-200')}
            onClick={() => show('mute')}
          >
            <LuVolumeX size={17} aria-hidden />
            Назначить мут
          </button>
        )
      )}
      {user.ban ? (
        <button
          type='button'
          className={cn(softButton, 'text-emerald-300')}
          onClick={() => show('unban')}
        >
          <LuShieldCheck size={17} aria-hidden />
          Разблокировать
        </button>
      ) : (
        <button
          type='button'
          className={cn(
            softButton,
            'border-rose-400/20 bg-rose-500/5 text-rose-300 enabled:hover:bg-rose-500/10',
          )}
          onClick={() => show('ban')}
        >
          <LuBan size={17} aria-hidden />
          Заблокировать
        </button>
      )}
      <button type='button' className={softButton} onClick={() => show('role')}>
        <LuUserCog size={17} aria-hidden />
        Изменить роль
      </button>
      <button
        type='button'
        className={softButton}
        disabled={!user.sessionCount}
        onClick={() => show('logout')}
      >
        <LuLogOut size={17} aria-hidden />
        Завершить сеансы
      </button>
    </div>
  );
}

interface Props {
  data: AdminUserDetails;
  self: boolean;
  open: (action: AccountDialog) => void;
  navigate: (page: number) => void;
  page: number;
  pages: number;
}
export function UserDetails({
  data,
  self,
  open,
  navigate,
  page,
  pages,
}: Props) {
  const { account: user, history, total } = data;
  const name = user.displayName || user.username;
  const stats = [
    ['Посты', user.postCount],
    ['Комментарии', user.commentCount],
    ['Жалобы на автора', user.pendingReports + user.reviewedReports],
    ['Активные сеансы', user.sessionCount],
  ] as const;
  return (
    <div className='grid min-w-0 gap-5'>
      <section
        className='bg-dark-1b grid min-w-0 gap-5 rounded-2xl border border-white/[0.08] p-4 sm:gap-6 sm:p-7'
        aria-label='Карточка пользователя'
      >
        <div className='flex flex-wrap items-start gap-4'>
          <ProfileAvatar
            authorName={name}
            avatarUrl={user.avatarUrl}
            width={72}
            height={72}
            className='size-14 shrink-0 sm:size-[72px]'
          />
          <div className='grid min-w-0 flex-1 basis-44 gap-1.5 wrap-anywhere'>
            <div className='flex flex-wrap items-center gap-2.5'>
              <h2 className='text-xl leading-tight font-bold sm:text-2xl'>
                {name}
              </h2>
              <AccountRole user={user} />
              <AccountStatus user={user} />
            </div>
            <p className='text-sm text-slate-300'>
              @{user.username}{' '}
              <span className='ml-1.5 text-slate-400'>#{user.id}</span>
            </p>
            <span className='text-sm text-slate-400'>{user.email}</span>
          </div>
          <Link
            target='_blank'
            rel='noopener noreferrer'
            href={AppRouter.user.getRoute(String(user.id))}
            className='inline-flex min-h-10 items-center gap-2 text-sm text-violet-300 hover:text-violet-200'
          >
            Открыть профиль <LuExternalLink size={16} aria-hidden />
            <span className='sr-only'>в новой вкладке</span>
          </Link>
        </div>
        <div className='flex flex-wrap gap-x-7 gap-y-2 text-sm text-slate-400'>
          <span>
            Регистрация{' '}
            <time className='text-slate-200' dateTime={user.createdAt}>
              {accountDate(user.createdAt)}
            </time>
          </span>
          <span>
            Последняя активность{' '}
            <time className='text-slate-200' dateTime={user.lastActivity}>
              {accountDate(user.lastActivity)}
            </time>
          </span>
        </div>
        <dl className='grid grid-cols-2 gap-2 sm:grid-cols-4 sm:gap-3'>
          {stats.map(([label, count]) => (
            <div
              key={label}
              className='rounded-xl bg-black/20 px-3 py-4 sm:px-5'
            >
              <dt className='text-xs leading-5 text-slate-400 sm:text-sm'>
                {label}
              </dt>
              <dd className='mt-1 flex flex-wrap items-baseline gap-1.5 text-2xl font-semibold tabular-nums'>
                {count}
                {label === 'Жалобы на автора' && user.pendingReports > 0 && (
                  <span className='text-xs font-medium text-amber-200'>
                    Открыто {user.pendingReports}
                  </span>
                )}
              </dd>
            </div>
          ))}
        </dl>
        <ActiveLimits user={user} />
        {self || user.role === 'superAdmin' ? (
          <p className='flex items-start gap-2 text-sm leading-6 text-slate-400'>
            <LuLockKeyhole size={17} className='mt-0.5 shrink-0' aria-hidden />
            {self
              ? 'Это ваш аккаунт. Действия со своей учётной записью в админке недоступны.'
              : 'Аккаунт суперадмина защищён от изменений.'}
          </p>
        ) : (
          <ActionButtons user={user} open={open} />
        )}
      </section>
      <section
        aria-label='История действий'
        className='bg-dark-1b grid min-w-0 gap-5 rounded-2xl border border-white/[0.08] p-4 sm:p-7'
      >
        <h2 className='flex items-center gap-2.5 text-lg font-semibold'>
          <LuHistory aria-hidden className='text-violet-300' />
          История действий{' '}
          <span className='text-sm font-normal text-slate-400'>{total}</span>
        </h2>
        {!history.length ? (
          <p className='text-sm text-slate-400'>
            Действий с аккаунтом пока не было.
          </p>
        ) : (
          <ol className='divide-y divide-white/[0.08]'>
            {history.map((event) => {
              const type = event.action;
              return (
                <li
                  key={event.id}
                  className='grid gap-2 py-4 text-sm leading-6 wrap-anywhere first:pt-0 last:pb-0'
                >
                  <div className='flex flex-wrap items-center justify-between gap-x-3 gap-y-1'>
                    <div className='flex flex-wrap items-center gap-2'>
                      <span className='text-xs text-slate-400'>
                        #{event.id}
                      </span>
                      <span className='font-semibold text-violet-200'>
                        {actionTitles[type]}
                        {(type === 'mute' || type === 'ban') &&
                          ' ' + restrictionTime(event.expiresAt)}
                      </span>
                      {event.liftedId && (
                        <span className='text-slate-400'>
                          по решению №{event.liftedId}
                        </span>
                      )}
                      {event.previousRole && event.newRole && (
                        <span>
                          {roles[event.previousRole]} → {roles[event.newRole]}
                        </span>
                      )}
                    </div>
                    <time className='text-slate-400' dateTime={event.createdAt}>
                      {accountDate(event.createdAt)}
                    </time>
                  </div>
                  <p className='whitespace-pre-line text-slate-200'>
                    {event.reason}
                  </p>
                  {event.appealId && event.appealStatus && (
                    <div className='grid gap-2 rounded-xl bg-white/[0.03] p-3'>
                      <div className='flex flex-wrap items-center gap-2'>
                        <span>Апелляция №{event.appealId}</span>
                        <StatusBadge status={event.appealStatus} />
                        {event.appealResolution === 'reverse' && (
                          <strong className='text-emerald-200'>
                            Наказание отменено
                          </strong>
                        )}
                        {event.shortenedUntil && (
                          <strong className='text-emerald-200'>
                            Срок сокращён до {accountDate(event.shortenedUntil)}
                          </strong>
                        )}
                      </div>
                      {event.appealReply && (
                        <p className='whitespace-pre-line text-slate-300'>
                          {event.appealReply}
                        </p>
                      )}
                    </div>
                  )}
                  <div className='flex flex-wrap gap-x-4 text-xs text-slate-400'>
                    <span>
                      @{event.actor} · ID {event.actorId}
                    </span>
                    {event.endedSessions > 0 && (
                      <span>Завершено сеансов — {event.endedSessions}</span>
                    )}
                  </div>
                </li>
              );
            })}
          </ol>
        )}
        <AdminPager page={page} pages={pages} navigate={navigate} />
      </section>
    </div>
  );
}
