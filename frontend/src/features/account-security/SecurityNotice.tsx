'use client';
import { useState } from 'react';
import { LuShieldAlert } from 'react-icons/lu';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';

import {
  eventLabel,
  minorAction,
  noticeKey,
  timeLabel,
} from '@/entities/account-protection';
import { useViewerId } from '@/entities/session';

import { authSecurityNotice, authSecurityRead } from '@/shared/api/generated';
import { moderationAvailable } from '@/shared/config/admin';
import { AppRouter } from '@/shared/config/app-router';

export function SecurityNotice() {
  const id = useViewerId();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const notice = useQuery({
    queryKey: noticeKey(id ?? ''),
    enabled: !!id && moderationAvailable(),
    meta: { viewerId: id },
    gcTime: 0,
    retry: false,
    refetchInterval: 60000,
    refetchOnWindowFocus: 'always',
    queryFn: async ({ signal }) =>
      (
        await authSecurityNotice({
          signal,
          cache: 'no-store',
          throwOnError: true,
        })
      ).data,
  });
  const latest = notice.data?.latest;
  if (!id || !latest || notice.isError) return null;
  async function read(through: number) {
    setBusy(true);
    setFailed(false);
    try {
      await authSecurityRead({ body: { through }, throwOnError: true });
      await notice.refetch();
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }
  return (
    <aside
      aria-label='События безопасности'
      className='mx-auto my-3 flex max-w-[1440px] flex-wrap items-center gap-4 rounded-xl border border-amber-300/25 bg-amber-200/5 p-4 text-sm'
    >
      <LuShieldAlert
        className='shrink-0 text-amber-200'
        size={23}
        aria-hidden
      />
      <div className='min-w-0 flex-1 basis-64'>
        <strong>{eventLabel(latest.kind)}</strong>
        <p className='break-words text-slate-300'>
          {[timeLabel(latest.at), latest.device, latest.network]
            .filter(Boolean)
            .join(' · ')}
        </p>
        {notice.data && notice.data.pending > 1 && (
          <p>Новых событий — {notice.data.pending}</p>
        )}
        {failed && <p role='alert'>Не удалось отметить как прочитанное.</p>}
      </div>
      <Link
        href={AppRouter.profile.settings + '/#security'}
        className='text-violet-300 underline underline-offset-4'
      >
        Проверить сеансы
      </Link>
      <button
        type='button'
        className={minorAction}
        onClick={() => read(latest.id)}
        disabled={busy}
      >
        {notice.data && notice.data.pending > 1
          ? 'Отметить все прочитанными'
          : 'Прочитано'}
      </button>
    </aside>
  );
}
