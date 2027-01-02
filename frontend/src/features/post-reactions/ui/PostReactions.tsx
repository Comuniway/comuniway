'use client';

import { LuBookmark, LuThumbsUp } from 'react-icons/lu';

import { usePostReaction } from '../model/usePostReaction';

import type { PostStats } from '@/shared/api/generated';
import { cn } from '@/shared/lib/classNames';
import { formatInt } from '@/shared/lib/helpers/formatInt';

interface Props {
  postId: number;
  stats: PostStats;
  compact?: boolean;
}

export function PostReactions({ postId, stats, compact = false }: Props) {
  const { setReaction, likesEnabled, busy, failed } = usePostReaction(postId);
  const { liked, favorited, likesCount } = stats;
  const bookmarkLabel = favorited
    ? 'Убрать из избранного'
    : 'Добавить в избранное';
  const likeLabel = !likesEnabled
    ? 'Лайки временно отключены'
    : liked
      ? 'Убрать лайк'
      : 'Нравится';
  const iconSize = compact ? 17 : 24;
  const button = cn(
    'text-gray-9e hover:text-light aria-pressed:text-pink-d5 aria-pressed:bg-purple-67/15 flex items-center gap-1.5 rounded-[0.625rem] transition-colors disabled:cursor-wait disabled:opacity-70',
    compact
      ? 'min-h-9 px-2 text-sm hover:bg-white/5'
      : 'bg-light/5 min-h-10 px-2.5 py-1.25 text-lg leading-normal',
  );

  return (
    <div
      role='group'
      aria-label='Реакции на пост'
      aria-busy={busy}
      className={cn(
        'flex flex-wrap items-center',
        compact ? 'gap-1' : 'gap-2.5 sm:gap-5',
      )}
    >
      <button
        type='button'
        disabled={busy || !likesEnabled}
        aria-pressed={liked}
        aria-label={`${likeLabel}, лайков ${likesCount}`}
        title={likeLabel}
        onClick={() => setReaction('like', !liked)}
        className={cn(button, !likesEnabled && 'disabled:cursor-not-allowed')}
      >
        <LuThumbsUp
          size={iconSize}
          fill={liked ? 'currentColor' : 'none'}
          aria-hidden
        />
        <span aria-live='polite'>{formatInt(likesCount)}</span>
      </button>
      <button
        type='button'
        disabled={busy}
        aria-pressed={favorited}
        aria-label={bookmarkLabel}
        title={bookmarkLabel}
        onClick={() => setReaction('favorite', !favorited)}
        className={cn(button, compact && 'min-w-9 justify-center')}
      >
        <LuBookmark
          size={iconSize}
          fill={favorited ? 'currentColor' : 'none'}
          aria-hidden
        />
        {!compact && (favorited ? 'В избранном' : 'Сохранить')}
      </button>
      {failed && (
        <p role='alert' className='w-full text-sm text-red-400'>
          Не удалось сохранить изменение. Попробуйте ещё раз.
        </p>
      )}
    </div>
  );
}
