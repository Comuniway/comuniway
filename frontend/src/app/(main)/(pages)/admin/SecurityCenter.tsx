'use client';
import { useState } from 'react';
import {
  LuKeyRound,
  LuLogIn,
  LuRefreshCw,
  LuShieldAlert,
  LuShieldCheck,
  LuTimer,
} from 'react-icons/lu';
import { useQuery } from '@tanstack/react-query';

import AdminPager from './AdminPager';
import { panel } from './AdminStatistics';
import { AdminTitle } from './AdminTitle';
import { DashboardPeriod, type PeriodSelection } from './DashboardPeriod';
import { useAdminQueries } from './model';
import TrendChart from './Trend';

import { eventLabel, timeLabel } from '@/features/account-security/model';

import {
  adminSecurityGet,
  type AdminSecurityReport,
  type SecurityEvent,
} from '@/shared/api/generated';
import { cn } from '@/shared/lib/classNames';

const groups = {
  all: 'Все события',
  logins: 'Сеансы',
  factors: 'Защита аккаунта',
  permissions: 'Изменения прав',
  risk: 'Требуют внимания',
};
type Group = keyof typeof groups;
const risks: Record<string, string> = {
  repeated: 'Не менее пяти ошибок подтверждения или входа',
  networks: 'Входы из трёх и более сетей',
  recovery: 'Восстановление или изменение защиты',
  limits: 'Не менее десяти ограниченных запросов',
};
const measures = [
  {
    id: 'success',
    name: 'Успешные входы',
    icon: LuLogIn,
    tone: 'text-emerald-300',
  },
  {
    id: 'failures',
    name: 'Ошибки входа и проверки',
    icon: LuKeyRound,
    tone: 'text-amber-300',
  },
  {
    id: 'limited',
    name: 'Срабатывания лимитов',
    icon: LuTimer,
    tone: 'text-sky-300',
  },
] as const;
const field: Record<string, string> = {
  name: 'Название',
  rank: 'Уровень',
  rights: 'Права',
  role: 'Роль',
  all: 'Все разделы',
  paused: 'Приостановлено',
  until: 'Действует до',
  category: 'Раздел',
  id: 'ID',
};
const permission: Record<string, string> = {
  reports: 'Жалобы',
  hide: 'Скрытие',
  warn: 'Предупреждения',
  mute: 'Мут',
  banTemporary: 'Временная блокировка',
  appeals: 'Апелляции',
  banPermanent: 'Бессрочная блокировка',
  categories: 'Разделы',
  filters: 'Фильтры',
  member: 'Участник',
  moderator: 'Модератор',
  superAdmin: 'Главный администратор',
  rude: 'Ограниченная роль',
};
function description(raw: string) {
  if (!raw) return '—';
  try {
    const obj: Record<string, unknown> = JSON.parse(raw);
    return Object.entries(obj)
      .map(([key, value]) => {
        const display =
          value === null
            ? '—'
            : typeof value === 'boolean'
              ? value
                ? 'да'
                : 'нет'
              : Array.isArray(value)
                ? value.map((x) => permission[x] ?? String(x)).join(', ')
                : key === 'until'
                  ? timeLabel(String(value))
                  : (permission[String(value)] ?? String(value));
        return (field[key] ?? key) + ' — ' + display;
      })
      .join(' · ');
  } catch {
    return 'Данные недоступны';
  }
}

