import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';

import { periodLabels, periods } from './DashboardPeriod';
import { useAdminQueries } from './model';
import { card, ruleNames } from './moderationModel';
import { selectStyle, softButton } from './userModel';

import {
  adminStatsGet,
  type AdminStatsGetData,
  type AppealStats,
} from '@/shared/api/generated';
import { Bone } from '@/shared/ui';

const metrics = {
  reports: 'Жалобы',
  bans: 'Блокировки',
  mutes: 'Муты',
  warnings: 'Предупреждения',
  hidden: 'Скрыто',
  restored: 'Восстановлено',
  signals: 'Сигналы',
  matches: 'Совпадения правил',
  pending: 'Ожидают проверки',
  confirmed: 'Подтверждено',
  falsePositives: 'Ложные срабатывания',
} as const;

function reviewTime(seconds: number) {
  if (seconds < 60) return seconds ? seconds + ' сек.' : 'Менее секунды';
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return minutes + ' мин.';
  if (minutes < 1440)
    return Math.floor(minutes / 60) + ' ч ' + (minutes % 60) + ' мин.';
  return (
    Math.floor(minutes / 1440) +
    ' дн. ' +
    Math.floor((minutes % 1440) / 60) +
    ' ч'
  );
}

function AppealMetrics({ data }: { data: AppealStats }) {
  const ratio = data.reviewedSanctions
    ? Math.round((data.reversedSanctions / data.reviewedSanctions) * 100) + '%'
    : '—';
  const tiles = [
    ['Поступило апелляций', data.submitted],
    ['Рассмотрено апелляций', data.reviewed],
    ['Одобрено апелляций', data.approved],
    [
      'Среднее время рассмотрения',
      data.reviewed ? reviewTime(data.averageSeconds) : '—',
    ],
    ['Доля отменённых наказаний', ratio],
    ['Повторные нарушения', data.repeatViolations],
  ] as const;
  return (
    <section className='grid min-w-0 gap-4' aria-label='Статистика апелляций'>
      <h3 className='text-lg font-semibold'>Апелляции и повторные нарушения</h3>
      <dl className='grid min-w-0 grid-cols-2 gap-3 md:grid-cols-3'>
        {tiles.map(([name, value]) => (
          <div key={name} className={card + ' grid-rows-[1fr_auto]'}>
            <dt className='text-sm wrap-anywhere text-slate-400'>{name}</dt>
            <dd className='text-xl font-semibold text-violet-200 tabular-nums sm:text-2xl'>
              {value}
            </dd>
          </div>
        ))}
      </dl>
      <p className='text-xs leading-5 text-slate-400'>
        Отменено {data.reversedSanctions} из {data.reviewedSanctions} наказаний,
        пересмотренных за период. Сокращение срока учитывается как одобрение
        апелляции. Повторным считается каждое следующее наказание участника,
        исключая отменённые по апелляции.
      </p>
    </section>
  );
}

export default function ModerationStats() {
  const { key, privateQuery } = useAdminQueries();
  const [period, setPeriod] =
    useState<AdminStatsGetData['query']['period']>('today');
  const stats = useQuery({
    ...privateQuery,
    queryKey: [...key, 'moderation-stats', period],
    queryFn: async ({ signal }) =>
      (
        await adminStatsGet({
          query: { period },
          throwOnError: true,
          signal,
          cache: 'no-store',
        })
      ).data,
  });
  const data = stats.data;
  const reviewed = data ? data.falsePositives + data.confirmed : 0;
  return (
    <section aria-label='Статистика модерации' className='grid min-w-0 gap-5'>
      <div className='flex flex-wrap items-center justify-between gap-3'>
        <h3 className='text-xl font-semibold'>Статистика модерации</h3>
        <select
          aria-label='Период статистики'
          className={selectStyle}
          value={period}
          onChange={(e) => setPeriod(e.target.value as typeof period)}
        >
          {periods.map((item) => (
            <option key={item} value={item}>
              {periodLabels[item]}
            </option>
          ))}
        </select>
      </div>
      {stats.isError ? (
        <div role='alert' className={card}>
          Не удалось загрузить статистику.
          <button
            type='button'
            className={softButton}
            onClick={() => void stats.refetch()}
          >
            Повторить
          </button>
        </div>
      ) : !data ? (
        <Bone className='h-52 rounded-2xl' />
      ) : (
        <>
          <p className='text-sm leading-6 text-slate-400'>
            С{' '}
            {new Date(data.since).toLocaleDateString('ru-RU', {
              timeZone: 'UTC',
            })}{' '}
            по текущий момент, UTC. Решения по сигналам учитываются по дате
            поступления сигнала. В одной записи могут совпасть несколько правил.
          </p>
          {data.appeals && <AppealMetrics data={data.appeals} />}
          <dl className='grid min-w-0 grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4'>
            {(Object.keys(metrics) as (keyof typeof metrics)[]).map((k) => (
              <div key={k} className={card + ' grid-rows-[1fr_auto]'}>
                <dt className='text-sm wrap-anywhere text-slate-400'>
                  {metrics[k]}
                </dt>
                <dd className='text-2xl font-semibold tabular-nums'>
                  {data[k].toLocaleString('ru-RU')}
                </dd>
              </div>
            ))}
            <div
              className={card + ' grid-rows-[1fr_auto] border-violet-400/25'}
            >
              <dt className='text-sm text-slate-400'>
                Доля ложных среди проверенных
              </dt>
              <dd className='text-2xl font-semibold text-violet-200'>
                {reviewed
                  ? Math.round((data.falsePositives / reviewed) * 100) + '%'
                  : '—'}
              </dd>
            </div>
          </dl>
          <div className={card}>
            <h3 className='text-lg font-semibold'>Срабатывания по правилам</h3>
            {!data.rules.length ? (
              <p className='text-sm text-slate-400'>
                За выбранный период совпадений нет.
              </p>
            ) : (
              <ul className='grid gap-4'>
                {data.rules.map((rule) => (
                  <li key={rule.code} className='grid gap-2 text-sm'>
                    <div className='flex flex-wrap justify-between gap-2'>
                      <span>{ruleNames[rule.code]}</span>
                      <span className='text-slate-400'>
                        Всего {rule.matches} · В ложных сигналах{' '}
                        {rule.falsePositives}
                      </span>
                    </div>
                    <div
                      className='h-1.5 overflow-hidden rounded-full bg-white/10'
                      aria-hidden
                    >
                      <div
                        className='h-full rounded-full bg-violet-400'
                        style={{
                          width:
                            (100 * rule.matches) / Math.max(1, data.signals) +
                            '%',
                        }}
                      />
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </>
      )}
    </section>
  );
}
