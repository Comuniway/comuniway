import { useState } from 'react';
import {
  LuChartNoAxesColumn,
  LuHardDrive,
  LuTriangleAlert,
} from 'react-icons/lu';

import { fileSize } from './MediaPreview';
import { card } from './moderationModel';

import type { AdminMediaStatsResult, MediaDay } from '@/shared/api/generated';
import { cn } from '@/shared/lib/classNames';

type Stats = { data: AdminMediaStatsResult };

export function Disk({
  data: { diskTotal, diskAvailable },
}: {
  data: Pick<AdminMediaStatsResult, 'diskTotal' | 'diskAvailable'>;
}) {
  if (!diskTotal || diskAvailable === undefined)
    return (
      <p className='text-sm text-slate-400'>
        Свободное место на диске недоступно.
      </p>
    );
  const usage = Math.max(
    0,
    Math.min(100, ((diskTotal - diskAvailable) * 100) / diskTotal),
  );
  const percent = Math.floor(usage);
  return (
    <div className='grid gap-2 text-sm'>
      <div className='flex flex-wrap items-center justify-between gap-2'>
        <span className='inline-flex items-center gap-2 font-semibold'>
          <LuHardDrive aria-hidden size={18} />
          Диск сервера · занято {percent}%
        </span>
        <span className='text-slate-300'>
          Свободно {fileSize(diskAvailable)} из {fileSize(diskTotal)}
        </span>
      </div>
      <div
        role='meter'
        aria-label='Занято на диске сервера'
        aria-valuenow={percent}
        aria-valuemin={0}
        aria-valuemax={100}
        className='h-2 overflow-hidden rounded-full bg-white/10'
      >
        <div
          className={cn(
            'h-full rounded-full',
            usage >= 90
              ? 'bg-rose-400'
              : usage >= 80
                ? 'bg-amber-400'
                : 'bg-violet-400',
          )}
          style={{ width: usage + '%' }}
        />
      </div>
      {usage >= 80 && (
        <p
          role='alert'
          className={cn(
            'flex items-start gap-2',
            usage >= 90 ? 'text-rose-200' : 'text-amber-200',
          )}
        >
          <LuTriangleAlert className='shrink-0' aria-hidden size={18} />
          {usage >= 90
            ? 'Критически мало места. Новые загрузки могут перестать работать.'
            : 'Осталось мало места на диске сервера.'}{' '}
          Проверьте хранилище. Перенос в карантин место не освобождает.
        </p>
      )}
    </div>
  );
}

export function MediaSummary({ data }: Stats) {
  return (
    <section aria-label='Использование хранилища' className={card}>
      <dl className='grid grid-cols-2 gap-4 md:grid-cols-4'>
        {[
          [
            'Все файлы',
            fileSize(data.bytes),
            'Файлов ' + data.files + ' · изображений ' + data.images,
          ],
          [
            'Можно в карантин',
            fileSize(data.unusedBytes),
            'Без связей более суток · ' + data.unused,
          ],
          [
            'Карантин',
            fileSize(data.quarantineBytes),
            'Файлов на диске · ' + data.quarantined,
          ],
          [
            'Сжатие без потерь',
            fileSize(data.savedBytes),
            'Экономия при загрузке',
          ],
        ].map(([label, value, hint]) => (
          <div key={label} className='flex min-w-0 flex-col gap-1'>
            <dt className='text-xs font-medium text-slate-300 sm:text-sm'>
              {label}
            </dt>
            <dd className='text-xl font-semibold tabular-nums sm:text-2xl'>
              {value}
            </dd>
            <dd className='text-xs text-slate-400'>{hint}</dd>
          </div>
        ))}
      </dl>
      <Disk data={data} />
    </section>
  );
}

