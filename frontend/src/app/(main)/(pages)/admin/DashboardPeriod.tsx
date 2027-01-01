import { LuCalendarDays, LuChevronDown } from 'react-icons/lu';
import { useQuery } from '@tanstack/react-query';

import { useAdminQueries } from './model';

import {
  type AdminDashboard,
  adminDashboardGet,
  type AdminDashboardGetData,
} from '@/shared/api/generated';
import { cn } from '@/shared/lib/classNames';

export type Period = AdminDashboardGetData['query']['period'];
export type PeriodSelection = {
  period: Period;
  setPeriod: (period: Period) => void;
};
export const periods = ['today', 'week', 'month', 'year'] as const;
export const periodLabels: Record<Period, string> = {
  today: 'Сегодня',
  week: 'Неделя',
  month: 'Месяц',
  year: 'Год',
};
export const units: Record<Period, string> = {
  today: 'Сегодня',
  week: '7 дней',
  month: '30 дней',
  year: '365 дней',
};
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

export function useDashboard(period: Period) {
  const { key, privateQuery } = useAdminQueries();
  return useQuery({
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
}

export function DashboardPeriod({
  data,
  period,
  setPeriod,
}: PeriodSelection & { data?: AdminDashboard }) {
  return (
    <div className='flex max-w-full min-w-0 flex-wrap items-center gap-x-4 gap-y-2'>
      <label className='relative flex min-h-10 max-w-full items-center gap-2 text-sm text-[#b7bbd0] has-focus-visible:outline sm:text-base'>
        <LuCalendarDays size={19} aria-hidden />
        <span>{data ? periodText(data) : units[period]}</span>
        <LuChevronDown size={16} aria-hidden />
        <select
          aria-label='Период обзора'
          className='absolute inset-0 w-full cursor-pointer opacity-0'
          value={period}
          onChange={(event) => setPeriod(event.target.value as Period)}
        >
          {periods.map((item) => (
            <option key={item} value={item}>
              {item === 'today' ? units[item] : 'Последние ' + units[item]}
            </option>
          ))}
        </select>
      </label>
      <div
        role='group'
        aria-label='Период статистики'
        className='grid w-full grid-cols-[1.2fr_1.1fr_1fr_0.7fr] rounded-[10px] border border-[#292d3f] bg-[#151925] p-[3px] text-xs font-semibold min-[23rem]:text-sm sm:w-[390px] sm:text-base'
      >
        {periods.map((item) => (
          <button
            key={item}
            type='button'
            className={cn(
              'h-[38px] rounded-lg transition-colors',
              period === item
                ? 'bg-purple-86 text-white'
                : 'text-[#b7bbd0] hover:bg-white/5',
            )}
            aria-pressed={period === item}
            onClick={() => setPeriod(item)}
          >
            {periodLabels[item]}
          </button>
        ))}
      </div>
    </div>
  );
}
