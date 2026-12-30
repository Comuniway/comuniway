'use client';

import { useState } from 'react';
import { LuShare2 } from 'react-icons/lu';

import { PostReactions } from '@/features/post-reactions';
import { ReportButton } from '@/features/report';

import type { PostStats } from '@/shared/api/generated';

const buttonStyles =
  'bg-light/5 text-gray-9e hover:text-light flex items-center gap-x-1.25 rounded-[0.625rem] px-2.5 py-1.25 text-lg leading-normal transition-colors';

export default function PostActions({
  postId,
  stats,
}: {
  postId: number;
  stats: PostStats;
}) {
  const [shareResult, setShareResult] = useState('');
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
          <ReportButton kind='post' id={postId} className={buttonStyles} />{' '}
        </li>
      </ul>
      {shareResult && (
        <p role='status' className='text-gray-9e wrap-anywhere select-all'>
          {shareResult}
        </p>
      )}
    </div>
  );
}
