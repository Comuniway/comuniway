import { LuChevronLeft, LuChevronRight } from 'react-icons/lu';

import { cn } from '@/shared/lib/classNames';

const control =
  'inline-flex size-10 items-center justify-center rounded-lg border border-[#292d3f] bg-[#1f2434] text-[15px] font-semibold text-[#b7bbd0] transition-colors disabled:opacity-40 enabled:hover:bg-[#3b3951]';

export default function AdminPager({
  page,
  pages,
  navigate,
}: {
  page: number;
  pages: number;
  navigate: (page: number) => void;
}) {
  if (pages <= 1) return null;
  const start = Math.max(1, Math.min(pages - 2, page - 1));
  return (
    <nav
      aria-label='Страницы списка'
      className='mt-2 flex flex-wrap items-center justify-center gap-1.5 text-sm sm:justify-end'
    >
      <span
        aria-live='polite'
        className='mr-auto hidden text-[#a2a9c0] sm:block'
      >
        Страница {page} из {pages}
      </span>
      <button
        type='button'
        className={control}
        disabled={page <= 1}
        onClick={() => navigate(page - 1)}
        aria-label='Предыдущая страница'
      >
        <LuChevronLeft aria-hidden size={18} />
      </button>
      {Array.from({ length: Math.min(3, pages) }, (_, i) => start + i).map(
        (n) => (
          <button
            type='button'
            key={n}
            className={cn(
              control,
              n === page &&
                'bg-purple-86 enabled:hover:bg-purple-86 border-transparent text-white',
            )}
            onClick={() => navigate(n)}
            aria-label={'Страница ' + n}
            aria-current={page === n ? 'page' : undefined}
          >
            {n}
          </button>
        ),
      )}
      <button
        type='button'
        className={control}
        disabled={page >= pages}
        onClick={() => navigate(page + 1)}
        aria-label='Следующая страница'
      >
        <LuChevronRight aria-hidden size={18} />
      </button>
    </nav>
  );
}
