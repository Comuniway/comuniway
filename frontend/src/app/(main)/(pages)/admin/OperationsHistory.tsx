import type { ReactNode } from 'react';
import { LuCircleAlert, LuCircleCheck, LuDatabaseBackup } from 'react-icons/lu';

import { fileSize } from './MediaPreview';
import { releaseWarnings, revisionTag, schemaNote } from './operationChecks';

import type { AdminBackupCheck, AdminOperations } from '@/shared/api/generated';
import { cn } from '@/shared/lib/classNames';

const stamp = new Intl.DateTimeFormat('ru-RU', {
  dateStyle: 'short',
  timeStyle: 'short',
  timeZone: 'UTC',
});
export const utc = (value: string | number) =>
  stamp.format(new Date(value)) + ' UTC';
export const note = 'text-sm leading-6 text-[#b7bbd0]';
const ok = 'text-[#62dbaf]';
const warning = 'text-[#ffcc80]';

export function History({
  heading,
  children,
}: {
  heading: string;
  children: ReactNode;
}) {
  return (
    <details className='mt-4 border-t border-[#30344a] pt-3'>
      <summary className='cursor-pointer text-sm font-medium text-violet-300 hover:text-white'>
        {heading}
      </summary>
      <ul className='mt-2 grid gap-2 text-sm leading-6 text-[#dfe2f3]'>
        {children}
      </ul>
    </details>
  );
}

export function Releases({
  data,
  frontend,
}: {
  data: AdminOperations;
  frontend?: string;
}) {
  const messages = releaseWarnings(data, frontend);
  return (
    <div className='grid gap-3'>
      <div className='grid gap-3 sm:grid-cols-2 min-[90rem]:grid-cols-4'>
        {[
          ['Интерфейс', revisionTag(frontend)],
          ['Сервер API', revisionTag(data.revision)],
          [
            'Схема форума',
            (data.core.applied ?? '—') + ' / ' + data.core.expected,
          ],
          [
            'Схема админки',
            (data.admin.applied ?? '—') + ' / ' + data.admin.expected,
          ],
        ].map(([label, value]) => (
          <div key={label} className='rounded-xl bg-[#10121e] p-4'>
            <div className={note}>{label}</div>
            <div className='mt-1 font-mono text-lg font-semibold'>{value}</div>
          </div>
        ))}
      </div>
      {messages.length ? (
        <ul className={cn(warning, 'grid gap-1 text-sm')} role='status'>
          {messages.map((m) => (
            <li key={m} className='flex gap-2'>
              <LuCircleAlert aria-hidden className='mt-0.5 shrink-0' />
              {m}
            </li>
          ))}
        </ul>
      ) : (
        <p className={cn(ok, 'flex items-center gap-2 text-sm')}>
          <LuCircleCheck aria-hidden />
          Версии приложения и схем совпадают
        </p>
      )}
      <p className={note}>
        У схем указаны применённая и ожидаемая версии. До отката проверьте копию
        на отдельном стенде. Старая сборка без админки может проигнорировать
        ограничения, скрытые записи и карантин.
      </p>
      {data.core.applied !== undefined && data.admin.applied !== undefined && (
        <p className={cn(warning, 'text-sm leading-6')}>
          Для возврата к предыдущему коду сохраните миграции форума №
          {data.core.applied} и админки №{data.admin.applied}. Без них запуск
          службы может остановиться на проверке схем.
        </p>
      )}
      {data.releases.length > 0 && (
        <History heading='Последние запуски API'>
          {data.releases.map((r) => {
            const matches =
              !schemaNote(data.core) &&
              !schemaNote(data.admin) &&
              data.core.applied === r.core &&
              data.admin.applied === r.admin;
            return (
              <li
                key={r.startedAt}
                className='flex flex-wrap justify-between gap-x-3'
              >
                <span>
                  {utc(r.startedAt)} · <code>{revisionTag(r.revision)}</code> ·
                  Схемы {r.core} / {r.admin}
                </span>
                <span className={matches ? note : warning}>
                  {matches ? 'Та же схема' : 'Совместимость не подтверждена'}
                </span>
              </li>
            );
          })}
        </History>
      )}
    </div>
  );
}

