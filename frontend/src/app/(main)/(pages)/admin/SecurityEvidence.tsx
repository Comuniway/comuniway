'use client';
import { type ReactNode, useState } from 'react';
import { LuDownload, LuFilter, LuShieldCheck } from 'react-icons/lu';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';

import AdminPager from './AdminPager';
import { panel } from './AdminStatistics';
import { useAdminQueries } from './model';
import { releaseWarnings, revisionTag } from './operationChecks';

import { eventLabel, timeLabel } from '@/entities/account-protection';

import {
  adminJournalHistory,
  type AdminOperations,
  adminOperationsGet,
  type AdminSecurityReport,
  staffTeamGet,
} from '@/shared/api/generated';
import { AppRouter } from '@/shared/config/app-router';
import { cn } from '@/shared/lib/classNames';

const heading =
  'flex flex-wrap items-center justify-between gap-3 text-lg font-semibold';
const note = 'text-sm leading-6 text-slate-300';
const button =
  'inline-flex min-h-11 items-center gap-2 rounded-xl border border-violet-300/25 bg-violet-400/10 px-4 text-sm font-medium text-violet-200 hover:bg-violet-400/20';

function Report({
  type,
  data,
  children,
}: {
  type: string;
  data: unknown;
  children: ReactNode;
}) {
  const [failed, setFailed] = useState(false);
  function save() {
    try {
      const payload = new Blob([JSON.stringify(data, null, 2)], {
        type: 'application/json',
      });
      const url = URL.createObjectURL(payload);
      const a = document.createElement('a');
      a.href = url;
      a.download =
        'dev-' + type + '-' + new Date().toISOString().slice(0, 10) + '.json';
      a.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }
  return (
    <div>
      <button type='button' className={button} onClick={save}>
        <LuDownload aria-hidden />
        {children}
      </button>
      {failed && (
        <p role='alert' className='text-sm text-rose-300'>
          Браузер не смог сохранить отчёт.
        </p>
      )}
    </div>
  );
}
function Retry({ again }: { again: () => void }) {
  return (
    <div role='alert' className={panel}>
      Не удалось получить данные.{' '}
      <button className={button} onClick={again}>
        Повторить
      </button>
    </div>
  );
}

export function StaffProtection({
  data,
  review,
}: {
  data: AdminSecurityReport;
  review: (e: AdminSecurityReport['events'][number]) => void;
}) {
  const { key, privateQuery } = useAdminQueries();
  const result = useQuery({
    ...privateQuery,
    queryKey: [...key, 'staff'],
    queryFn: async ({ signal }) =>
      (await staffTeamGet({ signal, throwOnError: true, cache: 'no-store' }))
        .data,
  });
  const [pendingOnly, setPendingOnly] = useState(false);
  if (result.isError || result.isPaused)
    return <Retry again={() => result.refetch()} />;
  if (!result.data)
    return (
      <p role='status' className={panel}>
        Проверяем назначения…
      </p>
    );
  const members = result.data.members.filter((m) => m.roleId || m.rank === 4);
  const pending = members.filter((m) => !m.factorEnabled);
  return (
    <>
      <section
        className={cn(panel, 'grid gap-3')}
        aria-label='Защита сотрудников'
      >
        <div className={heading}>
          <h2>Защита сотрудников</h2>
          <button
            className={button}
            type='button'
            aria-pressed={pendingOnly}
            onClick={() => setPendingOnly(!pendingOnly)}
          >
            <LuFilter aria-hidden />
            {pendingOnly
              ? 'Показать всех'
              : 'Без подтверждённой 2FA · ' + pending.length}
          </button>
        </div>
        <p className={note}>
          Для любых служебных прав нужна 2FA. Сотрудник самостоятельно
          подключает приложение в профиле. До этого доступен обычный форум.
        </p>
        <ul className='divide-y divide-white/10'>
          {(pendingOnly ? pending : members).map((m) => (
            <li
              key={m.userId}
              className='flex flex-wrap items-center justify-between gap-3 py-3'
            >
              <div className='min-w-0 wrap-anywhere'>
                <p className='font-semibold'>@{m.name}</p>
                <p className={note}>
                  {m.rank === 4 ? 'Главный администратор' : m.roleName}{' '}
                  {m.suspended
                    ? '· на паузе'
                    : !m.active
                      ? '· нет доступа'
                      : ''}
                </p>
              </div>
              <span
                className={cn(
                  'inline-flex items-center gap-1.5 text-sm',
                  m.factorEnabled ? 'text-emerald-300' : 'text-amber-200',
                )}
              >
                {m.factorEnabled && <LuShieldCheck aria-hidden />}
                {m.factorEnabled
                  ? '2FA подключена'
                  : m.factorEnabled === false
                    ? 'Требуется 2FA'
                    : 'Статус неизвестен'}
              </span>
            </li>
          ))}
        </ul>
        {pendingOnly && !pending.length && (
          <p className={note}>Все сотрудники подключили 2FA.</p>
        )}
        <div>
          <Link
            className={button}
            href={AppRouter.profile.settings + '/#security'}
          >
            Мои устройства, сеансы и ключи
          </Link>
        </div>
      </section>
      <section
        className={cn(panel, 'grid gap-2')}
        aria-label='Изменения защиты команды'
      >
        <h2 className={heading}>Последние изменения защиты</h2>
        <p className={note}>
          До десяти событий сотрудников с назначением и главных администраторов
          за всё время.
        </p>
        <ul className='divide-y divide-white/10'>
          {data.staffChanges?.map((x) => (
            <li
              key={x.id}
              className='flex flex-wrap items-center justify-between gap-3 py-3'
            >
              <div className='text-sm wrap-anywhere'>
                <p>
                  @{x.subject} · {eventLabel(x.kind)}
                </p>
                <time className='text-slate-400' dateTime={x.at}>
                  {timeLabel(x.at)}
                </time>
              </div>
              <button
                className='min-h-11 text-sm text-violet-200'
                type='button'
                onClick={() => review(x)}
              >
                Разобрать событие №{x.id}
              </button>
            </li>
          ))}
        </ul>
        {!data.staffChanges?.length && (
          <p className={note}>Событий пока нет.</p>
        )}
      </section>
    </>
  );
}

const checks: Record<string, string> = {
  verified: 'Совпадает',
  mismatch: 'Расхождение',
  unavailable: 'Журнал недоступен',
};
export function IntegrityPanel({
  value,
}: {
  value: AdminSecurityReport['integrity'];
}) {
  const [saved, setSaved] = useState('');
  const point = value.archived + ':' + value.head;
  return (
    <section
      aria-label='Целостность журнала'
      className={cn(panel, 'grid min-w-0 gap-3')}
    >
      <div className='flex flex-wrap items-center justify-between gap-3'>
        <h2 className='flex items-center gap-2 text-lg font-bold'>
          <LuShieldCheck aria-hidden className='text-violet-300' />
          Целостность журнала
        </h2>
        {value.checkedAt && (
          <span className='text-sm text-slate-400'>
            Проверено {timeLabel(value.checkedAt)}
          </span>
        )}
      </div>
      {value.problems > 0 ? (
        <p role='alert' className='text-rose-300'>
          Нарушена целостность журнала. Расхождений — {value.problems}. Сверьте
          события с системным журналом dev.
        </p>
      ) : (
        <p className='text-emerald-300'>
          Расхождений в цепочке БД не обнаружено.
        </p>
      )}
      <p className='text-sm leading-6 text-slate-300'>
        Записано в вывод службы dev — {value.archived}.{' '}
        <span className={value.pending ? 'text-amber-200' : ''}>
          Ожидают передачи — {value.pending}.
        </span>{' '}
        Доставка и сохранность копии проверяются отдельно оператором.
      </p>
      <details className='min-w-0 text-sm'>
        <summary className='cursor-pointer text-violet-200'>
          Ручная сверка и экспорт
        </summary>
        <p className='my-3 leading-6 text-slate-300'>
          Передайте оператору dev номер записи и контрольную сумму. Для проверки
          и выгрузки он запускает <code>dev_audit_verify.py</code> на сервере с
          этой контрольной точкой. Параметр <code>--record</code> сохраняет
          результат живой сверки в истории.
        </p>
        <code className='block rounded-xl bg-[#10121e] p-3 break-all select-all'>
          {point}
        </code>
        <button
          type='button'
          className='mt-2 min-h-11 text-violet-200 underline'
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(point);
              setSaved(point);
            } catch {
              setSaved('error');
            }
          }}
        >
          Скопировать контрольную точку
        </button>
        <span role='status' className='ml-3 text-slate-300'>
          {saved === point
            ? 'Скопировано'
            : saved === 'error'
              ? 'Выделите строку и скопируйте вручную.'
              : ''}
        </span>
      </details>
    </section>
  );
}

