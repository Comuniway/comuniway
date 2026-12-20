import { NotFoundResp } from './NotFoundRespl';
import { PostsHeader } from './PostsHeader';
import { PostsList } from './PostsList';

import { FilterByTag } from '@/features/filter-by-tag';
import { PostsFiltration } from '@/features/posts-filtration';

import { cn } from '@/shared/lib/classNames';
import { containerClassName } from '@/shared/ui';

export function PostsSection({ favorites = false }: { favorites?: boolean }) {
  return (
    <section
      className={`${containerClassName} grid grid-cols-1 gap-y-6 py-8 sm:gap-y-8 sm:py-12 xl:gap-y-12 xl:py-20`}
    >
      <PostsHeader favorites={favorites} />
      <div
        className={cn(
          'flex min-w-0 flex-col-reverse gap-y-4',
          'xl:grid xl:grid-cols-[minmax(0,1fr)_17rem] xl:items-start xl:gap-x-5',
          '2xl:grid-cols-[minmax(0,1fr)_23.125rem]',
        )}
      >
        <div
          className={cn(
            'order-1 flex min-w-0 flex-col-reverse gap-y-4',
            'xl:order-2 xl:grid xl:grid-cols-1 xl:gap-y-5',
          )}
        >
          {!favorites && <PostsFiltration />}
          <FilterByTag favorites={favorites} />
          {!favorites && <NotFoundResp className='hidden xl:flex' />}
        </div>
        <PostsList favorites={favorites} />
      </div>
    </section>
  );
}
