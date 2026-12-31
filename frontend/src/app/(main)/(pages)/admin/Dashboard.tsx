import { useState } from 'react';
import { LuArrowUpRight, LuFlag, LuScale } from 'react-icons/lu';
import { useQuery } from '@tanstack/react-query';

import AdminPager from './AdminPager';
import { titles } from './Journal';
import { Disk } from './MediaStats';
import { pageSize, useAdminQueries } from './model';
import { card } from './moderationModel';
import { accountDate, selectStyle, softButton } from './userModel';

import {
  type AdminDashboard,
  adminDashboardDetails,
  type AdminDashboardDetailsData,
  adminDashboardGet,
} from '@/shared/api/generated';
import { cn } from '@/shared/lib/classNames';
import { Bone } from '@/shared/ui';

type Query = AdminDashboardDetailsData['query'];
type Metric = Query['metric'];
type Period = Query['period'];
type Props = {
  navigate: (
    tab: 'pending' | 'appeals' | 'automod' | 'media' | 'journal',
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
const clock = new Intl.DateTimeFormat('ru-RU', {
  timeZone: 'UTC',
  hour: '2-digit',
  minute: '2-digit',
});
const full = new Intl.DateTimeFormat('ru-RU', {
  timeZone: 'UTC',
  day: '2-digit',
  month: 'short',
  year: 'numeric',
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
  metric: Metric;
  period: Period;
  compare: boolean;
}) {
  const hourly = period === 'today';
  const step = (hourly ? 1 : 24) * 3600000;
  const stamp = hourly ? clock : day;
  const span = (start: string, end: string) =>
    hourly
      ? full.format(Date.parse(start))
      : full.formatRange(Date.parse(start), Date.parse(end));
  const rows = data.series.map((point, i) => ({
    value: point[metric],
    prior: data.comparison[i][metric],
    date: stamp.format(Date.parse(data.since) + step * i),
    priorDate: stamp.format(Date.parse(data.previousSince) + step * i),
  }));
  const high = Math.max(
    0,
    ...rows.map(({ value, prior }) =>
      compare ? Math.max(value, prior) : value,
    ),
  );
  return (
    <figure
      aria-label={'Динамика · ' + metrics[metric]}
      className='grid min-w-0 gap-3'
    >
      <figcaption className='flex flex-wrap items-center justify-between gap-2'>
        <h3 className='font-semibold'>
          {metrics[metric]} по {hourly ? 'часам' : 'дням'}
        </h3>
        <span className='flex flex-wrap items-center gap-4 text-xs text-slate-300'>
          <span className='flex items-center gap-2'>
            <span className='size-2 rounded-full bg-violet-400' />
            {span(data.since, data.until)}
          </span>
          {compare && (
            <span className='flex items-center gap-2'>
              <span className='size-2 rounded-full bg-slate-500' />
              {span(data.previousSince, data.previousUntil)}
            </span>
          )}
        </span>
      </figcaption>
      {high === 0 ? (
        <p className='rounded-xl bg-white/[0.03] p-5 text-sm text-slate-300'>
          За выбранное время записей нет.
        </p>
      ) : (
        <div aria-hidden className='relative grid min-w-0 gap-1'>
          <span className='text-xs text-slate-400'>{count(high)}</span>
          <div className='flex h-36 gap-0.5 border-y border-white/10 bg-white/[0.02] sm:gap-1.5'>
            {rows.map(({ value, prior, date, priorDate }) => (
              <div
                key={date}
                title={
                  date +
                  ' · ' +
                  count(value) +
                  (compare ? ' / ' + priorDate + ' · ' + count(prior) : '')
                }
                className='flex min-w-0 flex-1 items-end justify-center gap-px hover:bg-white/5'
              >
                <div
                  className='max-w-9 flex-1 rounded-t-sm bg-violet-400'
                  style={{
                    height: value ? Math.max(1, (100 * value) / high) + '%' : 0,
                  }}
                />
                {compare && (
                  <div
                    className='max-w-9 flex-1 rounded-t-sm bg-slate-500'
                    style={{
                      height: prior
                        ? Math.max(1, (100 * prior) / high) + '%'
                        : 0,
                    }}
                  />
                )}
              </div>
            ))}
          </div>
          <div className='flex justify-between text-xs text-slate-400'>
            <span>{rows[0].date}</span>
            {rows.length > 2 && (
              <span>{rows[Math.floor(rows.length / 2)].date}</span>
            )}
            {rows.length > 1 && <span>{rows[rows.length - 1].date}</span>}
          </div>
        </div>
      )}
      <details className='text-sm text-slate-300'>
        <summary className='cursor-pointer py-2 text-violet-300'>
          Данные графика
        </summary>
        <table className='w-full text-left text-xs wrap-anywhere tabular-nums sm:text-sm'>
          <thead>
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

export default function Dashboard({ navigate }: Props) {
  const { key, privateQuery } = useAdminQueries();
  const [period, setPeriod] = useState<Period>('week');
  const [metric, setMetric] = useState<Metric>('posts');
  const [compare, setCompare] = useState(true);
  const [expanded, setExpanded] = useState(false);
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
  return (
    <section aria-label='Обзор форума' className='grid min-w-0 gap-5'>
      <section aria-label='Активность форума' className={card}>
        <div className='flex min-w-0 flex-wrap items-center justify-between gap-3'>
          <h2 className='text-xl font-semibold'>Активность форума</h2>
          <div className='flex min-w-0 flex-wrap items-center gap-x-5 gap-y-2'>
            <label className='inline-flex min-h-10 cursor-pointer items-center gap-2 text-sm text-slate-200'>
              <input
                type='checkbox'
                checked={compare}
                onChange={(e) => setCompare(e.target.checked)}
                className='size-4 accent-violet-500'
              />
              Сравнить периоды
            </label>
            <select
              aria-label='Период обзора'
              className={cn(selectStyle, 'max-w-full min-w-0')}
              value={period}
              onChange={(e) => setPeriod(e.target.value as Period)}
            >
              <option value='today'>Сегодня</option>
              <option value='week'>Последние 7 дней</option>
              <option value='month'>Последние 30 дней</option>
            </select>
          </div>
        </div>
        {summary.isError ? (
          <LoadError label='обзор' retry={() => void summary.refetch()} />
        ) : !data ? (
          <Bone className='h-64 rounded-xl' />
        ) : (
          <>
            <div className='grid min-w-0 grid-cols-2 gap-3 lg:grid-cols-5'>
              {(Object.keys(metrics) as Metric[]).map((id) => {
                const selected = metric === id;
                const delta = data.current[id] - data.previous[id];
                return (
                  <button
                    key={id}
                    type='button'
                    aria-pressed={selected}
                    aria-expanded={selected && expanded}
                    onClick={() => {
                      setMetric(id);
                      setExpanded(!selected || !expanded);
                    }}
                    className={cn(
                      'grid min-w-0 content-between gap-2 rounded-xl border p-3 text-left wrap-anywhere transition-colors last:col-span-2 sm:p-4 lg:last:col-span-1',
                      selected
                        ? 'border-violet-400/80 bg-violet-500/10'
                        : 'border-white/10 hover:bg-white/5',
                    )}
                  >
                    <span className='flex items-start justify-between gap-1 text-xs wrap-anywhere text-slate-200 min-[360px]:text-sm'>
                      {metrics[id]}
                    </span>
                    <span className='text-2xl font-semibold tabular-nums'>
                      {count(data.current[id])}
                    </span>
                    {compare && (
                      <span className='text-xs text-slate-300 tabular-nums'>
                        {delta > 0 ? '+' : ''}
                        {count(delta)} · было {count(data.previous[id])}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
            <p className='text-xs leading-5 text-slate-400'>
              Нажмите на показатель, чтобы открыть список.{' '}
              {metric === 'active' &&
                'Участник учитывается один раз, если был активен на сайте после входа, написал пост или комментарий. '}
              {(metric === 'posts' || metric === 'comments') &&
                'В статистику входят скрытые публикации. '}
              {metric === 'signals' &&
                'Сигнал считается один раз, даже если совпало несколько правил. '}
              Данные до {clock.format(Date.parse(data.until))} UTC
              {compare ? ' в обоих периодах' : ''}.
            </p>
            {expanded && (
              <Drilldown
                key={period + metric}
                period={period}
                metric={metric}
                navigate={navigate}
              />
            )}
            <Trend
              data={data}
              metric={metric}
              period={period}
              compare={compare}
            />
            <h3 className='font-semibold'>Сейчас на рассмотрении</h3>
            <div className='grid gap-3 sm:grid-cols-2'>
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
          </>
        )}
      </section>
      {data && !summary.isError && <Recent data={data} navigate={navigate} />}
    </section>
  );
}

function Recent({ navigate, data }: Props & { data: AdminDashboard }) {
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
