import { type IconType } from 'react-icons';
import {
  LuActivity,
  LuArrowLeftRight,
  LuBookmark,
  LuClock,
  LuEye,
  LuFiles,
  LuFlag,
  LuHeart,
  LuMessageSquareText,
  LuScale,
  LuShieldCheck,
  LuUserPlus,
  LuUsers,
} from 'react-icons/lu';

import { AdminTabs } from './AdminTitle';
import {
  DashboardPeriod,
  type Period,
  type PeriodSelection,
  periodText,
} from './DashboardPeriod';

import { categoryLabel } from '@/entities/category';

import {
  type AdminDashboard,
  type AdminDashboardCounts,
} from '@/shared/api/generated';
import { cn } from '@/shared/lib/classNames';

export const tabs = [
  'Обзор',
  'Участники',
  'Контент',
  'Модерация',
  'Сервер',
] as const;
export type Section = (typeof tabs)[number];
export type Indicator = Exclude<keyof AdminDashboardCounts, 'mobileVisits'>;
export const groups: Record<Section, Indicator[]> = {
  Обзор: ['active', 'posts', 'views', 'reports'],
  Участники: ['registrations', 'active', 'newAuthors', 'returning'],
  Контент: ['posts', 'comments', 'views', 'reactions'],
  Модерация: ['reports', 'decisions', 'appeals', 'medianSeconds'],
  Сервер: [],
};
// The API appends any post leaders missing from the first ten rows.
export const topActivitySections = (data: AdminDashboard) =>
  data.sections?.slice(0, 10) ?? [];
const labels: Record<Indicator, [string, IconType, string?]> = {
  active: [
    'Активные участники',
    LuUsers,
    'Уникальные участники, которые зашли на форум, написали пост или комментарий.',
  ],
  posts: ['Публикации', LuFiles, 'Учитываются и скрытые публикации.'],
  views: [
    'Просмотры',
    LuEye,
    'Просмотры любых публикаций за завершённые минуты периода.',
  ],
  reports: ['Жалобы', LuFlag],
  registrations: ['Регистрации', LuUserPlus],
  newAuthors: ['Новые авторы', LuUsers, 'Опубликовали первый пост за период.'],
  returning: [
    'Вернулись на сайт',
    LuActivity,
    'Активные участники, зарегистрированные до начала периода.',
  ],
  comments: ['Комментарии', LuMessageSquareText],
  reactions: [
    'Реакции',
    LuHeart,
    'Лайки любых публикаций за завершённые минуты периода.',
  ],
  decisions: ['Рассмотрено дел', LuShieldCheck],
  appeals: ['Апелляции', LuScale],
  medianSeconds: [
    'Медиана ответа',
    LuClock,
    'С момента первой жалобы на материал до решения.',
  ],
  signals: ['Сигналы фильтров', LuActivity],
  visits: ['Сеансы', LuActivity],
  favorites: [
    'Добавления в избранное',
    LuBookmark,
    'Добавления за завершённые минуты периода.',
  ],
};
export const titleFor = (m: Indicator) => labels[m][0];
export const num = (n: number) =>
  n.toLocaleString('ru-RU', { maximumFractionDigits: 1 });
export const panel =
  'min-w-0 rounded-2xl border border-[#292d3f] bg-[#151925] px-4 py-[18px] xl:px-[25px]';
export const h =
  'text-lg font-semibold leading-8 text-[#f8f9fe] xl:text-[21px]';
export function StatsHeader({
  data,
  section,
  change,
  compare,
  setCompare,
  period,
  setPeriod,
}: PeriodSelection & {
  data?: AdminDashboard;
  section: Section;
  change: (n: Section) => void;
  compare: boolean;
  setCompare: (c: boolean) => void;
}) {
  return (
    <>
      <div className='flex flex-wrap items-center justify-between gap-3'>
        <div className='flex flex-wrap items-center gap-x-8 gap-y-2'>
          <h1 className='text-[27px] leading-[50px] font-semibold lg:text-[33px]'>
            Статистика
          </h1>

          <label className='flex cursor-pointer items-center gap-2 text-sm text-[#a2a9c0] hover:text-white has-focus-visible:outline xl:text-[15px]'>
            <input
              type='checkbox'
              className='sr-only'
              aria-label='Сравнить периоды'
              checked={compare}
              onChange={(e) => setCompare(e.target.checked)}
            />
            <LuArrowLeftRight aria-hidden size={16} />
            {compare && data
              ? 'Сравнение с ' + periodText(data, true)
              : 'Сравнить периоды'}
          </label>
        </div>

        <DashboardPeriod data={data} period={period} setPeriod={setPeriod} />
      </div>
      <AdminTabs
        compact
        items={tabs}
        label='Вкладки статистики'
        value={section}
        onChange={change}
      />
    </>
  );
}
function trackedFrom(data: AdminDashboard, metric: Indicator) {
  if (metric === 'visits') return data.traffic?.since;
  if (metric === 'views' || metric === 'reactions' || metric === 'favorites')
    return data.audience?.since;
}
function measurement(c: AdminDashboardCounts, metric: Indicator) {
  if (metric === 'returning')
    return c.active && c.returning !== undefined
      ? (c.returning * 100) / c.active
      : undefined;
  if (metric === 'medianSeconds' && !c.decisions) return undefined;
  return c[metric];
}

