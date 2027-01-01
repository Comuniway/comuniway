import { type IconType } from 'react-icons';
import {
  LuActivity,
  LuArrowLeftRight,
  LuCalendarDays,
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
import { Disk } from './MediaStats';

import { categoryLabel } from '@/entities/category';

import {
  type AdminDashboard,
  type AdminDashboardCounts,
  type AdminDashboardGetData,
} from '@/shared/api/generated';
import { cn } from '@/shared/lib/classNames';

export type Period = AdminDashboardGetData['query']['period'];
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
    'Всего просмотров у публикаций, созданных за период.',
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
    'Текущее число лайков у публикаций, созданных за период.',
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
};
export const titleFor = (m: Indicator) => labels[m][0];
const dateFormat = new Intl.DateTimeFormat('ru-RU', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  timeZone: 'UTC',
});
export const periodText = (d: AdminDashboard, prev = false) =>
  dateFormat
    .formatRange(
      Date.parse(prev ? d.previousSince : d.since),
      Date.parse(prev ? d.previousUntil : d.until),
    )
    .replace(/\sг\./g, '');
const units: Record<Period, string> = {
  today: 'Сегодня',
  week: '7 дней',
  month: '30 дней',
};
const num = (n: number) =>
  n.toLocaleString('ru-RU', { maximumFractionDigits: 1 });
export const panel =
  'min-w-0 rounded-2xl border border-[#292d3f] bg-[#151925] px-4 py-[18px] xl:px-[25px]';
const h = 'text-lg font-semibold leading-8 text-[#f8f9fe] xl:text-[21px]';
export function StatsHeader({
  data,
  section,
  change,
  compare,
  setCompare,
  period,
  setPeriod,
}: {
  data?: AdminDashboard;
  section: Section;
  change: (n: Section) => void;
  compare: boolean;
  setCompare: (c: boolean) => void;
  period: Period;
  setPeriod: (p: Period) => void;
}) {
  return (
    <>
      <div className='flex flex-wrap items-center justify-between gap-3'>
        <div className='flex flex-wrap items-center gap-x-8 gap-y-2'>
          <h1 className='text-[27px] leading-[50px] font-semibold lg:text-[33px]'>
            Статистика
          </h1>
          {section !== 'Сервер' && (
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
          )}
        </div>
        {section !== 'Сервер' && (
          <div className='flex flex-wrap items-center gap-3 xl:gap-6'>
            <label className='relative flex items-center gap-3 text-[#b7bbd0] has-focus-visible:outline lg:text-[17px]'>
              <LuCalendarDays aria-hidden size={19} />
              {data ? periodText(data) : units[period]}
              <select
                className='absolute inset-0 w-full cursor-pointer opacity-0'
                aria-label='Период обзора'
                value={period}
                onChange={(e) => setPeriod(e.target.value as Period)}
              >
                <option value='today'>Сегодня</option>
                <option value='week'>Последние 7 дней</option>
                <option value='month'>Последние 30 дней</option>
              </select>
            </label>
            <div className='flex rounded-[10px] border border-[#292d3f] bg-[#151925] p-[3px]'>
              {(['week', 'month'] as const).map((item) => (
                <button
                  type='button'
                  className={cn(
                    'h-[38px] w-24 rounded-lg font-semibold hover:bg-white/5 xl:w-[126px]',
                    period === item
                      ? 'bg-purple-86 hover:bg-purple-86'
                      : 'text-[#b7bbd0]',
                  )}
                  key={item}
                  aria-pressed={period === item}
                  onClick={() => setPeriod(item)}
                >
                  {units[item]}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
      <AdminTabs
        items={tabs}
        label='Вкладки статистики'
        value={section}
        onChange={change}
      />
    </>
  );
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
        const value = data.current[m] ?? 0,
          previous = data.previous[m] ?? 0;
        const diff = value - previous;
        const good =
          m === 'reports' || m === 'medianSeconds' ? diff <= 0 : diff >= 0;
        const formatted =
          m === 'medianSeconds'
            ? data.current.decisions
              ? num(value) + ' с'
              : '—'
            : num(value);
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
                  {previous
                    ? (diff > 0 ? '+' : '') +
                      num((100 * diff) / previous) +
                      ' %'
                    : '—'}
                  <span className='sr-only'>
                    {(diff > 0 ? '+' : '') + num(diff)} · было {num(previous)}
                  </span>
                </span>
              )}
            </span>
          </button>
        );
      })}
    </div>
  );
}
export function Devices({ data }: { data: AdminDashboard }) {
  const total = data.current.visits ?? 0;
  const mobile = total ? ((data.current.mobileVisits ?? 0) * 100) / total : 0;
  const values = [
    ['Компьютер', total ? 100 - mobile : 0, '#a26aff'],
    ['Мобильные', mobile, '#78aeff'],
  ] as const;
  return (
    <section className={cn(panel, '@container min-h-[349px]')}>
      <h2 className={h}>Устройства</h2>
      <div className='flex min-h-[265px] flex-wrap items-center justify-evenly gap-4 py-4'>
        <div
          style={{
            background: total
              ? 'conic-gradient(#a26aff ' + (100 - mobile) + '%, #78aeff 0)'
              : '#292d3f',
          }}
          className='grid aspect-square w-[min(100%,178px)] shrink-0 place-items-center rounded-full @[458px]:w-[208px]'
        >
          <div className='grid aspect-square w-[76%] place-content-center rounded-full bg-[#151925] text-center'>
            <b className='text-[26px] leading-10 font-semibold'>{num(total)}</b>
            <span className='text-sm text-[#b7bbd0]'>сеансов</span>
          </div>
        </div>
        <div className='grid min-w-0 basis-[195px] gap-5'>
          {values.map(([label, percent, color]) => (
            <div
              key={label}
              className='flex items-center gap-2 text-[15px] text-[#b7bbd0]'
            >
              <span
                style={{ backgroundColor: color }}
                className='size-2.5 rounded-full'
              />
              {label}
              <b className='ml-auto font-semibold text-[#f8f9fe]'>
                {num(percent)} %
              </b>
            </div>
          ))}
        </div>
      </div>
    </section>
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
              {data.sections.map((row) => (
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
          За выбранный период публикаций и комментариев нет.
        </p>
      )}
    </section>
  );
}
export function ServiceStatus({ data }: { data: AdminDashboard }) {
  return (
    <div className='grid min-w-0 gap-5 xl:grid-cols-2'>
      <section className={panel}>
        <h2 className={h}>Ресурсы сервера сейчас</h2>
        <div className='mt-4'>
          <Disk data={data} />
        </div>
      </section>
      <section className={panel}>
        <h2 className={h}>Состояние сервисов сейчас</h2>
        <p className='mt-5 text-[#62dbaf]'>
          API и база данных ответили на запрос статистики
        </p>
        <p className='mt-2 text-sm text-[#b7bbd0]'>
          Проверено {new Date(data.until).toLocaleString('ru-RU')}
        </p>
      </section>
      <section className={cn(panel, 'xl:col-span-2')}>
        <h2 className={h}>Мониторинг сервера</h2>
        <p className='mt-3 text-[#a2a9c0]'>
          Время доступности, нагрузка процессора, задержки и ошибки API пока не
          передаются в админку.
        </p>
      </section>
    </div>
  );
}
