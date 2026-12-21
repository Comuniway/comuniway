import { ReactNode, Suspense } from 'react';

import { NotFoundResp } from './NotFoundRespl';
import { PostsHeader } from './PostsHeader';
import { PostsList } from './PostsList';
import { PostsHeaderSkeleton, PostsListSkeleton } from './PostsSkeleton';

import { FilterByTag } from '@/features/filter-by-tag';
import { PostsFiltration } from '@/features/posts-filtration';

import { cn } from '@/shared/lib/classNames';
import { Bone, containerClassName } from '@/shared/ui';

interface LayoutProps {
  header: ReactNode;
  sidebar: ReactNode;
  children: ReactNode;
}

function PostsLayout({ header, sidebar, children }: LayoutProps) {
  return (
    <section
      className={`${containerClassName} grid grid-cols-1 gap-y-6 py-8 sm:gap-y-8 sm:py-12 xl:gap-y-12 xl:py-20`}
    >
      {header}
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
          {sidebar}
        </div>
        {children}
      </div>
    </section>
  );
}

export function PostsSectionSkeleton() {
  return (
    <PostsLayout
      header={<PostsHeaderSkeleton />}
      sidebar={<Bone className='h-14 w-full rounded-[1.25rem] xl:h-80' />}
    >
      <PostsListSkeleton />
    </PostsLayout>
  );
}

export interface PostScope {
  favorites?: boolean;
  authorId?: number;
  guides?: boolean;
}
export function PostsSection(scope: PostScope) {
  const { favorites = false } = scope;
  return (
    <Suspense fallback={<PostsSectionSkeleton />}>
      <PostsLayout
        header={<PostsHeader {...scope} />}
        sidebar={
          <>
            {!favorites && <PostsFiltration />}
            <FilterByTag {...scope} />
            {!favorites && <NotFoundResp className='hidden xl:flex' />}
          </>
        }
      >
        <PostsList {...scope} />
      </PostsLayout>
    </Suspense>
  );
}