function BackupResult({
  backup,
  now,
}: {
  backup: AdminBackupCheck;
  now: string;
}) {
  const { state, restored, checkedAt } = backup;
  if (state === 'running')
    return (
      <span className={warning}>
        {Date.parse(now) - Date.parse(backup.startedAt) > 3600000
          ? 'Нет результата более часа'
          : 'Создаётся'}
      </span>
    );
  if (state === 'failed')
    return <span className='text-[#ff8995]'>Ошибка копирования</span>;
  return (
    <span
      className={
        restored === undefined ? warning : restored ? ok : 'text-[#ff8995]'
      }
    >
      {restored === undefined
        ? 'Восстановление не проверено'
        : restored
          ? 'Восстановление проверено'
          : 'Ошибка восстановления'}
      {checkedAt && ' · ' + utc(checkedAt)}
    </span>
  );
}

export function Backups({ data }: { data: AdminOperations }) {
  const last = data.lastBackup;
  const latest = data.backups[0];
  return (
    <>
      <div className='flex items-start gap-3'>
        <LuDatabaseBackup
          aria-hidden
          size={24}
          className='mt-1 shrink-0 text-[#b99aff]'
        />
        <div className='grid gap-1.5'>
          <h3 className='font-semibold'>Последняя успешная копия</h3>
          {last?.completedAt ? (
            <>
              <p className='text-lg font-semibold tabular-nums'>
                {utc(last.completedAt)}
              </p>
              <p className={note}>
                База {fileSize(last.dbBytes)} · Медиа{' '}
                {fileSize(last.mediaBytes)} · Файлов{' '}
                {last.files.toLocaleString('ru-RU')}
              </p>
              <p className='text-sm'>
                <BackupResult backup={last} now={data.at} />
              </p>
            </>
          ) : (
            <p className={note}>
              Успешные копии этого окружения пока не зарегистрированы.
            </p>
          )}
          {latest && latest.state !== 'complete' && (
            <p className={note}>
              Последняя попытка {utc(latest.startedAt)} ·{' '}
              <BackupResult backup={latest} now={data.at} />
            </p>
          )}
          <p className={note}>
            Проверка включает восстановление PostgreSQL и сверку файлов на
            изолированном стенде. Историю пополняет утилита резервного
            копирования.
          </p>
        </div>
      </div>
      {!!data.backups.length && (
        <History heading='История копирования'>
          {data.backups.map((b) => (
            <li
              key={b.startedAt}
              className='flex flex-wrap justify-between gap-x-3'
            >
              <span>
                {utc(b.startedAt)}
                {b.state === 'complete' &&
                  ' · ' + fileSize(b.dbBytes + b.mediaBytes)}
              </span>
              <BackupResult backup={b} now={data.at} />
            </li>
          ))}
        </History>
      )}
    </>
  );
}

function growth(size: number, base?: number) {
  if (base === undefined) return '—';
  return (
    (size > base ? '+' : size < base ? '−' : '') +
    fileSize(Math.abs(size - base))
  );
}

export function Storage({ data }: { data: AdminOperations }) {
  if (!data.tablesAt || !data.tables.length)
    return <p className={note}>Ожидаем первый суточный замер.</p>;
  return (
    <>
      <p className={note}>
        Снимок за {utc(data.tablesAt).split(',')[0]}. Учитываются данные и
        индексы. Прочерк означает, что снимка для сравнения ещё нет.
      </p>
      <div className='mt-3 overflow-x-auto'>
        <table className='w-full text-right text-sm whitespace-nowrap tabular-nums'>
          <caption className='sr-only'>
            Размер таблиц и изменение за 7 и 30 дней
          </caption>
          <thead className='text-[#b7bbd0]'>
            <tr>
              {['Таблица', 'Размер', 'За 7 дней', 'За 30 дней'].map((t) => (
                <th
                  key={t}
                  scope='col'
                  className='h-10 pl-5 font-medium first:pl-0 first:text-left'
                >
                  {t}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {data.tables.map((t) => (
              <tr key={t.name} className='border-t border-[#292d3f]'>
                <th scope='row' className='py-3 text-left font-medium'>
                  {t.name}
                </th>
                <td className='pl-5'>{fileSize(t.bytes)}</td>
                <td className='pl-5'>{growth(t.bytes, t.weekBytes)}</td>
                <td className='pl-5'>{growth(t.bytes, t.monthBytes)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