const dayLabel = new Intl.DateTimeFormat('ru-RU', {
  day: 'numeric',
  month: 'short',
  timeZone: 'UTC',
});
function Uploads({ trend }: { trend: MediaDay[] }) {
  const today = new Date();
  const entries = new Map(trend.map((row) => [row.day, row]));
  const days = Array.from({ length: 30 }, (_, index) => {
    const date = new Date(today);
    date.setUTCDate(date.getUTCDate() - 29 + index);
    const day = date.toISOString().slice(0, 10);
    return {
      ...(entries.get(day) ?? { day, uploads: 0, bytes: 0, savedBytes: 0 }),
      label: dayLabel.format(date),
    };
  });
  const [selected, setSelected] = useState<string>();
  const active =
    days.find((row) => row.day === selected) ??
    days.findLast((row) => row.uploads > 0) ??
    days[29];
  const max = Math.max(1, ...days.map((row) => row.bytes));
  const sum = trend.reduce((total, row) => total + row.bytes, 0);
  if (!trend.length)
    return (
      <p className='text-sm text-slate-400'>
        За последние 30 дней нет новых загрузок.
      </p>
    );
  return (
    <>
      <p className='text-sm text-slate-300'>{fileSize(sum)} за 30 дней · UTC</p>
      <div
        className='flex h-32 items-end gap-px border-b border-white/10 sm:gap-1'
        aria-hidden
      >
        {days.map((row) => (
          <span
            key={row.day}
            className={cn(
              'min-w-0 flex-1 rounded-t-sm',
              row.day === active.day
                ? 'bg-pink-d5'
                : row.bytes
                  ? 'bg-violet-500'
                  : 'bg-slate-600',
            )}
            style={{
              height:
                Math.max(row.bytes ? 3 : 1, (row.bytes * 100) / max) + '%',
            }}
          />
        ))}
      </div>
      <label className='grid gap-2'>
        <input
          aria-label='День загрузки'
          type='range'
          min={0}
          max={29}
          value={days.indexOf(active)}
          aria-valuetext={active.label}
          onChange={(e) => setSelected(days[e.currentTarget.valueAsNumber].day)}
          className='w-full accent-violet-400'
        />
        <span className='flex justify-between text-xs text-slate-400'>
          <span>{days[0].label}</span>
          <span>{days[29].label}</span>
        </span>
      </label>
      <p aria-live='polite' className='text-sm leading-6 text-slate-200'>
        {active.label} · загрузок {active.uploads} · {fileSize(active.bytes)} ·
        сэкономлено {fileSize(active.savedBytes)}
      </p>
    </>
  );
}

export function MediaStats({
  data,
  byUser,
}: Stats & { byUser: (name: string) => void }) {
  return (
    <div className='grid items-start gap-4 lg:grid-cols-2'>
      <section className={card}>
        <h2 className='flex items-center gap-2 text-xl font-bold'>
          <LuChartNoAxesColumn size={22} aria-hidden />
          Объём загрузок
        </h2>
        <Uploads trend={data.trend} />
        <p className='border-t border-white/10 pt-4 text-sm leading-6 text-slate-300'>
          Всего загрузок {data.uploads}. Файлов с повторными загрузками{' '}
          {data.duplicates}. Одинаковые файлы занимают место один раз. В
          динамике и экономии при сжатии учитывается каждая загрузка с начала
          учёта.
        </p>
      </section>
      <section className={card}>
        <h2 className='text-xl font-bold'>По объёму файлов</h2>
        {!data.top.length ? (
          <p className='text-sm text-slate-400'>
            Пока нет данных о загрузивших участниках.
          </p>
        ) : (
          <ol className='min-w-0 divide-y divide-white/10'>
            {data.top.map((user) => (
              <li key={user.id}>
                <button
                  type='button'
                  className='flex min-h-12 w-full items-center justify-between gap-2 py-2 text-left text-sm hover:text-violet-200'
                  onClick={() => byUser(user.name)}
                >
                  <span className='min-w-0 truncate text-violet-200'>
                    @{user.name}
                  </span>
                  <span className='shrink-0 text-right'>
                    {fileSize(user.bytes)}{' '}
                    <span className='block text-xs text-slate-400'>
                      Файлов {user.files}
                    </span>
                  </span>
                </button>
              </li>
            ))}
          </ol>
        )}
        <p className='text-xs leading-5 text-slate-400'>
          У каждого участника файл учитывается один раз. Один и тот же файл
          может быть у нескольких участников. У старых файлов загрузивший может
          быть неизвестен.
        </p>
      </section>
    </div>
  );
}
