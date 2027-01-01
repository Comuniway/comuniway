import { useState } from 'react';
import {
  LuActivity,
  LuNetwork,
  LuTimer,
  LuTriangleAlert,
} from 'react-icons/lu';

import { panel } from './AdminStatistics';
import type { Period } from './DashboardPeriod';
import { fileSize } from './MediaPreview';
import { Disk } from './MediaStats';
import TrendChart from './Trend';

import type {
  AdminDashboard,
  AdminServerPoint,
  AdminServerStats,
} from '@/shared/api/generated';
import { cn } from '@/shared/lib/classNames';

const heading = 'text-lg font-semibold leading-8 text-[#f8f9fe] xl:text-[21px]';
const columns =
  'grid min-w-0 gap-5 min-[90rem]:grid-cols-[minmax(0,1.9fr)_minmax(350px,1fr)]';
const decimal = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 });
const valueText = (value: number | undefined, unit = '') =>
  value === undefined ? '—' : decimal.format(value) + (unit ? ' ' + unit : '');
const ratio = (count: number, total: number) =>
  total ? (100 * count) / total : undefined;
export const serverCoverage = (
  p: Pick<AdminServerPoint, 'samples' | 'expected'>,
) => ratio(p.samples, p.expected);
const p95 = (p: AdminServerPoint) => (p.requests ? p.p95Ms : undefined);

const metrics = [
  {
    label: 'Доступность API → БД',
    Icon: LuActivity,
    unit: '%',
    read: serverCoverage,
    tip: 'Доля минут с успешной записью из API в PostgreSQL.',
  },
  {
    label: 'Запросы к API',
    Icon: LuNetwork,
    unit: '',
    read: (p: AdminServerPoint) => (p.samples ? p.requests : undefined),
    tip: 'Число завершённых запросов за минуты с данными.',
  },
  {
    label: 'Ответ API · p95',
    Icon: LuTimer,
    unit: 'мс',
    read: p95,
    tip: 'Оценка времени, за которое API обработал 95 % запросов.',
  },
  {
    label: 'Ошибки 5xx',
    Icon: LuTriangleAlert,
    unit: '%',
    read: (p: AdminServerPoint) => ratio(p.errors, p.requests),
    tip: 'Доля ответов с кодами 500–599 среди запросов к API.',
  },
] as const;
type Metric = (typeof metrics)[number];

function Change({
  metric,
  server,
}: {
  metric: Metric;
  server: AdminServerStats;
}) {
  const now = metric.read(server.current),
    before = metric.read(server.previous);
  if (now === undefined || before === undefined)
    return <span className='text-sm text-[#a2a9c0]'>Нет сравнения</span>;
  const diff = now - before;
  const upGood = metric.read === serverCoverage || metric.unit === '';
  const good = upGood ? diff >= 0 : diff <= 0;
  const rate = metric.unit === '%';
  const difference = rate || !before ? diff : (100 * diff) / before;
  const unit = rate ? 'п. п.' : before ? '%' : metric.unit;
  return (
    <span
      className={cn(
        'rounded-lg px-2 text-sm leading-7 font-semibold tabular-nums',
        good
          ? 'bg-[#62dbaf]/10 text-[#62dbaf]'
          : 'bg-[#ff778a]/10 text-[#ff8995]',
      )}
    >
      {diff > 0 && '+'}
      {valueText(difference, unit)}
      <span className='sr-only'> · было {valueText(before, metric.unit)}</span>
    </span>
  );
}

function Resource({
  label,
  value,
  percent,
  color,
}: {
  label: string;
  value: string;
  percent?: number;
  color: string;
}) {
  const width =
    percent === undefined ? undefined : Math.max(0, Math.min(100, percent));
  return (
    <div className='grid min-h-[65px] content-center gap-2.5'>
      <div className='flex flex-wrap items-center justify-between gap-x-2 text-sm font-medium min-[108.75rem]:text-base'>
        <span className='text-[#b7bbd0]'>{label}</span>
        <span className='tabular-nums'>{value}</span>
      </div>
      {width !== undefined && (
        <div
          role='meter'
          aria-label={label}
          aria-valuenow={width}
          aria-valuetext={value}
          aria-valuemin={0}
          aria-valuemax={100}
          className='h-2 overflow-hidden rounded-full bg-[#292d3f]'
        >
          <div
            style={{ width: width + '%' }}
            className={cn('h-full rounded-full', color)}
          />
        </div>
      )}
    </div>
  );
}

