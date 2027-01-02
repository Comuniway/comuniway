import { useState } from 'react';
import {
  LuActivity,
  LuDatabase,
  LuDatabaseBackup,
  LuGitBranch,
  LuRefreshCw,
} from 'react-icons/lu';
import { useQuery } from '@tanstack/react-query';

import { panel } from './AdminStatistics';
import { AdminTabs } from './AdminTitle';
import { useAdminQueries } from './model';
import {
  type CheckPair,
  type Probe,
  publicChecks,
  releaseWarnings,
} from './operationChecks';
import {
  Backups,
  History,
  note,
  Releases,
  Storage,
  utc,
} from './OperationsHistory';

import {
  type AdminMonitorIncident,
  type AdminOperations,
  adminOperationsGet,
} from '@/shared/api/generated';
import { cn } from '@/shared/lib/classNames';

const tabs = [
  'Доступность',
  'Версии и откат',
  'Резервные копии',
  'Рост таблиц',
] as const;
const icons = {
  Доступность: LuActivity,
  'Версии и откат': LuGitBranch,
  'Резервные копии': LuDatabaseBackup,
  'Рост таблиц': LuDatabase,
};
const reasons: Record<AdminMonitorIncident['kind'], string> = {
  errors: 'Ошибки API 5xx',
  cpu: 'Высокая нагрузка на процессор',
  ram: 'Заканчивается память',
  db: 'Мало свободных подключений к БД',
  slow: 'Медленный ответ PostgreSQL',
  heartbeat: 'Перерыв в замерах API → БД',
};

function readings(probe?: Probe) {
  if (!probe)
    return { label: 'Ожидаем проверку', ms: undefined, ok: undefined };
  const label = probe.ok
    ? 'Доступен'
    : !probe.status
      ? 'Нет ответа'
      : probe.status === 200
        ? 'Неожиданный ответ'
        : 'HTTP ' + probe.status;
  return { label, ms: probe.ms, ok: probe.ok };
}

export function Services({
  data,
  checks,
}: {
  data?: AdminOperations;
  checks: CheckPair[];
}) {
  const last = checks.at(-1);
  const failures = checks.filter((c) => !c.site.ok || !c.api.ok);
  const incidents = data?.incidents ?? [];
  const services = [
    { name: 'Сайт · Next.js', ...readings(last?.site) },
    { name: 'API · Go', ...readings(last?.api) },
    {
      name: 'База данных · PostgreSQL',
      ok: data ? true : undefined,
      label: data ? 'Ответила' : 'Нет проверки',
      ms: data?.dbLatencyMs,
    },
  ];
  return (
    <>
      <div className='grid gap-3 md:grid-cols-3'>
        {services.map((v) => (
          <div key={v.name} className='rounded-xl bg-[#10121e] p-4'>
            <h3 className='text-sm font-medium text-[#c6cae1]'>{v.name}</h3>
            <div className='mt-2 flex flex-wrap items-center justify-between gap-2'>
              <span
                className={cn(
                  'inline-flex items-center gap-2 text-sm font-medium',
                  v.ok === undefined
                    ? 'text-[#b7bbd0]'
                    : v.ok
                      ? 'text-[#62dbaf]'
                      : 'text-[#ff8995]',
                )}
              >
                <span
                  aria-hidden
                  className='size-1.5 rounded-full bg-current'
                />
                {v.label}
              </span>
              <span className='text-lg font-semibold tabular-nums'>
                {v.ms === undefined ? '—' : v.ms + ' мс'}
              </span>
            </div>
          </div>
        ))}
      </div>
      <p className={cn(note, 'mt-3')}>
        Сайт и API проверяются из этого браузера раз в минуту, пока открыта
        вкладка «Сервер». {last && 'Последняя проверка ' + utc(last.at) + '. '}
        Отклик PostgreSQL измеряет сервер.
      </p>
      {failures.length > 0 && (
        <History
          heading={'Проблемы подключения в этой вкладке · ' + failures.length}
        >
          {failures
            .slice()
            .reverse()
            .map((c) => (
              <li key={c.at}>
                {utc(c.at)} · Сайт — {readings(c.site).label} · API —{' '}
                {readings(c.api).label}
              </li>
            ))}
        </History>
      )}
      {data?.historyAvailable && (
        <History heading={'Инциденты на сервере · ' + incidents.length}>
          {incidents.length ? (
            incidents.map((v) => (
              <li
                key={v.kind + v.startedAt}
                className='flex flex-wrap justify-between gap-x-3'
              >
                <span>{reasons[v.kind]}</span>
                <span className={v.resolvedAt ? note : 'text-amber-300'}>
                  {utc(v.startedAt)} —{' '}
                  {v.resolvedAt ? utc(v.resolvedAt) : 'продолжается'}
                </span>
              </li>
            ))
          ) : (
            <li>Инциденты пока не зарегистрированы.</li>
          )}
        </History>
      )}
    </>
  );
}