export function valuesFor(
  data: AdminDashboard,
  metric: Indicator,
  period: Period,
) {
  const step = (period === 'today' ? 1 : 24) * 3600000;
  const since = Date.parse(trackedFrom(data, metric) ?? '');
  function series(rows: AdminDashboardCounts[], start: string) {
    return rows.map((row, i) =>
      Date.parse(start) + step * (i + 1) <= since
        ? undefined
        : measurement(row, metric),
    );
  }
  return {
    values: series(data.series, data.since),
    priorValues: series(data.comparison, data.previousSince),
    unit:
      metric === 'returning' ? ' %' : metric === 'medianSeconds' ? ' с' : '',
  };
}
export function Kpis({
  data,
  section,
  metric,
  compare,
  select,
}: {
  data: AdminDashboard;
  section: Section;
  metric: Indicator;
  compare: boolean;
  select: (m: Indicator) => void;
}) {
  return (
    <div className='grid min-w-0 grid-cols-2 gap-3 min-[82.5rem]:grid-cols-4 min-[98.75rem]:gap-5'>
      {groups[section].map((m) => {
        const [label, Icon, tip] = labels[m];
        const current = measurement(data.current, m);
        const before = measurement(data.previous, m);
        const value = current ?? 0,
          previous = before ?? 0;
        const diff = value - previous;
        const partial =
          Date.parse(trackedFrom(data, m) ?? '') >
          Date.parse(data.previousSince);
        const comparable =
          current !== undefined && before !== undefined && !partial;
        const good =
          m === 'reports' || m === 'medianSeconds' ? diff <= 0 : diff >= 0;
        const formatted =
          current === undefined
            ? '—'
            : m === 'medianSeconds'
              ? current >= 60
                ? num(current / 60) + ' мин'
                : num(current) + ' с'
              : num(current) + (m === 'returning' ? ' %' : '');
        return (
          <button
            key={m}
            type='button'
            title={tip}
            aria-pressed={metric === m}
            onClick={() => select(m)}
            className={cn(
              panel,
              'grid min-h-[133px] content-between gap-2 px-3 text-left hover:border-[#a26aff] xl:px-[21px]',
            )}
          >
            <span className='flex items-center gap-2.5 text-[14px] leading-[22px] font-medium wrap-anywhere text-[#b7bbd0] min-[108.75rem]:text-base'>
              <span className='hidden size-[38px] shrink-0 place-items-center rounded-[11px] bg-[#c1a1ff]/12 text-[#c1a1ff] sm:grid'>
                <Icon size={20} aria-hidden />
              </span>
              {m === 'reports' && section === 'Модерация'
                ? 'Получено жалоб'
                : label}
            </span>
            <span className='flex flex-wrap items-center justify-between gap-1'>
              <span className='text-2xl leading-[40px] font-semibold tabular-nums xl:text-[32px] xl:leading-[48px]'>
                {formatted}
              </span>
              {compare && (
                <span
                  className={cn(
                    'rounded-lg px-2 text-sm leading-7 font-semibold tabular-nums',
                    good
                      ? 'bg-[#62dbaf]/10 text-[#62dbaf]'
                      : 'bg-[#ff778a]/10 text-[#ff8995]',
                  )}
                >
                  {comparable && previous
                    ? (diff > 0 ? '+' : '') +
                      num((100 * diff) / previous) +
                      ' %'
                    : '—'}
                  {comparable && (
                    <span className='sr-only'>
                      {(diff > 0 ? '+' : '') + num(diff)} · было {num(previous)}
                    </span>
                  )}
                </span>
              )}
            </span>
          </button>
        );
      })}
    </div>
  );
}
export function SectionTable({
  data,
  open,
}: {
  data: AdminDashboard;
  open: () => void;
}) {
  return (
    <section className={cn(panel, 'min-h-[279px]')}>
      <div className='mb-2 flex flex-wrap items-center justify-between gap-2'>
        <h2 className={h}>Активность по разделам</h2>
        <button
          type='button'
          className='min-h-9 text-sm font-semibold text-[#c1a1ff]'
          onClick={open}
        >
          К контенту →
        </button>
      </div>
      {data.sections?.length ? (
        <div className='max-h-[204px] overflow-auto'>
          <table className='w-full text-right text-sm tabular-nums'>
            <thead className='sticky top-0 bg-[#151925] text-[#a2a9c0]'>
              <tr>
                {['Раздел', 'Публикации', 'Комментарии', 'Просмотры'].map(
                  (n) => (
                    <th
                      key={n}
                      className='h-9 pl-3 font-medium first:pl-0 first:text-left'
                    >
                      {n}
                    </th>
                  ),
                )}
              </tr>
            </thead>
            <tbody>
              {topActivitySections(data).map((row) => (
                <tr key={row.id} className='h-14 border-t border-[#292d3f]'>
                  <th
                    scope='row'
                    className='text-left font-medium wrap-anywhere'
                  >
                    {categoryLabel(row.name)}
                  </th>
                  <td>{num(row.posts)}</td>
                  <td>{num(row.comments)}</td>
                  <td>{num(row.views)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className='py-9 text-[#a2a9c0]'>
          За выбранный период активности нет.
        </p>
      )}
    </section>
  );
}
