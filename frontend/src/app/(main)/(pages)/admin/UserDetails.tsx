import {
  LuArrowLeft,
  LuBan,
  LuBell,
  LuChevronRight,
  LuCircleCheck,
  LuClock3,
  LuExternalLink,
  LuHistory,
  LuInfo,
  LuLockKeyhole,
  LuLogOut,
  LuScale,
  LuShieldAlert,
  LuShieldCheck,
  LuUserCog,
  LuUserRound,
  LuUsers,
  LuVolume2,
  LuVolumeX,
} from 'react-icons/lu';
import Image from 'next/image';
import Link from 'next/link';

import AdminPager from './AdminPager';
import {
  accountDate,
  type AccountDialog,
  actionTitles,
  roles,
} from './userModel';

import { StatusBadge } from '@/entities/appeal';

import type {
  AdminUser,
  AdminUserActionKind,
  AdminUserDetails,
  UserRole,
} from '@/shared/api/generated';
import { AppRouter } from '@/shared/config/app-router';
import { isApiUrl } from '@/shared/guards/isApiUrl.guard';
import { cn } from '@/shared/lib/classNames';
import { restrictionTime } from '@/shared/lib/helpers/accountRestriction';
import { ProfileAvatar } from '@/shared/ui';

export const roleColor: Record<UserRole, string> = {
  member: 'text-[#78aeff]',
  moderator: 'text-[#62dbaf]',
  superAdmin: 'text-[#c1a1ff]',
  rude: 'text-[#f2b769]',
};
const shortDate = new Intl.DateTimeFormat('ru-RU', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
});
const panel =
  'min-w-0 overflow-hidden rounded-2xl border border-[#292d3f] bg-[#151925]';
const button =
  'inline-flex min-h-[54px] items-center justify-center gap-2.5 rounded-[10px] border border-[#353a4c] bg-[#1c2130] px-3 py-2 text-base font-semibold transition-colors enabled:hover:bg-[#302844] disabled:opacity-55';

export function Avatar({
  user,
  large = false,
}: {
  user: AdminUser;
  large?: boolean;
}) {
  return (
    <span
      className={cn(
        'relative block shrink-0 rounded-full bg-[#151925]',
        large
          ? 'size-[95px] border-[6px] border-[#151925] @[500px]/card:size-[123px]'
          : 'size-[44px] @[520px]/directory:size-[50px]',
      )}
    >
      <ProfileAvatar
        authorName={user.displayName || user.username}
        avatarUrl={user.avatarUrl}
        width={large ? 111 : 50}
        height={large ? 111 : 50}
        className='size-full'
      />
      {user.online && (
        <span
          title='В сети'
          className={cn(
            'absolute right-0 bottom-0 rounded-full border-[#151925] bg-[#62dbaf]',
            large ? 'size-[21px] border-[3px]' : 'size-[15px] border-2',
          )}
        />
      )}
    </span>
  );
}