export function JournalReceipts() {
  const [page, setPage] = useState(1);
  const { key, privateQuery } = useAdminQueries();
  const result = useQuery({
    ...privateQuery,
    queryKey: [...key, 'security-journal', page],
    queryFn: async ({ signal }) =>
      (
        await adminJournalHistory({
          query: { page },
          signal,
          throwOnError: true,
          cache: 'no-store',
        })
      ).data,
  });
  const data = result.data;
  if (result.isError || result.isPaused)
    return <Retry again={() => result.refetch()} />;
  if (!data)
    return (
      <p className={panel} role='status'>
        Запрашиваем результаты сверок…
      </p>
    );
  const { latest, integrity } = data;
  const consistent = data.consistent && !integrity.problems;
  const through = consistent ? data.confirmed : 0;
  const outstanding = consistent
    ? data.outstanding
    : integrity.archived + integrity.pending;
  return (
    <>
      <section
        className={cn(panel, 'grid gap-4')}
        aria-label='Подтверждения оператора'
      >
        <div className={heading}>
          <h2>Независимая сверка</h2>
          <button
            className={button}
            type='button'
            onClick={() => result.refetch()}
          >
            Обновить сверки
          </button>
        </div>
        {!consistent ? (
          <p className='text-rose-300' role='alert'>
            Контрольная точка или цепочка событий расходится с данными БД. Нужна
            проверка оператора.
          </p>
        ) : data.reviewRequired ? (
          <p className='text-rose-300' role='alert'>
            Ручная сверка выявила расхождение. Сохраните копии и повторно
            проверьте спорный участок.
          </p>
        ) : latest?.status === 'unavailable' ? (
          <p className='text-amber-200' role='alert'>
            При последней сверке системный журнал был недоступен.
          </p>
        ) : !data.total ? (
          <p className='text-amber-200'>
            Оператор ещё не подтвердил наличие записей на VPS.
          </p>
        ) : null}
        <dl className='grid gap-3 sm:grid-cols-2'>
          <div className='rounded-xl bg-[#10121e] p-4'>
            <dt className={note}>Подтверждено до записи</dt>
            <dd className='mt-1 text-2xl font-semibold'>
              {through ? '№' + through : '—'}
            </dd>
          </div>
          <div className='rounded-xl bg-[#10121e] p-4'>
            <dt className={note}>Без подтверждения</dt>
            <dd
              className={cn(
                'mt-1 text-2xl font-semibold',
                outstanding && 'text-amber-200',
              )}
            >
              {outstanding}
            </dd>
          </div>
        </dl>
        {latest && (
          <p className={note}>
            Последняя ручная сверка · {timeLabel(latest.checkedAt)}
          </p>
        )}
        <p className={note}>
          В число неподтверждённых входят очередь отправки и новые события после
          последней подтверждённой записи. Само по себе это не означает потерю
          данных.
        </p>
        <h3 className='text-base font-semibold'>
          История сверок · {data.total}
        </h3>
        <ul className='divide-y divide-white/10'>
          {data.checks.map((c) => (
            <li key={c.id} className='py-3 text-sm'>
              <div className='flex flex-wrap justify-between gap-2'>
                <strong
                  className={
                    c.status === 'verified'
                      ? 'text-emerald-300'
                      : 'text-amber-200'
                  }
                >
                  {checks[c.status] ?? 'Неизвестно'} · №{c.after + 1}–
                  {c.through}
                </strong>
                <time dateTime={c.checkedAt}>{timeLabel(c.checkedAt)}</time>
              </div>
              <code className='mt-2 block break-all text-slate-400'>
                {c.head}
              </code>
            </li>
          ))}
        </ul>
        <AdminPager
          page={page}
          pages={Math.ceil(data.total / 25)}
          navigate={setPage}
        />
        <Report type='audit' data={{ history: data, page }}>
          Скачать отчёт о целостности
          {data.total > 25 ? ' · страница ' + page : ''}
        </Report>
      </section>
      <IntegrityPanel value={integrity} />
    </>
  );
}