export function Operations() {
  const [tab, setTab] = useState<(typeof tabs)[number]>('Доступность');
  const { key, privateQuery } = useAdminQueries();
  const info = useQuery({
    ...privateQuery,
    queryKey: [...key, 'operations'],
    queryFn: async ({ signal }) =>
      (
        await adminOperationsGet({
          signal,
          throwOnError: true,
          cache: 'no-store',
        })
      ).data,
  });
  const probes = useQuery({
    ...privateQuery,
    queryKey: [...key, 'public-probes'],
    networkMode: 'always',
    queryFn: async ({ signal, client, queryKey }): Promise<CheckPair[]> => {
      const latest = await publicChecks(signal);
      const previous = client.getQueryData<CheckPair[]>(queryKey) ?? [];
      return [...previous.slice(-59), latest];
    },
  });
  const data = info.isError || info.isPaused ? undefined : info.data;
  const frontend = process.env.NEXT_PUBLIC_BUILD_REVISION;
  const busy = info.isFetching || probes.isFetching;
  const warnings = data ? releaseWarnings(data, frontend) : [];
  return (
    <section aria-label='Диагностика' className={cn(panel, 'mb-5')}>
      <div className='flex flex-wrap items-center justify-between gap-2'>
        <h2 className='flex items-center gap-3 text-lg leading-8 font-semibold xl:text-[21px]'>
          Состояние сервисов сейчас
          {data && (
            <span className='rounded-lg bg-[#a26aff]/15 px-2 text-xs leading-6 font-semibold text-[#c1a1ff] uppercase'>
              {data.environment}
            </span>
          )}
        </h2>
        <button
          type='button'
          disabled={busy}
          onClick={() => {
            void info.refetch();
            void probes.refetch();
          }}
          className='inline-flex min-h-10 items-center gap-2 text-sm font-semibold text-violet-300 hover:text-white disabled:opacity-70'
        >
          <LuRefreshCw
            aria-hidden
            className={busy ? 'motion-safe:animate-spin' : ''}
          />
          Проверить сейчас
        </button>
      </div>
      <AdminTabs
        compact
        items={tabs}
        icons={icons}
        value={tab}
        onChange={setTab}
        label='Диагностика сервера'
      />
      {info.isError || info.isPaused ? (
        <p role='alert' className='mb-3 text-amber-300'>
          Серверная диагностика недоступна. Проверьте подключение и права
          доступа.
        </p>
      ) : !data ? (
        <p role='status' className={note}>
          Загружаем диагностику…
        </p>
      ) : null}
      {data && !data.historyAvailable && (
        <p role='alert' className='mb-3 text-amber-300'>
          История недоступна. Проверьте версии схем и состояние миграций.
        </p>
      )}
      {tab !== 'Версии и откат' && warnings.length > 0 && (
        <button
          type='button'
          onClick={() => setTab('Версии и откат')}
          className='mb-3 text-left text-sm text-amber-300 underline underline-offset-4'
        >
          {warnings[0]} Проверить версии
        </button>
      )}
      {tab === 'Доступность' && (
        <Services data={data} checks={probes.data ?? []} />
      )}
      {tab === 'Версии и откат' && data && (
        <Releases data={data} frontend={frontend} />
      )}
      {tab === 'Резервные копии' && data?.historyAvailable && (
        <Backups data={data} />
      )}
      {tab === 'Рост таблиц' && data?.historyAvailable && (
        <Storage data={data} />
      )}
    </section>
  );
}