export function AccountStatus({ user }: { user: AdminUser }) {
  return (
    <span
      className={cn(
        'inline-flex min-h-[30px] items-center gap-2 rounded-[9px] bg-current/10 px-2.5 text-[13px] leading-5 font-semibold @[500px]/card:text-sm @[720px]/directory:text-sm',
        user.ban
          ? 'text-[#fa829c]'
          : user.mute
            ? 'text-[#f2b769]'
            : 'text-[#62dbaf]',
      )}
    >
      <span className='size-1.5 shrink-0 rounded-full bg-current' />
      {user.ban
        ? user.ban.expiresAt
          ? 'Временный бан'
          : 'Заблокирован'
        : user.mute
          ? 'Ограничен'
          : 'Активен'}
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

export type UserView = 'card' | 'history' | 'measures';
interface Props {
  data: AdminUserDetails;
  self: boolean;
  view: UserView;
  changeView: (view: UserView) => void;
  open: (action: AccountDialog) => void;
  showList: () => void;
  navigate: (page: number) => void;
  page: number;
  pages: number;
}
function Measures({ user, open }: { user: AdminUser; open: Props['open'] }) {
  const choices: [AdminUserActionKind, string, string, typeof LuBan][] = [];
  if (!user.ban)
    choices.push([
      'warn',
      'Предупредить',
      'Уведомление без ограничений',
      LuBell,
    ]);
  if (user.mute)
    choices.push([
      'unmute',
      'Снять мут',
      'Разрешить публикации и комментарии',
      LuVolume2,
    ]);
  else if (!user.ban)
    choices.push([
      'mute',
      'Назначить мут',
      'Ограничить публикации и комментарии',
      LuVolumeX,
    ]);
  if (user.ban)
    choices.push([
      'unban',
      'Разблокировать',
      'Снять блокировку досрочно',
      LuShieldCheck,
    ]);
  else choices.push(['ban', 'Заблокировать', 'Временно или бессрочно', LuBan]);
  choices.push([
    'logout',
    'Завершить сеансы',
    'Выйти из аккаунта на всех устройствах',
    LuLogOut,
  ]);
  return (
    <section className={panel} aria-label='Выберите меру'>
      <h2 className='border-b border-[#292d3f] p-5 text-[21px] font-semibold sm:px-7'>
        Выберите меру
      </h2>
      <div className='grid gap-3 p-4 sm:p-7'>
        <ActiveLimits user={user} />
        {choices.map(([action, label, subtitle, Icon]) => (
          <button
            type='button'
            key={action}
            aria-label={label}
            onClick={() => open({ action, account: user })}
            disabled={action === 'logout' && !user.sessionCount}
            className='flex min-h-[82px] items-center gap-4 rounded-xl border border-[#33394e] bg-[#101320] px-4 py-2.5 text-left text-[#b7bbd0] enabled:hover:border-[#8052ca] enabled:hover:bg-[#292143] enabled:hover:text-white disabled:opacity-50'
          >
            <Icon size={20} aria-hidden className='shrink-0 text-[#c1a1ff]' />
            <span className='grid gap-1'>
              <span className='text-[17px] font-semibold'>{label}</span>
              <span className='text-sm text-[#a2a9c0]'>{subtitle}</span>
            </span>
          </button>
        ))}
        <p className='flex gap-2 rounded-xl border border-[#c1a1ff]/20 bg-[#c1a1ff]/5 p-4 text-[15px] text-[#b7bbd0]'>
          <LuInfo size={18} className='mt-0.5 shrink-0' aria-hidden />
          Для каждой меры потребуется указать причину и подтвердить решение.
        </p>
      </div>
    </section>
  );
}

function AccountSummary({ user }: { user: AdminUser }) {
  return (
    <section className={panel} aria-label='Сведения об аккаунте'>
      <h2 className='border-b border-[#292d3f] p-5 text-[21px] font-semibold sm:px-7'>
        Сведения об аккаунте
      </h2>
      <div className='grid min-w-0 gap-5 p-4 sm:p-7'>
        <div className='flex min-w-0 items-center gap-3'>
          <Avatar user={user} />
          <div className='grid min-w-0 gap-1 wrap-anywhere'>
            <strong>{user.displayName || user.username}</strong>
            <span className='text-[#a2a9c0]'>
              @{user.username} · #{user.id}
            </span>
          </div>
        </div>
        <span className='text-[15px] wrap-anywhere text-[#b7bbd0]'>
          {user.email}
        </span>
        <dl className='grid grid-cols-2 gap-3'>
          {(
            [
              ['Посты', user.postCount],
              ['Комментарии', user.commentCount],
              ['Жалобы на автора', user.pendingReports + user.reviewedReports],
              ['Активные сеансы', user.sessionCount],
            ] as const
          ).map(([label, count]) => (
            <div key={label} className='rounded-xl bg-[#121521] p-3'>
              <dt className='text-sm text-[#a2a9c0]'>{label}</dt>
              <dd className='mt-2 text-xl font-semibold'>
                {count}
                {label === 'Жалобы на автора' && user.pendingReports > 0 && (
                  <span className='ml-2 text-sm text-[#f2b769]'>
                    Открыто {user.pendingReports}
                  </span>
                )}
              </dd>
            </div>
          ))}
        </dl>
        <Link
          href={AppRouter.user.getRoute(String(user.id))}
          target='_blank'
          rel='noopener noreferrer'
          className={button}
        >
          Открыть профиль <LuExternalLink size={16} aria-hidden />
          <span className='sr-only'>в новой вкладке</span>
        </Link>
      </div>
    </section>
  );
}

function UserHistory({
  data,
  navigate,
  page,
  pages,
}: Pick<Props, 'data' | 'navigate' | 'page' | 'pages'>) {
  const { history, total } = data;
  return (
    <section
      aria-label='История участника'
      className={cn(panel, 'grid gap-5 p-4 sm:p-7')}
    >
      <h2 className='flex items-center gap-2.5 text-[21px] font-semibold'>
        <LuHistory aria-hidden className='text-[#c1a1ff]' />
        История участника{' '}
        <span className='text-sm text-[#a2a9c0]'>{total}</span>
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
                    <span className='text-xs text-slate-400'>#{event.id}</span>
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
  );
}

export function UserDetails({
  data,
  self,
  open,
  navigate,
  page,
  pages,
  view,
  changeView,
  showList,
}: Props) {
  const user = data.account;
  const protectedAccount = self || user.role === 'superAdmin';
  const limited = user.ban || user.mute;
  const name = user.displayName || user.username;
  const RoleIcon =
    user.role === 'superAdmin' || user.role === 'moderator'
      ? LuShieldCheck
      : LuUserRound;
  const ActionIcon = limited ? LuScale : LuShieldAlert;
  if (view === 'history' || (view === 'measures' && !protectedAccount)) {
    return (
      <>
        <button
          type='button'
          className='mb-4 inline-flex min-h-11 items-center gap-3 text-base font-semibold text-[#c1a1ff] hover:text-white'
          onClick={() => changeView('card')}
        >
          <LuArrowLeft size={18} aria-hidden />К карточке участника
        </button>
        <div className='grid items-start gap-5 @[950px]/users:grid-cols-[minmax(0,699fr)_minmax(0,808fr)]'>
          <AccountSummary user={user} />
          {view === 'history' ? (
            <UserHistory
              data={data}
              navigate={navigate}
              page={page}
              pages={pages}
            />
          ) : (
            <Measures user={user} open={open} />
          )}
        </div>
      </>
    );
  }
  return (
    <section
      aria-label='Карточка пользователя'
      className={cn(
        panel,
        '@container/card flex flex-col @[1080px]/users:min-h-[797px]',
      )}
    >
      <div className='relative h-[124px] shrink-0 bg-[#121521]'>
        <Image
          src={isApiUrl(user.bannerUrl) ? user.bannerUrl : '/profile-baner.jpg'}
          alt=''
          fill
          sizes='(max-width: 760px) 100vw, 643px'
          className='object-cover opacity-[0.92]'
        />
        <div className='absolute inset-0 bg-[#080817]/20' />
        <span className='absolute top-[18px] right-[21px] inline-flex h-[37px] items-center gap-2.5 rounded-[10px] bg-[#0d101d]/90 px-4 text-[15px] font-semibold'>
          <RoleIcon size={18} className={roleColor[user.role]} aria-hidden />
          {roles[user.role]}
        </span>
      </div>
      <div className='px-4 @[500px]/card:px-[27px]'>
        <div className='relative flex min-h-[100px] flex-wrap items-start gap-x-3 gap-y-2 border-b border-[#292d3f] pt-[49px] pb-5 @[500px]/card:flex-nowrap @[500px]/card:pt-[10px] @[500px]/card:pl-[138px]'>
          <span className='absolute top-[-54px] left-[-4px]'>
            <Avatar user={user} large />
          </span>
          <Link
            href={AppRouter.user.getRoute(String(user.id))}
            target='_blank'
            rel='noopener noreferrer'
            title='Открыть профиль в новой вкладке'
            className='grid min-w-0 grow gap-1 hover:text-[#c1a1ff]'
          >
            <h2 className='truncate text-[22px] leading-[34px] font-semibold @[500px]/card:text-[25px]'>
              {name}
            </h2>
            <span className='truncate text-[15px] leading-[23px] font-medium text-[#a2a9c0]'>
              @{user.username}
            </span>
          </Link>
          <span className='shrink-0 @[500px]/card:mt-3.5'>
            <AccountStatus user={user} />
          </span>
        </div>
        <dl className='grid min-h-[101px] grid-cols-2 gap-3 border-b border-[#292d3f] py-5 text-sm font-medium text-[#a2a9c0] @[500px]/card:text-[15px]'>
          <div>
            <dt className='leading-[23px]'>На сайте с</dt>
            <dd className='mt-1.5 text-base leading-[27px] font-semibold text-[#f8f9fe] @[500px]/card:text-[17px]'>
              <time dateTime={user.createdAt}>
                {shortDate
                  .format(new Date(user.createdAt))
                  .replace(/\sг\.$/, '')}
              </time>
            </dd>
          </div>
          <div>
            <dt className='leading-[23px]'>Последняя активность</dt>
            <dd className='mt-1.5 text-base leading-[27px] font-semibold text-[#f8f9fe] @[500px]/card:text-[17px]'>
              <time
                dateTime={user.lastActivity}
                title={accountDate(user.lastActivity)}
                className={cn(user.online && 'text-[#62dbaf]')}
              >
                {user.online ? 'В сети' : accountDate(user.lastActivity)}
              </time>
            </dd>
          </div>
        </dl>
        {protectedAccount ? (
          <div className='pt-[22px] pb-5'>
            <h3 className='text-xl leading-8 font-semibold'>
              Служебный аккаунт
            </h3>
            <div className='mt-7 flex min-h-[115px] items-start gap-3 rounded-xl border border-[#c1a1ff]/20 bg-[#c1a1ff]/[0.07] px-5 py-3.5'>
              <LuShieldCheck
                size={19}
                className='mt-1 shrink-0 text-[#c1a1ff]'
                aria-hidden
              />
              <div className='grid gap-1'>
                <p className='font-semibold text-[#c1a1ff]'>
                  Защита служебной роли
                </p>
                <p className='text-[15px] leading-[22px] text-[#b7bbd0]'>
                  Суперадминов назначают разработчики через базу данных.
                </p>
              </div>
            </div>
            <p className='mt-6 flex items-start gap-3 text-[15px] leading-6 text-[#a2a9c0]'>
              <LuLockKeyhole size={17} className='mt-1 shrink-0' aria-hidden />
              {self
                ? 'Это ваш аккаунт. Действия со своей учётной записью в админке недоступны.'
                : 'Меры для обычных участников здесь недоступны.'}
            </p>
            <button
              type='button'
              onClick={() => changeView('history')}
              className='mt-4 inline-flex min-h-10 items-center gap-2 text-[15px] font-medium text-[#c1a1ff] hover:text-white'
            >
              <LuHistory size={17} aria-hidden />
              История участника
            </button>
          </div>
        ) : (
          <div className='pt-[22px] pb-5'>
            <h3 className='text-xl leading-8 font-semibold'>
              {limited ? 'Действующее ограничение' : 'Права участника'}
            </h3>
            <p className='mt-3 flex items-start gap-3 text-base leading-7 text-[#b7bbd0]'>
              {limited ? (
                <LuClock3
                  className='mt-1 shrink-0 text-[#f2b769]'
                  size={20}
                  aria-hidden
                />
              ) : (
                <LuCircleCheck
                  className='mt-1 shrink-0 text-[#62dbaf]'
                  size={20}
                  aria-hidden
                />
              )}
              {limited
                ? (user.ban ? 'Блокировка ' : 'Мут ') +
                  restrictionTime(limited.expiresAt)
                : 'Участник без ограничений доступа.'}
            </p>
            <button
              type='button'
              onClick={() => changeView('history')}
              className='mt-8 flex min-h-[76px] w-full items-center gap-3 rounded-[11px] border border-[#292d3f] bg-[#121521] px-3.5 py-2 text-left hover:border-[#7651b9]'
            >
              <span className='grid size-[38px] shrink-0 place-items-center rounded-[10px] bg-[#c1a1ff]/10 text-[#c1a1ff]'>
                <LuHistory size={18} aria-hidden />
              </span>
              <span className='grid min-w-0 grow gap-0.5'>
                <span className='font-semibold'>История участника</span>
                <span className='text-sm leading-[23px] text-[#a2a9c0]'>
                  Изменения роли и ограничения доступа
                </span>
              </span>
              <LuChevronRight
                size={17}
                className='shrink-0 text-[#b7bbd0]'
                aria-hidden
              />
            </button>
            <p className='mt-5 flex items-center gap-3 text-[15px] leading-6 text-[#a2a9c0]'>
              <LuInfo size={17} className='shrink-0' aria-hidden />
              Действия с аккаунтом попадут в журнал.
            </p>
          </div>
        )}
      </div>
      <div className='mt-auto flex flex-wrap gap-4 border-t border-[#292d3f] p-4 @[500px]/card:px-[27px] @[500px]/card:py-[26px]'>
        {protectedAccount ? (
          <button
            type='button'
            className={cn(button, 'w-full')}
            onClick={showList}
          >
            <LuUsers size={18} aria-hidden />
            Вернуться к участникам
          </button>
        ) : (
          <>
            <button
              type='button'
              className={cn(
                button,
                'grow @[500px]/card:w-[40%] @[500px]/card:grow-0',
              )}
              onClick={() => open({ account: user, action: 'role' })}
            >
              <LuUserCog size={18} aria-hidden />
              Изменить роль
            </button>
            <button
              type='button'
              className={cn(
                button,
                'grow border-transparent bg-[#8632f4] enabled:hover:bg-[#984eff]',
              )}
              onClick={() => changeView('measures')}
            >
              <ActionIcon size={18} aria-hidden />
              {limited ? 'Проверить меру' : 'Принять меры'}
            </button>
          </>
        )}
      </div>
    </section>
  );
}
