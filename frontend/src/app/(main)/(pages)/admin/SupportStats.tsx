import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';

import { periodLabels } from './DashboardPeriod';
import { useAdminQueries } from './model';
import { card } from './moderationModel';
import { selectStyle, softButton } from './userModel';

import { supportCategories } from '@/entities/support';

import { supportStats, type SupportStatsData } from '@/shared/api/generated';

function duration(minutes: number | null) {
  if (minutes == null) return '—';
  if (minutes < 1) return 'Менее минуты';
  const rounded = Math.round(minutes);
  return rounded < 60
    ? rounded + ' мин'
    : Math.floor(rounded / 60) + ' ч ' + (rounded % 60) + ' мин';
}

function score(average: number | null, total: number) {
  return total && average != null
    ? average.toLocaleString('ru-RU', { maximumFractionDigits: 2 }) +
        ' из 5 (' +
        total +
        ')'
    : 'Нет оценок';
}

export default function SupportStats() {
  const [days, setDays] = useState<SupportStatsData['query']['days']>(30);
  const { key, privateQuery } = useAdminQueries();
  const stats = useQuery({
    ...privateQuery,
    queryKey: [...key, 'support-stats', days],
    queryFn: async ({ signal }) =>
      (
        await supportStats({
          signal,
          throwOnError: true,
          cache: 'no-store',
          query: { days },
        })
      ).data,
  });
  const data = stats.data;
  return (
    <section className='grid min-w-0 gap-5' aria-label='Статистика поддержки'>
      <div className='flex flex-wrap items-center justify-between gap-3'>
        <p className='text-sm text-slate-300'>
          Учитываются обращения, созданные{' '}
          {days === 1 ? 'сегодня' : 'за последние ' + days + ' дней'} по UTC.
        </p>
        <select
          aria-label='Период статистики'
          title='По дате создания обращения'
          className={selectStyle}
          value={days}
          onChange={(event) =>
            setDays(Number(event.target.value) as typeof days)
          }
        >
          <option value={1}>{periodLabels.today}</option>
          <option value={7}>{periodLabels.week}</option>
          <option value={30}>{periodLabels.month}</option>
          <option value={90}>90 дней</option>
          <option value={365}>{periodLabels.year}</option>
        </select>
      </div>
      {stats.error ? (
        <p role='alert'>
          Не удалось загрузить показатели.{' '}
          <button
            className={softButton}
            type='button'
            onClick={() => void stats.refetch()}
          >
            Повторить
          </button>
        </p>
      ) : !data ? (
        <p role='status'>Загрузка статистики…</p>
      ) : (
        <>
          <dl className='grid grid-cols-2 gap-3 lg:grid-cols-5'>
            {[
              ['Всего обращений', data.total],
              ['Первый ответ в среднем', duration(data.averageFirstMinutes)],
              ['Решение в среднем', duration(data.averageResolutionMinutes)],
              ['С нарушением срока', data.overdue],
              ['Средняя оценка', score(data.averageRating, data.ratings)],
            ].map(([label, value]) => (
              <div key={label} className={card + ' content-between'}>
                <dt className='text-sm text-slate-300'>{label}</dt>
                <dd className='text-lg font-semibold sm:text-xl'>{value}</dd>
              </div>
            ))}
          </dl>
          {!data.total ? (
            <p role='status' className={card}>
              За этот период обращений не было.
            </p>
          ) : (
            <div className='grid min-w-0 items-start gap-4 xl:grid-cols-[minmax(0,1.8fr)_minmax(0,1fr)]'>
              <div className={card}>
                <h2 className='text-lg font-semibold'>По сотрудникам</h2>
                {!data.staff.length ? (
                  <p className='text-slate-400'>Нет назначенных обращений.</p>
                ) : (
                  <div className='overflow-x-auto'>
                    <table className='w-full text-right text-sm tabular-nums'>
                      <thead className='text-slate-400'>
                        <tr>
                          {[
                            'Сотрудник',
                            'Назначено',
                            'Решено',
                            'Просрочено',
                            'Оценка',
                          ].map((label) => (
                            <th
                              key={label}
                              scope='col'
                              className='px-3 py-3 font-medium first:pl-0 first:text-left last:pr-0'
                            >
                              {label}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {data.staff.map((person) => (
                          <tr
                            key={person.userId}
                            className='border-t border-white/10'
                          >
                            <th
                              scope='row'
                              className='py-3 pr-3 text-left font-semibold wrap-anywhere'
                            >
                              @{person.name}
                            </th>
                            <td className='p-3'>{person.assigned}</td>
                            <td className='p-3'>{person.resolved}</td>
                            <td className='p-3'>{person.overdue}</td>
                            <td className='py-3 pl-3'>
                              {score(person.averageRating, person.ratings)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
              <div className={card}>
                <h2 className='text-lg font-semibold'>Популярные категории</h2>
                {data.categories
                  .toSorted((a, b) => b.count - a.count)
                  .map((item) => (
                    <div key={item.category} className='grid gap-2 text-sm'>
                      <p className='flex items-baseline justify-between gap-2'>
                        {supportCategories[
                          item.category as keyof typeof supportCategories
                        ] ?? item.category}
                        <span>{item.count}</span>
                      </p>
                      <div className='h-1.5 rounded-full bg-white/10'>
                        <div
                          className='h-full rounded-full bg-violet-400'
                          style={{
                            width: (item.count / data.total) * 100 + '%',
                          }}
                        />
                      </div>
                    </div>
                  ))}
              </div>
            </div>
          )}
        </>
      )}
    </section>
  );
}
