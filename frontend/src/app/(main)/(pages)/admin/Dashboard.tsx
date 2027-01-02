import { useRef, useState } from 'react';
import { LuArrowUpRight, LuFlag, LuScale } from 'react-icons/lu';
import { useQuery } from '@tanstack/react-query';

import AdminPager from './AdminPager';
import {
  groups,
  type Indicator,
  Kpis,
  panel,
  type Section,
  SectionTable,
  StatsHeader,
  titleFor,
  valuesFor,
} from './AdminStatistics';
import { Activity, Details, Distribution, Highlights } from './AudienceMetrics';
import {
  type Period,
  type PeriodSelection,
  useDashboard,
} from './DashboardPeriod';
import { titles } from './Journal';
import { Disk } from './MediaStats';
import { pageSize, useAdminQueries } from './model';
import { card } from './moderationModel';
import { Operations } from './Operations';
import { ServerMetrics } from './ServerMetrics';
import TrendChart from './Trend';
import { accountDate, softButton } from './userModel';

import {
  type AdminDashboard,
  adminDashboardDetails,
  type AdminDashboardDetailsData,
  adminStatsGet,
} from '@/shared/api/generated';
import { cn } from '@/shared/lib/classNames';
import { Bone } from '@/shared/ui';

type Query = AdminDashboardDetailsData['query'];
type Metric = Query['metric'];
type Props = {
  navigate: (
    tab: 'pending' | 'appeals' | 'automod' | 'media' | 'journal' | 'posts',
  ) => void;
};

const metrics: Record<Metric, string> = {
  registrations: 'Регистрации',
  active: 'Активные участники',
  posts: 'Новые посты',
  comments: 'Комментарии',
  signals: 'Сигналы фильтров',
};
const clock = new Intl.DateTimeFormat('ru-RU', {
  timeZone: 'UTC',
  hour: '2-digit',
  minute: '2-digit',
});
const count = (n: number) => n.toLocaleString('ru-RU');
const link =
  'inline-flex min-h-10 items-center gap-1 text-sm font-medium text-violet-300 hover:text-white';
const arrow = <LuArrowUpRight size={17} aria-hidden />;

function LoadError({ label, retry }: { label: string; retry: () => void }) {
  return (
    <div
      role='alert'
      className='flex flex-wrap items-center justify-between gap-2 text-sm text-rose-200'
    >
      Не удалось загрузить {label}.
      <button className={softButton} type='button' onClick={retry}>
        Повторить
      </button>
    </div>
  );
}

function Drilldown({
  metric,
  period,
  navigate,
}: Props & { metric: Metric; period: Period }) {
  const [page, setPage] = useState(1);
  const { key, privateQuery } = useAdminQueries();
  const query = { metric, period, page, limit: pageSize };
  const list = useQuery({
    ...privateQuery,
    queryKey: [...key, 'dashboard-details', query],
    queryFn: async ({ signal }) =>
      (
        await adminDashboardDetails({
          query,
          signal,
          cache: 'no-store',
          throwOnError: true,
        })
      ).data,
  });
  const result = list.data;
  if (list.isError)
    return <LoadError label='список' retry={() => void list.refetch()} />;
  if (!result) return <Bone className='h-24 rounded-xl' />;
  return (
    <section
      aria-label={'Подробно · ' + metrics[metric]}
      className='grid min-w-0 gap-2 border-t border-white/10 pt-4'
    >
      <div className='flex flex-wrap items-center justify-between gap-2'>
        <h3 className='font-semibold'>
          {metrics[metric]} · {count(result.total)}
        </h3>
        {metric === 'signals' && (
          <button
            className={link}
            type='button'
            onClick={() => navigate('automod')}
          >
            Перейти к сигналам {arrow}
          </button>
        )}
      </div>
      {metric === 'active' && (
        <p className='text-sm text-slate-400'>
          Для каждого участника показано время последней активности за период.
        </p>
      )}
      {result.items.length === 0 ? (
        <p className='text-sm text-slate-400'>Записей на этой странице нет.</p>
      ) : (
        <ul className='min-w-0 divide-y divide-white/5'>
          {result.items.map((item) => (
            <li
              key={item.id}
              className='flex min-w-0 flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-3 text-sm'
            >
              <span className='min-w-0 grow basis-96 wrap-anywhere'>
                <span className='text-violet-200'>@{item.author}</span>{' '}
                <span className='text-slate-400'>№{item.id}</span> ·{' '}
                {item.label}
              </span>
              <time className='text-xs text-slate-400' dateTime={item.at}>
                {accountDate(item.at)}
              </time>
            </li>
          ))}
        </ul>
      )}
      <AdminPager
        page={page}
        pages={Math.max(1, Math.ceil(result.total / pageSize))}
        navigate={setPage}
      />
      {page > 1 && result.items.length === 0 && (
        <button type='button' className={softButton} onClick={() => setPage(1)}>
          В начало списка
        </button>
      )}
    </section>
  );
}