export function rollbackReport(
  data: AdminOperations,
  protection: number | undefined,
  frontend: string | undefined,
) {
  const warnings = releaseWarnings(data, frontend);
  const knownRevision = (value?: string) =>
    Boolean(value && /^[a-f0-9]{40}$/.test(value) && !/^0+$/.test(value));
  const baseline =
    (data.core.applied ?? 0) >= 20 && (data.admin.applied ?? 0) >= 25;
  if (!baseline)
    warnings.push(
      'Для текущей защиты нужны схемы форума от №20 и админки от №25.',
    );
  if (data.revision && !knownRevision(data.revision))
    warnings.push('Не удалось определить коммит API.');
  if (!protection || protection < 153)
    warnings.push('Версия защиты не подтверждена.');
  if (!data.historyAvailable)
    warnings.push('Нет достоверной истории запусков.');
  const backup = data.lastBackup;
  if (!backup?.checkedAt || backup.state !== 'complete' || !backup.restored)
    warnings.push('Восстановление последней резервной копии не подтверждено.');
  const releases = data.releases
    .filter((r) => r.revision !== data.revision)
    .map((r) => ({
      ...r,
      compatible:
        baseline &&
        knownRevision(data.revision) &&
        knownRevision(r.revision) &&
        !!protection &&
        protection >= 153 &&
        r.protection === protection &&
        r.core === data.core.applied &&
        r.admin === data.admin.applied &&
        !data.core.dirty &&
        !data.admin.dirty,
    }));
  return {
    at: data.at,
    current: data.revision,
    frontend,
    core: data.core,
    admin: data.admin,
    protection,
    backupChecked: backup?.checkedAt,
    backupRestored: backup?.restored,
    warnings,
    releases,
    reviewPossible: !warnings.length && releases.some((r) => r.compatible),
  };
}