function Row({ item }: { item: SecurityEvent }) {
  const risk = [
    'failed',
    'factor_failed',
    'recovery_failed',
    'new_device',
    'factor_disabled',
    'password_recovered',
    'backup_used',
  ].includes(item.kind);
  return (
    <li className='grid gap-2 py-4 text-sm'>
      <div className='flex flex-wrap items-center justify-between gap-2'>
        <strong
          className={cn('text-base wrap-anywhere', risk && 'text-amber-200')}
        >
          {eventLabel(item.kind)}
          {item.subject ? ' · @' + item.subject : ''}
        </strong>
        <time dateTime={item.at} className='text-slate-400 tabular-nums'>
          {timeLabel(item.at)}
        </time>
      </div>
      {(item.device || item.network) && (
        <p className='text-slate-300'>
          {[item.device, item.network].filter(Boolean).join(' · ')}
        </p>
      )}
      {(item.previous || item.following) && (
        <details>
          <summary className='cursor-pointer text-violet-300'>
            Изменения прав · {item.actor ? '@' + item.actor : 'вне панели'}
          </summary>
          <div className='mt-3 grid gap-2 md:grid-cols-2'>
            {[item.previous, item.following].map((s, i) => (
              <div key={i} className='rounded-xl bg-[#10121e] p-3 break-words'>
                <span className='text-sm text-slate-400'>
                  {i ? 'Стало' : 'Было'}
                </span>
                <p className='mt-1 leading-6'>{description(s)}</p>
              </div>
            ))}
          </div>
        </details>
      )}
    </li>
  );
}

function Summary({
  data,
  period,
}: {
  data: AdminSecurityReport;
  period: PeriodSelection['period'];
}) {
  const [metric, setMetric] =
    useState<(typeof measures)[number]['id']>('success');
  return (
    <>
      <div className='grid min-w-0 gap-3 sm:grid-cols-2 min-[95rem]:grid-cols-4'>
        {measures.map(({ id, name, icon: Icon, tone }) => (
          <button
            key={id}
            type='button'
            aria-pressed={metric === id}
            className={cn(
              panel,
              'min-w-0 text-left hover:border-violet-400',
              metric === id && 'ring-1 ring-violet-400',
            )}
            onClick={() => setMetric(id)}
          >
            <div className='flex items-center justify-between gap-3 text-sm text-slate-300'>
              {name}
              <Icon aria-hidden size={19} className={cn('shrink-0', tone)} />
            </div>
            <div className='mt-3 text-3xl font-semibold tabular-nums'>
              {data.series
                .reduce((a, s) => a + s[id], 0)
                .toLocaleString('ru-RU')}
            </div>
          </button>
        ))}
        <section className={panel}>
          <h3 className='flex items-center justify-between gap-2 text-sm text-slate-300'>
            2FA у главных администраторов
            <LuShieldCheck
              aria-hidden
              className='shrink-0 text-violet-300'
              size={20}
            />
          </h3>
          <div
            className={cn(
              'mt-3 text-3xl font-semibold tabular-nums',
              data.protectedAdmins < data.admins && 'text-amber-200',
            )}
          >
            {data.protectedAdmins} / {data.admins}
          </div>
          <span className='text-xs text-slate-400'>Сейчас</span>
        </section>
      </div>
      <section className={panel} aria-label='Сигналы безопасности'>
        <div className='flex flex-wrap items-center justify-between gap-2'>
          <h2 className='flex items-center gap-2 text-lg font-bold'>
            <LuShieldAlert aria-hidden className='text-violet-300' />
            За последние 15 минут
          </h2>
          <span className='rounded-lg bg-violet-400/10 px-3 py-1 text-sm text-violet-200'>
            Только наблюдение
          </span>
        </div>
        {data.alerts.length ? (
          <ul className='mt-3 divide-y divide-white/10'>
            {data.alerts.map((item) => (
              <li
                key={item.kind + item.subject}
                className='flex flex-wrap justify-between gap-2 py-3 text-sm'
              >
                <span>
                  {risks[item.kind] ?? 'Активность'}
                  {item.subject ? ' · @' + item.subject : ''} · {item.count}
                </span>
                <time dateTime={item.at} className='text-slate-400'>
                  {timeLabel(item.at)}
                </time>
              </li>
            ))}
          </ul>
        ) : (
          <p className='mt-3 text-sm text-slate-300'>Новых сигналов нет.</p>
        )}
        <p className='mt-2 text-sm leading-6 text-slate-400'>
          Сигналы требуют ручной оценки. Совпадения не меняют права участников и
          не назначают наказаний.
        </p>
      </section>
      <div className='grid min-w-0 gap-2'>
        <TrendChart
          data={{ since: data.since, previousSince: data.since }}
          period={period}
          compare={false}
          label={measures.find((m) => m.id === metric)!.name}
          values={data.series.map((v) => v[metric])}
          priorValues={[]}
        />
        <p className='text-sm leading-6 text-slate-400'>
          Первый интервал графика начинается{' '}
          {new Date(data.since).toLocaleString('ru-RU', {
            timeZone: 'UTC',
            dateStyle: 'short',
            timeStyle: 'short',
          })}{' '}
          UTC. До начала сбора данных интервалы не показаны. График включает
          обезличенные ошибки входа и ограничения запросов. История по аккаунтам
          показана ниже.
        </p>
      </div>
    </>
  );
}

