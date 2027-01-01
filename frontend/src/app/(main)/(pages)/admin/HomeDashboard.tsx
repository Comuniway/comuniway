import { type CSSProperties, useState } from 'react';
import { type IconType } from 'react-icons';
import {
  LuCalendarDays,
  LuChevronDown,
  LuFlag,
  LuHeadphones,
  LuHistory,
  LuInbox,
  LuMegaphone,
  LuMessageSquarePlus,
  LuRadar,
  LuScale,
  LuShieldCheck,
  LuUserRoundCog,
  LuUsers,
} from 'react-icons/lu';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';

import { Recent } from './Dashboard';
import { type Tab, useAdminQueries } from './model';

import { useUser } from '@/entities/user';

import {
  adminDashboardGet,
  type AdminDashboardGetData,
  type AdminOverview,
} from '@/shared/api/generated';
import { AppRouter } from '@/shared/config/app-router';
import { cn } from '@/shared/lib/classNames';
import { Bone } from '@/shared/ui';

type Period = AdminDashboardGetData['query']['period'];
type TileData = {
  label: string;
  description?: string;
  count?: number;
  Icon: IconType;
  color: string;
  go?: () => void;
  href?: string;
  accessible?: string;
};
function ActionTile({
  label,
  description,
  count,
  Icon,
  color,
  go,
  href,
  accessible,
}: TileData) {
  const className = cn(
    'flex min-w-0 items-center gap-3 rounded-[10px] border p-2.5 text-left text-[#f8f9fe] transition hover:brightness-125 focus-visible:outline-2 focus-visible:outline-offset-2',
    description ? 'min-h-[148px]' : 'min-h-[113px] min-[108.75rem]:gap-[25px]',
  );
  const style: CSSProperties = {
    borderColor: color + '40',
    background:
      'linear-gradient(110deg,' + color + '25,' + color + '18,' + color + '25)',
  };
  const content = (
    <>
      <span
        style={{ backgroundColor: color + '4d', color }}
        className='grid size-12 shrink-0 place-items-center rounded-full min-[98.75rem]:size-[70px]'
      >
        <Icon aria-hidden className='size-7 min-[98.75rem]:size-10' />
      </span>
      <span className='flex min-w-0 flex-col gap-[5px] wrap-anywhere'>
        {count !== undefined && (
          <span className='text-[30px] leading-[44px] font-bold tabular-nums min-[98.75rem]:text-[36px]'>
            {count.toLocaleString('ru-RU')}
          </span>
        )}
        <span className='text-[16px] leading-[26px] min-[98.75rem]:text-[18px]'>
          {label}
        </span>
        {description && (
          <span className='text-sm leading-5 text-[#b7bbd0]'>
            {description}
          </span>
        )}
      </span>
    </>
  );
  return href ? (
    <Link href={href} className={className} style={style}>
      {content}
    </Link>
  ) : (
    <button
      aria-label={accessible}
      type='button'
      onClick={go}
      className={className}
      style={style}
    >
      {content}
    </button>
  );
}
const date = new Intl.DateTimeFormat('ru-RU', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  timeZone: 'UTC',
});
export default function HomeDashboard({
  navigate,
  overview,
  createAnnouncement,
}: {
  navigate: (tab: Tab) => void;
  overview: AdminOverview;
  createAnnouncement: () => void;
}) {
  const { user } = useUser();
  const [period, setPeriod] = useState<Period>('week');
  const { key, privateQuery } = useAdminQueries();
  const summary = useQuery({
    ...privateQuery,
    queryKey: [...key, 'dashboard', period],
    queryFn: async ({ signal }) =>
      (
        await adminDashboardGet({
          query: { period },
          signal,
          throwOnError: true,
          cache: 'no-store',
        })
      ).data,
  });
  const data = summary.data;
  const attention: TileData[] = [
    {
      label: 'Новые жалобы',
      accessible: 'Открытые жалобы · ' + overview.pending,
      Icon: LuFlag,
      count: overview.pending,
      go: () => navigate('pending'),
      color: '#ff3939',
    },
    {
      label: 'На пересмотре',
      Icon: LuScale,
      count: overview.appealsPending ?? 0,
      go: () => navigate('appeals'),
      color: '#ff9700',
    },
    {
      label: 'Сигналы фильтров',
      Icon: LuRadar,
      count: overview.automodPending ?? 0,
      go: () => navigate('automod'),
      color: '#d59bff',
    },
    {
      label: 'Обращения в поддержку',
      Icon: LuHeadphones,
      count: data?.openTickets,
      go: () => navigate('support'),
      color: '#0097ff',
    },
    {
      label: 'Скрытые материалы',
      Icon: LuInbox,
      count: overview.hidden,
      go: () => navigate('hidden'),
      color: '#ff3939',
    },
  ];
  const actions: TileData[] = [
    {
      label: 'Создать объявление',
      description: 'Опубликовать важное сообщение для пользователей',
      Icon: LuMegaphone,
      go: createAnnouncement,
      color: '#d59bff',
    },
    {
      label: 'Создать пост',
      description: 'Создать новый пост на форуме',
      Icon: LuMessageSquarePlus,
      href: AppRouter.posts.new,
      color: '#0097ff',
    },
    {
      label: 'Найти участника',
      description: 'Проверить профиль и статус аккаунта',
      Icon: LuUsers,
      go: () => navigate('users'),
      color: '#00ff58',
    },
    {
      label: 'Управление ролями',
      description: 'Настроить права доступа и разрешения',
      Icon: LuShieldCheck,
      go: () => navigate('roles'),
      color: '#ff9700',
    },
    {
      label: 'Назначения',
      description: 'Проверить доступ команды к разделам',
      Icon: LuUserRoundCog,
      go: () => navigate('team'),
      color: '#672ae2',
    },
    {
      label: 'Очередь модерации',
      description: 'Перейти к разбору открытых дел',
      Icon: LuHistory,
      go: () => navigate('desk'),
      color: '#2bb699',
    },
  ];
  return (
    <section aria-label='Обзор форума' className='grid min-w-0 gap-[15px]'>
      <div className='flex flex-wrap items-center justify-between gap-3 pl-2.5'>
        <div className='min-w-0'>
          <h1 className='text-xl leading-[30px] font-bold wrap-anywhere sm:text-2xl'>
            Добро пожаловать{user?.user.name ? ', ' + user.user.name : ''} 👋
          </h1>
          <p className='mt-[5px] text-base leading-[26px] text-[#9e9e9e] sm:text-[18px]'>
            Центр управления платформой Comuniway
          </p>
        </div>
        <label className='bg-dark-1b relative flex h-[46px] w-[281px] max-w-full items-center justify-between rounded-[10px] border border-[#9e9e9e]/10 px-3 text-[#b7bbd0]'>
          <LuCalendarDays size={21} aria-hidden />
          <span>
            {data
              ? date.formatRange(Date.parse(data.since), Date.parse(data.until))
              : 'Период обзора'}
          </span>
          <LuChevronDown size={17} aria-hidden />
          <select
            aria-label='Период обзора'
            className='absolute inset-0 w-full cursor-pointer opacity-0'
            value={period}
            onChange={(event) => setPeriod(event.target.value as Period)}
          >
            <option value='today'>Сегодня</option>
            <option value='week'>Последние 7 дней</option>
            <option value='month'>Последние 30 дней</option>
          </select>
        </label>
      </div>
      <section className='bg-dark-1b/50 rounded-[10px] p-2.5'>
        <h2 className='mb-2.5 text-lg leading-[22px] font-bold'>
          Требует внимания
        </h2>
        <div className='grid min-w-0 gap-3 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-5 min-[112.5rem]:gap-5'>
          {attention.map((item) => (
            <ActionTile key={item.label} {...item} />
          ))}
        </div>
      </section>
      <div className='mt-[21px] grid min-w-0 items-start gap-5 min-[98.75rem]:grid-cols-[3fr_2fr]'>
        <section className='bg-dark-1b/50 rounded-[10px] p-2.5'>
          <h2 className='mb-5 text-lg leading-[22px] font-bold'>
            Быстрые действия
          </h2>
          <div className='grid min-w-0 gap-2.5 sm:grid-cols-2 xl:grid-cols-3'>
            {actions.map((item) => (
              <ActionTile key={item.label} {...item} />
            ))}
          </div>
        </section>
        <section className='bg-dark-1b/50 grid gap-4 rounded-[10px] p-5'>
          <h2 className='text-lg font-bold'>Активность форума</h2>
          {summary.isError ? (
            <button type='button' onClick={() => void summary.refetch()}>
              Не удалось загрузить данные. Повторить
            </button>
          ) : data ? (
            <>
              <dl className='divide-y divide-[#292d3f]'>
                {(
                  [
                    ['Активные участники', data.current.active],
                    ['Регистрации', data.current.registrations],
                    ['Публикации', data.current.posts],
                    ['Комментарии', data.current.comments],
                  ] as const
                ).map(([name, value]) => (
                  <div key={name} className='flex justify-between gap-2 py-4'>
                    <dt className='text-[#b7bbd0]'>{name}</dt>
                    <dd className='font-semibold'>
                      {value.toLocaleString('ru-RU')}
                    </dd>
                  </div>
                ))}
              </dl>
              <button
                type='button'
                className='min-h-11 text-left font-semibold text-[#c1a1ff]'
                onClick={() => navigate('statistics')}
              >
                Перейти к статистике →
              </button>
            </>
          ) : (
            <Bone className='h-52 rounded-xl' />
          )}
        </section>
      </div>
      {data && <Recent navigate={navigate} data={data} />}
    </section>
  );
}
