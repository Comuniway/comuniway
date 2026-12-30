import { LuChevronLeft, LuChevronRight } from 'react-icons/lu';

const control =
  'inline-flex min-h-10 items-center justify-center gap-2 rounded-xl border border-white/10 px-4 py-2 text-sm font-medium transition-colors disabled:opacity-40 enabled:hover:bg-white/[0.06]';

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
  return (
    <nav
      aria-label='Страницы списка'
      className='mt-2 flex items-center justify-center gap-3 text-sm sm:gap-5'
    >
      <button
        type='button'
        className={control}
        disabled={page === 1}
        onClick={() => navigate(page - 1)}
        aria-label='Предыдущая страница'
      >
        <LuChevronLeft aria-hidden size={18} />
      </button>
      <span aria-live='polite'>
        Страница {page} из {pages}
      </span>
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
