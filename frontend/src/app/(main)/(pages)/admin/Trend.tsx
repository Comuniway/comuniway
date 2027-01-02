import { useState } from 'react';

import { panel } from './AdminStatistics';
import { type Period, units } from './DashboardPeriod';

import type { AdminDashboard } from '@/shared/api/generated';
import { cn } from '@/shared/lib/classNames';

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
export default function TrendChart({
  data,
  period,
  compare,
  label,
  values,
  priorValues,
  unit = '',
}: {
  data: Pick<AdminDashboard, 'since' | 'previousSince'>;
  period: Period;
  compare: boolean;
  label: string;
  values: (number | undefined)[];
  priorValues: (number | undefined)[];
  unit?: string;
}) {
  const count = (n: number | undefined) =>
    n === undefined
      ? '—'
      : n.toLocaleString('ru-RU', { maximumFractionDigits: 2 }) + unit;
  const [tableOpen, setTableOpen] = useState(false);
  const hourly = period === 'today';
  const annual = period === 'year';
  const step = (hourly ? 1 : 24) * 3600000;
  const stamp = hourly ? clock : annual ? fullDay : day;
  const start = Date.parse(data.since);
  const previous = Date.parse(data.previousSince);
  const rows = values.map((value, i) => ({
    value,
    prior: priorValues[i],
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
      compare ? Math.max(value ?? 0, prior ?? 0) : (value ?? 0),
    ),
  );
  const interval = Math.max(1, Math.ceil(max / 4));
  const x = (i: number) =>
    rows.length === 1 ? 450 : (900 * i) / (rows.length - 1);
  const y = (n: number) => 200 - (200 * n) / (interval * 4);
  const line = (key: 'value' | 'prior') =>
    rows
      .map((row, i) => {
        const n = row[key];
        if (n === undefined) return '';
        const start = rows[i - 1]?.[key] === undefined;
        const single = start && rows[i + 1]?.[key] === undefined;
        return (start ? 'M' : 'L') + x(i) + ',' + y(n) + (single ? 'h0.1' : '');
      })
      .join(' ');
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
        className='mt-4 grid h-[227px] grid-cols-[auto_1fr] grid-rows-[1fr_auto] gap-x-3 gap-y-3 pr-4 text-xs text-[#a2a9c0] tabular-nums'
      >
        <div className='-my-2 flex flex-col justify-between text-right'>
          {[4, 3, 2, 1, 0].map((n) => (
            <span key={n}>{count(interval * n)}</span>
          ))}
        </div>
        <div className='relative min-h-0 min-w-0'>
          {values.every((n) => n === undefined) && (
            <span className='absolute inset-0 grid place-items-center text-center'>
              За этот период данных пока нет
            </span>
          )}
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
              <path
                strokeLinecap='round'
                fill='none'
                stroke='#828ca8'
                strokeWidth='2.5'
                strokeDasharray='6 6'
                vectorEffect='non-scaling-stroke'
                d={line('prior')}
              />
            )}
            <path
              strokeLinecap='round'
              fill='none'
              stroke='#a26aff'
              strokeWidth='3'
              vectorEffect='non-scaling-stroke'
              strokeLinejoin='round'
              d={line('value')}
            />
          </svg>
          {rows.map(
            (row, i) =>
              row.value !== undefined &&
              (!annual ||
                ticks.has(i) ||
                rows[i - 1]?.value === undefined ||
                rows[i + 1]?.value === undefined) && (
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
