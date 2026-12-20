'use client';

import { IconType } from 'react-icons';
import { LuOctagonAlert, LuShare2 } from 'react-icons/lu';

import { PostReactions } from '@/features/post-reactions';

import type { PostStats } from '@/shared/api/generated';

const buttonStyles =
  'bg-light/5 text-gray-9e hover:text-light flex items-center gap-x-1.25 rounded-[0.625rem] px-2.5 py-1.25 text-lg leading-normal transition-colors';

interface PostActionsProps {
  postId: number;
  stats: PostStats;
}

interface PostAction {
  id: string;
  label: string;
  Icon: IconType;
}

const actions: PostAction[] = [
  { id: 'share', label: 'Поделиться', Icon: LuShare2 },
  { id: 'report', label: 'Пожаловаться', Icon: LuOctagonAlert },
];

export default function PostActions({ postId, stats }: PostActionsProps) {
  return (
    <ul className='flex flex-wrap items-start gap-2.5 sm:gap-5'>
      <li>
        <PostReactions postId={postId} stats={stats} />
      </li>
      {actions.map(({ id, label, Icon }) => (
        <li key={id}>
          <button type='button' className={buttonStyles}>
            <Icon size={24} className='shrink-0' aria-hidden='true' />
            {label}
          </button>
        </li>
      ))}
    </ul>
  );
}
