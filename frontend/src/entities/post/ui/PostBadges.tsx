import { LuLock, LuPin } from 'react-icons/lu';

interface PostBadgesProps {
  pinned?: boolean;
  locked?: boolean;
}
export function PostBadges({ pinned, locked }: PostBadgesProps) {
  if (!pinned && !locked) return null;
  return (
    <div className='flex flex-wrap items-center gap-2 text-xs font-medium'>
      {pinned && (
        <span className='inline-flex items-center gap-1 rounded-lg bg-violet-500/15 px-2 py-1 text-violet-200'>
          <LuPin aria-hidden />
          Закреплён
        </span>
      )}
      {locked && (
        <span className='inline-flex items-center gap-1 rounded-lg bg-amber-400/10 px-2 py-1 text-amber-200'>
          <LuLock aria-hidden />
          Обсуждение закрыто
        </span>
      )}
    </div>
  );
}