export default function Dashboard({
  initialServer = false,
  navigate,
  period,
  setPeriod,
}: Props & PeriodSelection & { initialServer?: boolean }) {
  const [section, setSection] = useState<Section>(
    initialServer ? 'Сервер' : 'Обзор',
  );
  const chart = useRef<HTMLDivElement>(null);
  const [metric, setMetric] = useState<Indicator>('active');
  const [compare, setCompare] = useState(true);
  const [expanded, setExpanded] = useState(false);
  const summary = useDashboard(period);
  const data = summary.data;
  const details = (m: Indicator): m is Metric => Object.hasOwn(metrics, m);
  function select(m: Indicator) {
    if (m === 'visits' || m === 'favorites')
      chart.current?.scrollIntoView?.({ block: 'center' });
    setMetric(m);
    setExpanded(details(m) && (metric !== m || !expanded));
  }
  return (
    <section aria-label='Статистика форума' className='min-w-0'>
      <StatsHeader
        data={data}
        section={section}
        change={(s) => {
          setSection(s);
          setMetric(groups[s][0] ?? 'active');
          setExpanded(false);
        }}
        compare={compare}
        setCompare={setCompare}
        period={period}
        setPeriod={setPeriod}
      />
      {section === 'Сервер' && <Operations />}
      {summary.isError ? (
        <LoadError label='статистику' retry={() => void summary.refetch()} />
      ) : !data ? (
        <Bone className='h-64 rounded-xl' />
      ) : section === 'Сервер' ? (
        <div className='grid min-w-0 gap-5'>
          <ServerMetrics data={data} period={period} compare={compare} />
        </div>
      ) : (
        <div className='grid min-w-0 gap-5'>
          <Kpis
            data={data}
            section={section}
            metric={metric}
            compare={compare}
            select={select}
          />
          {expanded && details(metric) && (
            <div className={panel}>
              <Drilldown
                key={period + metric}
                period={period}
                metric={metric}
                navigate={navigate}
              />
            </div>
          )}
          <div
            ref={chart}
            className='grid min-w-0 items-start gap-5 min-[90rem]:grid-cols-[minmax(0,1.9fr)_minmax(350px,1fr)]'
          >
            <TrendChart
              data={data}
              period={period}
              compare={compare}
              label={titleFor(metric)}
              {...valuesFor(data, metric, period)}
            />
            <Distribution section={section} data={data} />
          </div>
          <div className='grid min-w-0 gap-5 min-[90rem]:grid-cols-[minmax(0,1.9fr)_minmax(350px,1fr)]'>
            {section !== 'Обзор' ? (
              <Highlights section={section} data={data} />
            ) : (
              <SectionTable data={data} open={() => navigate('posts')} />
            )}
            <Activity section={section} data={data} />
          </div>
          {section === 'Модерация' && <Breakdown period={period} />}
          <Details
            section={section}
            data={data}
            metric={metric}
            select={select}
          />
          <section className={panel} aria-label='Подробности'>
            <h2 className='text-lg font-semibold'>Подробности</h2>
            <div className='my-4 flex flex-wrap gap-2'>
              {(Object.keys(metrics) as Metric[]).map((m) => (
                <button
                  key={m}
                  type='button'
                  className={cn(softButton, metric === m && 'text-[#c1a1ff]')}
                  aria-pressed={metric === m}
                  aria-expanded={metric === m && expanded}
                  onClick={() => select(m)}
                >
                  {metrics[m]} · {count(data.current[m])}
                </button>
              ))}
            </div>
            <p className='text-sm leading-6 text-[#a2a9c0]'>
              Данные до {clock.format(Date.parse(data.until))} UTC
              {compare ? ' в обоих периодах' : ''}. Включены скрытые материалы.{' '}
              {data.audience && (
                <>
                  Просмотры, лайки и добавления в избранное учитываются только
                  за завершённые минуты обоих периодов. Начало сбора{' '}
                  {new Date(data.audience.since).toLocaleString('ru-RU', {
                    timeZone: 'UTC',
                  })}{' '}
                  UTC. Более ранние данные отсутствуют.
                </>
              )}
            </p>
            <div className='mt-4 flex flex-wrap gap-3'>
              <button
                type='button'
                className={softButton}
                onClick={() => navigate('pending')}
              >
                <LuFlag aria-hidden />
                Открытые жалобы · {count(data.pendingReports)} {arrow}
              </button>
              <button
                type='button'
                className={softButton}
                onClick={() => navigate('appeals')}
              >
                <LuScale aria-hidden />
                Открытые апелляции · {count(data.pendingAppeals)} {arrow}
              </button>
            </div>
          </section>
          <Recent data={data} navigate={navigate} />
        </div>
      )}
    </section>
  );
}