function Resources({
  server,
  peak = false,
  total,
  available,
}: {
  server: AdminServerStats;
  peak?: boolean;
  total?: number;
  available?: number;
}) {
  const hasData = peak ? server.current.samples > 0 : Boolean(server.lastSeen);
  const cpu = peak ? server.current.peakCpuPercent : server.cpuPercent;
  const memory = peak ? server.current.peakMemoryBytes : server.memoryBytes;
  const connections = peak
    ? server.current.peakConnections
    : server.connections;
  const used =
    total && available !== undefined
      ? Math.max(0, total - available)
      : undefined;
  const diskUsage =
    used !== undefined && total ? ratio(used, total) : undefined;
  const scope = server.processOnly ? ' · API' : '';
  return (
    <section className={cn(panel, peak ? 'min-h-[279px]' : 'min-h-[349px]')}>
      <h2 className={heading}>
        {peak ? 'Пиковая нагрузка' : 'Ресурсы сервера сейчас'}
      </h2>
      <div className='mt-3'>
        <Resource
          label={'Процессор' + scope}
          value={valueText(cpu, '%')}
          percent={server.processOnly ? undefined : cpu}
          color='bg-[#a26aff]'
        />
        <Resource
          label={'Оперативная память' + scope}
          value={
            hasData
              ? fileSize(memory) +
                (server.memoryTotalBytes
                  ? ' / ' + fileSize(server.memoryTotalBytes)
                  : '')
              : '—'
          }
          percent={hasData ? ratio(memory, server.memoryTotalBytes) : undefined}
          color='bg-[#78aeff]'
        />
        {!peak && (
          <Resource
            label='Хранилище'
            value={
              used !== undefined && total
                ? fileSize(used) + ' / ' + fileSize(total)
                : '—'
            }
            percent={diskUsage}
            color={
              diskUsage !== undefined && diskUsage >= 90
                ? 'bg-[#ff778a]'
                : 'bg-[#62dbaf]'
            }
          />
        )}
        <Resource
          label='Подключения к БД'
          value={
            hasData
              ? valueText(connections) +
                ' / ' +
                valueText(server.maxConnections)
              : '—'
          }
          percent={
            hasData ? ratio(connections, server.maxConnections) : undefined
          }
          color='bg-[#ffc36b]'
        />
      </div>
    </section>
  );
}

function Notes({ server, until }: { server: AdminServerStats; until: string }) {
  const format = (date: string) =>
    new Date(date).toLocaleString('ru-RU', { timeZone: 'UTC' }) + ' UTC';
  const stale =
    server.lastSeen &&
    Date.parse(until) - Date.parse(server.lastSeen) > 120_000;
  return (
    <div className='grid gap-1.5 text-sm leading-5 text-[#a2a9c0]'>
      {server.since && server.lastSeen ? (
        <p className={stale ? 'text-amber-300' : undefined}>
          Сбор с {format(server.since)} · Последний замер{' '}
          {format(server.lastSeen)} · Размер базы{' '}
          {fileSize(server.databaseBytes)}
          {stale && ' · Данные о ресурсах устарели'}
        </p>
      ) : (
        <p>Ожидаем первый замер сервера.</p>
      )}
      {server.processOnly && (
        <p>
          Процессор и память измеряются только для процесса API. 100 %
          процессора соответствует одному ядру.
        </p>
      )}
      <p>
        Доступность API → PostgreSQL показывает долю завершённых минут с
        успешной записью из приложения в базу (
        {valueText(server.current.samples)} из{' '}
        {valueText(server.current.expected)}). Отклик API на графике показывает
        p95 за период.
      </p>
    </div>
  );
}

export function ServerMetrics({
  data,
  period,
  compare,
}: {
  data: AdminDashboard;
  period: Period;
  compare: boolean;
}) {
  const [selected, setSelected] = useState<Metric>();
  const server = data.server;
  if (!server)
    return (
      <section className={panel}>
        <h2 className={heading}>Ресурсы сервера сейчас</h2>
        <div className='mt-4'>
          <Disk data={data} />
        </div>
      </section>
    );
  const chart = selected ?? {
    label: 'Средняя загрузка процессора' + (server.processOnly ? ' · API' : ''),
    unit: '%',
    read: (point: AdminServerPoint) => point.cpuPercent,
  };

  return (
    <>
      <div className='grid min-w-0 grid-cols-2 gap-3 min-[82.5rem]:grid-cols-4 min-[98.75rem]:gap-5'>
        {metrics.map((metric) => {
          const { Icon, label, tip, read, unit } = metric;
          const chosen = selected === metric;
          return (
            <button
              key={label}
              type='button'
              aria-pressed={chosen}
              title={
                tip +
                (chosen
                  ? ' Вернуться к графику процессора.'
                  : ' Показать на графике.')
              }
              onClick={() => setSelected(chosen ? undefined : metric)}
              className={cn(
                panel,
                'grid min-h-[133px] content-between gap-2 px-3 text-left hover:border-[#a26aff] aria-pressed:border-[#a26aff] xl:px-[21px]',
              )}
            >
              <span className='flex items-center gap-2.5 text-[14px] leading-[22px] font-medium wrap-anywhere text-[#b7bbd0] min-[108.75rem]:text-base'>
                <span className='hidden size-[38px] shrink-0 place-items-center rounded-[11px] bg-[#c1a1ff]/12 text-[#c1a1ff] sm:grid'>
                  <Icon size={20} aria-hidden />
                </span>
                {label}
                {label === 'Ошибки 5xx' && server.current.samples > 0 && (
                  <span>· {valueText(server.current.errors)}</span>
                )}
              </span>
              <span className='flex flex-wrap items-center justify-between gap-1'>
                <span className='text-2xl leading-[40px] font-semibold tabular-nums xl:text-[32px] xl:leading-[48px]'>
                  {valueText(read(server.current), unit)}
                </span>
                {compare && <Change metric={metric} server={server} />}
              </span>
            </button>
          );
        })}
      </div>
      <div className={columns}>
        <TrendChart
          data={data}
          period={period}
          compare={compare}
          label={chart.label}
          unit={chart.unit ? ' ' + chart.unit : ''}
          values={server.series.map(chart.read)}
          priorValues={server.comparison.map(chart.read)}
        />
        <Resources
          server={server}
          total={data.diskTotal}
          available={data.diskAvailable}
        />
      </div>
      <div className={columns}>
        <Notes server={server} until={data.until} />
        <Resources server={server} peak />
      </div>
    </>
  );
}