export default function SecurityCenter({ period, setPeriod }: PeriodSelection) {
  const { key, privateQuery } = useAdminQueries();
  const [group, setGroup] = useState<Group>('all');
  const [page, setPage] = useState(1);
  const result = useQuery({
    ...privateQuery,
    queryKey: [...key, 'security', period, group, page],
    queryFn: async ({ signal }) =>
      (
        await adminSecurityGet({
          query: { period, page, group },
          signal,
          throwOnError: true,
          cache: 'no-store',
        })
      ).data,
  });
  const data = result.data;
  return (
    <section className='grid min-w-0 gap-5' aria-label='Центр безопасности'>
      <AdminTitle title='Безопасность'>
        <DashboardPeriod
          period={period}
          setPeriod={(value) => {
            setPage(1);
            setPeriod(value);
          }}
        />
      </AdminTitle>
      {result.isError || result.isPaused ? (
        <div className={panel} role='alert'>
          Не удалось загрузить журнал.{' '}
          <button
            className='text-violet-300 underline'
            onClick={() => result.refetch()}
          >
            Повторить
          </button>
        </div>
      ) : data ? (
        <>
          <Summary data={data} period={period} />
          <section className={panel}>
            <div className='flex flex-wrap items-center justify-between gap-3'>
              <h2 className='text-lg font-bold'>
                Журнал безопасности · {data.total}
              </h2>
              <div className='flex max-w-full min-w-0 items-center gap-2'>
                <select
                  aria-label='Фильтр событий'
                  value={group}
                  onChange={(event) => {
                    setGroup(event.target.value as Group);
                    setPage(1);
                  }}
                  className='min-h-11 min-w-0 rounded-xl border border-white/10 bg-[#151925] px-3 text-sm text-white'
                >
                  {Object.entries(groups).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </select>
                <button
                  className='grid size-11 shrink-0 place-items-center rounded-xl bg-white/5 text-violet-200'
                  aria-label='Обновить журнал'
                  disabled={result.isFetching}
                  onClick={() => result.refetch()}
                >
                  <LuRefreshCw aria-hidden />
                </button>
              </div>
            </div>
            <p className='mt-3 text-sm text-slate-400'>
              Только чтение. Время событий указано по вашему часовому поясу.
            </p>
            <ul className='mt-3 divide-y divide-white/10'>
              {data.events.map((item) => (
                <Row key={item.id} item={item} />
              ))}
              {data.events.length === 0 && (
                <li className='py-5 text-slate-300'>
                  Событий с такими условиями нет.
                </li>
              )}
            </ul>
            <AdminPager
              page={page}
              pages={Math.max(1, Math.ceil(data.total / 25))}
              navigate={setPage}
            />
          </section>
        </>
      ) : (
        <p className={panel} role='status'>
          Загружаем журнал безопасности…
        </p>
      )}
    </section>
  );
}