function Breakdown({ period }: { period: Period }) {
  const { key, privateQuery } = useAdminQueries();
  const summary = useQuery({
    ...privateQuery,

    queryKey: [...key, 'breakdown', 'Модерация', period],
    queryFn: async ({ signal }) => {
      const { data: stats } = await adminStatsGet({
        query: { period },
        signal,
        cache: 'no-store',
        throwOnError: true,
      });
      return [
        { name: 'Предупреждения', count: stats.warnings },
        { name: 'Блокировки', count: stats.bans },
        { name: 'Ограничения общения', count: stats.mutes },
        { name: 'Скрыто', count: stats.hidden },
        { name: 'Восстановлено', count: stats.restored },
      ];
    },
  });
  const rows = summary.data;
  return (
    <section className={cn(panel, 'min-h-[349px]')}>
      <h2 className='text-xl leading-8 font-semibold'>Решения модераторов</h2>
      {summary.isError ? (
        <LoadError label='показатели' retry={() => void summary.refetch()} />
      ) : !rows ? (
        <Bone className='mt-5 h-40 rounded-xl' />
      ) : rows.length ? (
        <dl className='mt-4 divide-y divide-[#292d3f]'>
          {rows.map((row) => (
            <div
              key={row.name}
              className='flex items-center justify-between gap-3 py-3'
            >
              <dt className='truncate text-[#b7bbd0]'>{row.name}</dt>
              <dd className='font-semibold'>{count(row.count)}</dd>
            </div>
          ))}
        </dl>
      ) : (
        <p className='my-6 text-[#b7bbd0]'>Пока нет данных</p>
      )}
    </section>
  );
}
export function Recent({ navigate, data }: Props & { data: AdminDashboard }) {
  return (
    <div className='grid min-w-0 items-start gap-5 lg:grid-cols-[3fr_2fr]'>
      <section aria-label='Последние действия' className={card}>
        <div className='flex flex-wrap items-center justify-between gap-2'>
          <h2 className='text-lg font-semibold'>Последние действия</h2>
          <button
            type='button'
            className={link}
            onClick={() => navigate('journal')}
          >
            Весь журнал {arrow}
          </button>
        </div>
        {!data.latest?.length ? (
          <p className='text-sm text-slate-400'>В журнале пока нет записей.</p>
        ) : (
          <ul className='min-w-0 divide-y divide-white/10'>
            {data.latest.map((entry) => (
              <li
                key={entry.id}
                className='grid min-w-0 gap-1 py-3 text-sm wrap-anywhere'
              >
                <span>
                  {Object.hasOwn(titles, entry.action)
                    ? titles[entry.action as keyof typeof titles]
                    : 'Действие администратора'}{' '}
                  · <span className='text-violet-200'>{entry.label}</span>
                </span>
                <span className='text-xs text-slate-400'>
                  @{entry.actor} ·{' '}
                  <time dateTime={entry.at}>{accountDate(entry.at)}</time>
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
      <section aria-label='Хранилище' className={card}>
        <div className='flex flex-wrap items-center justify-between gap-2'>
          <h2 className='text-lg font-semibold'>Хранилище</h2>
          <button
            type='button'
            className={link}
            onClick={() => navigate('media')}
          >
            Открыть медиатеку {arrow}
          </button>
        </div>
        <Disk data={data} />
      </section>
    </div>
  );
}
