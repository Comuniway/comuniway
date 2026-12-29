import { cn } from '@/shared/lib/classNames';
import { Bone } from '@/shared/ui';

// Match the all-sections button and the two initial forum sections.
const categoryWidths = ['w-33 md:w-42', 'w-46 md:w-58', 'w-47 md:w-59'];
const titleWidths = ['w-4/5', 'w-3/5', 'w-5/6', 'w-2/3', 'w-3/4', 'w-1/2'];

export function CategoriesSkeleton() {
  return (
    <div
      role='status'
      aria-label='Загрузка разделов'
      aria-busy='true'
      className='flex flex-wrap gap-2 sm:gap-4'
    >
      {categoryWidths.map((width) => (
        <Bone key={width} className={cn('h-9.5 max-w-full md:h-13', width)} />
      ))}
    </div>
  );
}

export function PostsHeaderSkeleton() {
  return (
    <header className='grid gap-y-5 md:gap-y-7.5'>
      <div className='flex flex-col justify-between gap-y-3 xl:flex-row xl:items-center'>
        <div className='grid w-full max-w-130.5 gap-y-2 md:gap-y-3.25'>
          <Bone className='h-10 w-48 max-w-full md:h-12 md:w-64' />
          <Bone className='h-4 w-full md:h-5' />
          <Bone className='h-4 w-2/3 md:h-5' />
        </div>
        <Bone className='h-14 w-full max-w-120 xl:w-56' />
      </div>
      <Bone className='h-12.5 w-full max-w-3xl rounded-xl sm:h-13.5' />
      <CategoriesSkeleton />
    </header>
  );
}

export function PostsListSkeleton() {
  return (
    <div
      role='status'
      aria-label='Загрузка постов'
      aria-busy='true'
      className='border-gray-9e/10 bg-dark-1b/50 min-w-0 overflow-hidden rounded-[0.625rem] border py-1.25'
    >
      <div aria-hidden className='flex justify-between gap-5 px-2.5 py-6'>
        <Bone className='h-4 w-16 md:mr-auto' />
        <Bone className='hidden h-4 w-24 md:block' />
        <Bone className='hidden h-4 w-28 lg:block' />
        <Bone className='hidden h-4 w-20 lg:block' />
      </div>
      {titleWidths.map((width) => (
        <div
          key={width}
          aria-hidden
          className='border-gray-9e/10 flex items-start gap-4 border-t px-2.5 py-5 lg:items-center'
        >
          <Bone className='size-12.5 shrink-0 rounded-full' />
          <div className='grid min-w-0 flex-1 gap-y-2.5'>
            <Bone className={cn('h-5 max-w-80', width)} />
            <Bone className='h-5 w-28 max-w-full md:hidden' />
            <Bone className='h-4 w-3/5 max-w-48' />
            <Bone className='h-4 w-4/5 max-w-64 lg:hidden' />
            <div className='flex gap-2'>
              <Bone className='h-9 w-14' />
              <Bone className='size-9' />
            </div>
          </div>
          <Bone className='mx-auto hidden h-7 w-28 md:block' />
          <Bone className='mx-10 hidden h-4 w-6 lg:block' />
          <Bone className='mx-8 hidden h-4 w-6 lg:block' />
        </div>
      ))}
    </div>
  );
}
