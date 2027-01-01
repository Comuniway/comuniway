import { useState } from 'react';
import { LuArrowUpRight, LuFlag, LuScale } from 'react-icons/lu';
import { useQuery } from '@tanstack/react-query';

import AdminPager from './AdminPager';
import {
  Devices,
  groups,
  type Indicator,
  Kpis,
  panel,
  type Section,
  SectionTable,
  ServiceStatus,
  StatsHeader,
  titleFor,
} from './AdminStatistics';
import {
  type Period,
  type PeriodSelection,
  units,
  useDashboard,
} from './DashboardPeriod';
import { titles } from './Journal';
import { Disk } from './MediaStats';
import { pageSize, useAdminQueries } from './model';
import { card } from './moderationModel';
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
const day = new Intl.DateTimeFormat('ru-RU', {
  timeZone: 'UTC',
  day: '2-digit',
  month: '2-digit',
});
const fullDay = new Intl.DateTimeFormat('ru-RU', {
  timeZone: 'UTC',
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
});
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

function Trend({
  data,
  metric,
  period,
  compare,
}: {
  data: AdminDashboard;
  metric: Indicator;
  period: Period;
  compare: boolean;
}) {
  const [tableOpen, setTableOpen] = useState(false);
  const hourly = period === 'today';
  const annual = period === 'year';
  const step = (hourly ? 1 : 24) * 3600000;
  const stamp = hourly ? clock : annual ? fullDay : day;
  const start = Date.parse(data.since);
  const previous = Date.parse(data.previousSince);
  const rows = data.series.map((point, i) => ({
    value: point[metric] ?? 0,
    prior: data.comparison[i]?.[metric] ?? 0,
    date: stamp.format(start + step * i),
    priorDate: stamp.format(previous + step * i),
  }));
  const ticks = new Set(
    Array.from({ length: 7 }, (_, i) =>
      Math.round(((rows.length - 1) * i) / 6),
    ),
  );
  const max = Math.max(
    1,
    ...rows.map(({ value, prior }) =>
      compare ? Math.max(value, prior) : value,
    ),
  );
  const interval = Math.max(1, Math.ceil(max / 4));
  const x = (i: number) =>
    rows.length === 1 ? 450 : (900 * i) / (rows.length - 1);
  const y = (n: number) => 200 - (200 * n) / (interval * 4);
  const line = (key: 'value' | 'prior') =>
    rows.map((row, i) => x(i) + ',' + y(row[key])).join(' ');
  const label = titleFor(metric);
  return (
    <figure
      aria-label={'Динамика · ' + label}
      className={cn(panel, 'min-h-[349px]')}
    >
      <figcaption className='flex flex-wrap items-center justify-between gap-2'>
        <h3 className='text-lg leading-8 font-semibold xl:text-[21px]'>
          {label} по {hourly ? 'часам' : 'дням'}
        </h3>
        <div className='flex flex-wrap items-center gap-x-4 gap-y-1 text-sm font-medium text-[#b7bbd0]'>
          <span className='flex items-center gap-2'>
            <span className='h-1 w-[22px] rounded bg-[#a26aff]' />
            {units[period]}
          </span>
          {compare && (
            <span className='flex items-center gap-2'>
              <span className='w-[22px] border-t-[3px] border-dashed border-[#828ca8]' />
              {hourly ? 'Вчера' : 'Предыдущие ' + units[period]}
            </span>
          )}
        </div>
      </figcaption>
      <div
        aria-hidden
        className='mt-6 grid h-[227px] grid-cols-[auto_1fr] grid-rows-[1fr_auto] gap-x-3 gap-y-3 pr-4 text-xs text-[#a2a9c0] tabular-nums'
      >
        <div className='-my-2 flex flex-col justify-between text-right'>
          {[4, 3, 2, 1, 0].map((n) => (
            <span key={n}>{count(interval * n)}</span>
          ))}
        </div>
        <div className='relative min-h-0 min-w-0'>
          <svg
            viewBox='0 0 900 200'
            preserveAspectRatio='none'
            style={{
              width: '100%',
              height: '100%',
              position: 'absolute',
              overflow: 'visible',
            }}
          >
            {[0, 50, 100, 150, 200].map((n) => (
              <line
                key={n}
                x1={0}
                x2={900}
                y1={n}
                y2={n}
                stroke='#292d3f'
                vectorEffect='non-scaling-stroke'
              />
            ))}
            {compare && (
              <polyline
                fill='none'
                stroke='#828ca8'
                strokeWidth='2.5'
                strokeDasharray='6 6'
                vectorEffect='non-scaling-stroke'
                points={line('prior')}
              />
            )}
            <polyline
              fill='none'
              stroke='#a26aff'
              strokeWidth='3'
              vectorEffect='non-scaling-stroke'
              strokeLinejoin='round'
              points={line('value')}
            />
          </svg>
          {rows.map(
            (row, i) =>
              (!annual || ticks.has(i)) && (
                <span
                  key={row.date}
                  className='absolute size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-[#151925] bg-[#a26aff]'
                  style={{ left: x(i) / 9 + '%', top: y(row.value) / 2 + '%' }}
                  title={
                    row.date +
                    ' · ' +
                    count(row.value) +
                    (compare
                      ? ' / ' + row.priorDate + ' · ' + count(row.prior)
                      : '')
                  }
                />
              ),
          )}
        </div>
        <div className='relative col-start-2 h-4'>
          {rows.map((row, i) =>
            ticks.has(i) ? (
              <span
                key={row.date}
                className={cn(
                  'absolute -translate-x-1/2',
                  i !== 0 && i !== rows.length - 1 && 'hidden md:inline',
                )}
                style={{ left: x(i) / 9 + '%' }}
              >
                {annual ? day.format(start + step * i) : row.date}
              </span>
            ) : null,
          )}
        </div>
      </div>
      <details
        className='text-sm text-slate-300'
        onToggle={(event) => setTableOpen(event.currentTarget.open)}
      >
        <summary className='cursor-pointer py-2 text-violet-300'>
          Данные графика
        </summary>
        {tableOpen && (
          <div
            className='max-h-80 overflow-y-auto'
            role='region'
            aria-label='Значения графика'
            tabIndex={0}
          >
            <table className='w-full text-left text-xs wrap-anywhere tabular-nums sm:text-sm'>
              <thead className='sticky top-0 bg-[#151925]'>
                <tr>
                  <th className='py-2'>UTC</th>
                  <th>Текущий период</th>
                  {compare && <th>Предыдущий период</th>}
                </tr>
              </thead>
              <tbody className='divide-y divide-white/5'>
                {rows.map(({ value, prior, date, priorDate }) => (
                  <tr key={date}>
                    <th scope='row' className='py-2 pr-2 font-normal'>
                      {date}
                    </th>
                    <td>{count(value)}</td>
                    {compare && (
                      <td>
                        {hourly ? '' : priorDate + ' · '}
                        {count(prior)}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </details>
    </figure>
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
  navigate,
  period,
  setPeriod,
}: Props & PeriodSelection) {
  const [section, setSection] = useState<Section>('Обзор');
  const [metric, setMetric] = useState<Indicator>('active');
  const [compare, setCompare] = useState(true);
  const [expanded, setExpanded] = useState(false);
  const summary = useDashboard(period);
  const data = summary.data;
  const details = (m: Indicator): m is Metric => Object.hasOwn(metrics, m);
  function select(m: Indicator) {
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
      {summary.isError ? (
        <LoadError label='статистику' retry={() => void summary.refetch()} />
      ) : !data ? (
        <Bone className='h-64 rounded-xl' />
      ) : section === 'Сервер' ? (
        <ServiceStatus data={data} />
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
          <div className='grid min-w-0 items-start gap-5 min-[90rem]:grid-cols-[minmax(0,1.9fr)_minmax(350px,1fr)]'>
            <Trend
              data={data}
              metric={metric}
              period={period}
              compare={compare}
            />
            {section === 'Обзор' ? (
              <Devices data={data} />
            ) : (
              <Breakdown section={section} period={period} data={data} />
            )}
          </div>
          <div className='grid min-w-0 gap-5 min-[90rem]:grid-cols-[minmax(0,1.9fr)_minmax(350px,1fr)]'>
            <SectionTable data={data} open={() => navigate('posts')} />
            {section === 'Обзор' ? (
              <section className={panel}>
                <h2 className='text-[21px] leading-8 font-semibold'>
                  Источники переходов
                </h2>
                <p className='mt-5 text-[15px] leading-6 text-[#a2a9c0]'>
                  Форум не собирает данные об источниках переходов.
                </p>
              </section>
            ) : (
              <Devices data={data} />
            )}
          </div>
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
              {compare ? ' в обоих периодах' : ''}. Просмотры и реакции
              учитываются за всё время у публикаций выбранного периода. Включены
              скрытые материалы.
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

function Breakdown({
  section,
  period,
  data,
}: {
  section: Section;
  period: Period;
  data: AdminDashboard;
}) {
  const { key, privateQuery } = useAdminQueries();
  const moderation = section === 'Модерация';
  const summary = useQuery({
    ...privateQuery,
    enabled: moderation,
    queryKey: [...key, 'breakdown', section, period],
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
  const rows = moderation
    ? summary.data
    : section === 'Участники'
      ? (data.topAuthors ?? [])
      : (data.topTags ?? []);
  return (
    <section className={cn(panel, 'min-h-[349px]')}>
      <h2 className='text-xl leading-8 font-semibold'>
        {moderation
          ? 'Решения модераторов'
          : section === 'Участники'
            ? 'Активные авторы'
            : 'Популярные теги'}
      </h2>
      {!moderation && (
        <p className='text-sm text-[#a2a9c0]'>Публикации за выбранный период</p>
      )}
      {moderation && summary.isError ? (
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
              <dt className='truncate text-[#b7bbd0]'>
                {section === 'Контент' && '#'}
                {row.name}
              </dt>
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