export function ReleaseSafety({ protection }: { protection?: number }) {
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
  const data = info.data;
  if (info.isError || info.isPaused)
    return <Retry again={() => info.refetch()} />;
  if (!data)
    return (
      <p role='status' className={panel}>
        Сопоставляем версии…
      </p>
    );
  const report = rollbackReport(
    data,
    protection,
    process.env.NEXT_PUBLIC_BUILD_REVISION,
  );
  return (
    <section
      className={cn(panel, 'grid min-w-0 gap-4')}
      aria-label='Безопасность развёртывания'
    >
      <h2 className={heading}>Готовность к откату</h2>
      <p className={note}>
        API <code>{revisionTag(data.revision)}</code> · Схемы форума и админки{' '}
        {data.core.applied ?? '—'} / {data.admin.applied ?? '—'} · Версия защиты{' '}
        {protection ?? '—'}
      </p>
      <p
        className={
          report.reviewPossible ? 'text-emerald-300' : 'text-amber-200'
        }
        role='status'
      >
        {report.reviewPossible
          ? 'Есть сборка для ручной проверки на отдельном стенде.'
          : 'Готовность к откату пока не подтверждена.'}
      </p>
      {!!report.warnings.length && (
        <ul className='grid list-disc gap-1 pl-5 text-sm text-amber-200'>
          {report.warnings.map((x) => (
            <li key={x}>{x}</li>
          ))}
        </ul>
      )}
      {report.backupChecked && (
        <p className={note}>
          Последняя проверка резервной копии · {timeLabel(report.backupChecked)}
        </p>
      )}
      <h3 className='text-base font-semibold'>Предыдущие запуски</h3>
      {report.releases.length ? (
        <ul className='divide-y divide-white/10'>
          {report.releases.map((r) => (
            <li
              key={r.startedAt}
              className='flex flex-wrap justify-between gap-3 py-3 text-sm'
            >
              <span>
                <code>{revisionTag(r.revision)}</code> ·{' '}
                {timeLabel(r.startedAt)} · Схемы {r.core} / {r.admin} · Защита{' '}
                {r.protection || 'неизвестна'}
              </span>
              <strong
                className={r.compatible ? 'text-slate-300' : 'text-amber-200'}
              >
                {r.compatible
                  ? 'Версии совпадают'
                  : 'Совместимость не подтверждена'}
              </strong>
            </li>
          ))}
        </ul>
      ) : (
        <p className={note}>Других сборок в истории нет.</p>
      )}
      <p className={note}>
        Перед сменой версии оператор сверяет архив с текущей установкой. Старая
        ветка без проверки может заменить защиту dev. Подключение независимой
        проверки на VPS подтверждает оператор.
      </p>
      <Report type='rollback' data={report}>
        Скачать отчёт о готовности
      </Report>
    </section>
  );
}
