import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';

import { inputStyle } from './AdminModal';
import { useAdminQueries } from './model';
import SanctionDuration, { parseDuration } from './SanctionDuration';
import { MessageField } from './Templates';
import { selectStyle } from './userModel';

import {
  type AdminReport,
  type AdminSanction,
  adminUserGet,
} from '@/shared/api/generated';

export default function useReportSanction(
  report: Pick<AdminReport, 'id' | 'authorId' | 'author'> | undefined,
  busy: boolean,
  banOnly = false,
) {
  const { key, viewerId, privateQuery } = useAdminQueries();
  const [kind, setKind] = useState<AdminSanction['action'] | ''>('');
  const [duration, setDuration] = useState('1440');
  const id = report?.authorId;
  const own = String(id) === viewerId;
  const info = useQuery({
    ...privateQuery,
    queryKey: [...key, 'report-author', report?.id, id],
    enabled: !!id && !!viewerId && !own && !!kind,
    refetchInterval: false,
    refetchOnWindowFocus: false,
    queryFn: async ({ signal }) =>
      (
        await adminUserGet({
          path: { userId: id! },
          query: { limit: 1 },
          signal,
          cache: 'no-store',
          throwOnError: true,
        })
      ).data.account,
  });
  const account = info.data;
  const blocked = !kind
    ? null
    : info.isError
      ? 'Не удалось проверить аккаунт. Откройте решение заново.'
      : !account
        ? 'Проверяем состояние аккаунта…'
        : account.role === 'superAdmin' || own
          ? 'Аккаунт суперадмина защищён.'
          : account.ban
            ? 'Аккаунт уже заблокирован.'
            : account.mute && kind === 'mute'
              ? 'У участника уже действует мут.'
              : null;

  function parse(fields: FormData): AdminSanction | string | undefined {
    if (!kind || !report) return;
    if (blocked || !account) return blocked ?? 'Дождитесь загрузки аккаунта.';
    const reason = String(fields.get('personalReason') ?? '').trim();
    if (!reason) return 'Укажите причину для участника.';
    const value: AdminSanction = {
      action: kind,
      reason,
      revision: account.revision,
      authorId: account.id,
      expectedRole: account.role,
    };
    if (kind !== 'warn') {
      const time = parseDuration(fields, duration, kind === 'ban');
      if (typeof time === 'string') return time;
      Object.assign(value, time);
    }
    return value;
  }
  const fields =
    report && !own ? (
      <fieldset
        disabled={busy}
        className='grid min-w-0 gap-4 border-t border-white/10 pt-4'
      >
        <label className='grid gap-2 font-medium'>
          Действие с аккаунтом @{report.author}
          <select
            className={selectStyle}
            value={kind}
            onChange={(e) => {
              setKind(e.target.value as typeof kind);
              setDuration('1440');
            }}
          >
            <option value=''>Без наказания</option>
            {!banOnly && <option value='warn'>Предупреждение</option>}
            {!banOnly && <option value='mute'>Мут</option>}
            <option value='ban'>Блокировка</option>
          </select>
        </label>
        {blocked && (
          <p role='status' className='text-sm text-amber-200'>
            {blocked}
          </p>
        )}
        {kind && !blocked && (
          <>
            {kind !== 'warn' && (
              <SanctionDuration
                key={kind}
                action={kind}
                duration={duration}
                setDuration={setDuration}
                busy={busy}
              />
            )}
            <div>
              <label htmlFor='personal-reason' className='font-medium'>
                Причина для участника
              </label>
              <MessageField
                id='personal-reason'
                name='personalReason'
                required
                className={inputStyle}
                rows={3}
                maxLength={1000}
                aria-describedby='personal-hint'
              />
              <p
                className='mt-1 text-xs leading-5 text-slate-400'
                id='personal-hint'
              >
                Участник увидит этот текст. Не указывайте данные автора жалобы.
                {kind === 'ban' && ' Все сеансы завершатся, вход будет закрыт.'}
                {kind === 'mute' &&
                  ' Публикация постов и комментариев будет ограничена.'}
              </p>
            </div>
          </>
        )}
      </fieldset>
    ) : null;
  return { fields, parse, blocked: Boolean(blocked), selected: !!kind };
}
