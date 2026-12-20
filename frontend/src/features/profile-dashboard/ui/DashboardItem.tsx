import { LuEye, LuMessageSquare } from 'react-icons/lu';
import Link from 'next/link';

import type { DashboardItemTypes } from '../model/dashboard-item.types';

import { getCommentElementId, parseCommentText } from '@/entities/comment';

import { AppRouter } from '@/shared/config/app-router';
import { formatInt } from '@/shared/lib/helpers/formatInt';
import { formatTimeAgo } from '@/shared/lib/helpers/formatTimeAgo';
import { Tag } from '@/shared/ui';

export function DashboardItem({
  id,
  messageId,
  message,
  title,
  category,
  commentsCount,
  updatedAt,
  views,
}: DashboardItemTypes) {
  const href =
    AppRouter.posts.getRoute(id) +
    (messageId ? `#${getCommentElementId(messageId)}` : '');
  return (
    <li className='border-gray-9e/10 min-w-0 border-b pb-5 last:border-0 last:pb-0'>
      <Link
        className='group grid gap-2 rounded-md outline-offset-4'
        href={href}
      >
        <h4 className='group-hover:text-purple-86 font-medium wrap-anywhere md:text-lg'>
          {title}
        </h4>
        {message && (
          <p className='text-gray-9e line-clamp-3 wrap-anywhere whitespace-pre-line'>
            {parseCommentText(message)
              .map((part) =>
                part.type === 'text' ? part.value : '@' + part.authorName,
              )
              .join('')}
          </p>
        )}
        <div className='text-gray-9e flex flex-wrap items-center gap-x-4 gap-y-2 text-sm'>
          <Tag className='max-w-full truncate'>{category}</Tag>
          <span className='inline-flex items-center gap-1'>
            <LuEye aria-hidden />
            <span className='sr-only'>Просмотры </span>
            {formatInt(views)}
          </span>
          <span className='inline-flex items-center gap-1'>
            <LuMessageSquare aria-hidden />
            <span className='sr-only'>Комментарии </span>
            {formatInt(commentsCount)}
          </span>
          <time className='sm:ml-auto' dateTime={updatedAt}>
            {formatTimeAgo(updatedAt)}
          </time>
        </div>
      </Link>
    </li>
  );
}
