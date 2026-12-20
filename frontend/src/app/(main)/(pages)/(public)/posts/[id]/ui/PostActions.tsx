'use client';

import { type FormEvent, useState } from 'react';
import { LuOctagonAlert, LuShare2 } from 'react-icons/lu';
import { useRouter } from 'next/navigation';
import { useMutation } from '@tanstack/react-query';

import { PostReactions } from '@/features/post-reactions';

import { useViewerId } from '@/entities/session';

import type { PostStats } from '@/shared/api/generated';
import { postReportMutation } from '@/shared/api/generated/@tanstack/react-query.gen';
import { postLoginRoute } from '@/shared/lib/helpers/authReturn';
import { Button, Tile } from '@/shared/ui';

const buttonStyles =
  'bg-light/5 text-gray-9e hover:text-light flex items-center gap-x-1.25 rounded-[0.625rem] px-2.5 py-1.25 text-lg leading-normal transition-colors';

export default function PostActions({
  postId,
  stats,
}: {
  postId: number;
  stats: PostStats;
}) {
  const viewerId = useViewerId();
  const router = useRouter();
  const [shareResult, setShareResult] = useState('');
  const [reportOpen, setReportOpen] = useState(false);
  const [reason, setReason] = useState('');
  const report = useMutation(postReportMutation());
  async function share() {
    const link = new URL(window.location.pathname, window.location.origin).href;
    setShareResult('');
    try {
      if (navigator.share) {
        await navigator.share({ url: link });
        return;
      }
      await navigator.clipboard.writeText(link);
      setShareResult('Ссылка скопирована');
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') return;
      setShareResult(link);
    }
  }
  function toggleReport() {
    if (!viewerId) {
      router.push(postLoginRoute(postId));
      return;
    }
    report.reset();
    setReportOpen(!reportOpen);
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!viewerId || !reason.trim() || report.isPending) return;
    report.mutate(
      { path: { postId }, body: { reason: reason.trim() } },
      {
        onSuccess: () => {
          setReason('');
          setReportOpen(false);
        },
      },
    );
  }
  return (
    <div className='grid min-w-0 gap-4'>
      <ul className='flex flex-wrap items-start gap-2.5 sm:gap-5'>
        <li>
          <PostReactions postId={postId} stats={stats} />
        </li>
        <li>
          <button type='button' className={buttonStyles} onClick={share}>
            <LuShare2 size={24} aria-hidden />
            Поделиться
          </button>
        </li>
        <li>
          <button
            type='button'
            className={buttonStyles}
            disabled={viewerId === undefined || report.isPending}
            aria-expanded={reportOpen}
            onClick={toggleReport}
          >
            <LuOctagonAlert size={24} aria-hidden />
            Пожаловаться
          </button>
        </li>
      </ul>
      {shareResult && (
        <p role='status' className='text-gray-9e wrap-anywhere select-all'>
          {shareResult}
        </p>
      )}
      {report.isSuccess && <p role='status'>Жалоба отправлена.</p>}
      {reportOpen && viewerId && (
        <Tile>
          <form onSubmit={submit} className='grid gap-y-3'>
            <label htmlFor='post-report' className='font-medium'>
              Причина жалобы
            </label>
            <textarea
              id='post-report'
              required
              maxLength={1000}
              rows={3}
              className='bg-dark-0e border-gray-9e/30 focus:border-purple-86 rounded-lg border p-3 outline-none'
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              placeholder='Опишите нарушение'
              disabled={report.isPending}
            />
            {report.isError && (
              <p role='alert' className='text-red-ff'>
                Не удалось отправить жалобу. Попробуйте ещё раз.
              </p>
            )}
            <div className='flex flex-wrap gap-3'>
              <Button
                type='submit'
                disabled={!reason.trim() || report.isPending}
                size='sm'
              >
                Отправить жалобу
              </Button>
              <Button
                type='button'
                disabled={report.isPending}
                size='sm'
                color='bordered'
                onClick={toggleReport}
              >
                Отмена
              </Button>
            </div>
          </form>
        </Tile>
      )}
    </div>
  );
}
