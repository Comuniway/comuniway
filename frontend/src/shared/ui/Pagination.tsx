'use client';

import { LuChevronLeft, LuChevronRight } from 'react-icons/lu';

import { Button } from './Button';

const GAP = '…';

export const getPaginationRange = (currentPage: number, totalPages: number) => {
  if (totalPages <= 7) {
    return Array.from({ length: totalPages }, (_, i) => i + 1);
  }

  if (currentPage <= 3) return [1, 2, 3, 4, GAP, totalPages];
  if (currentPage >= totalPages - 2) {
    return [1, GAP, totalPages - 3, totalPages - 2, totalPages - 1, totalPages];
  }

  return [
    1,
    GAP,
    currentPage - 1,
    currentPage,
    currentPage + 1,
    GAP,
    totalPages,
  ];
};

interface PaginationProps {
  label?: string;
  totalPages: number;
  currentPage: number;
  onPageChange: (page: number) => void;
}

export function Pagination({
  label = 'Страницы постов',
  totalPages,
  currentPage,
  onPageChange,
}: PaginationProps) {
  if (totalPages <= 1) return null;

  const buttonClass =
    'min-w-9 w-auto px-1.5 text-base sm:min-w-10 sm:text-xl focus-visible:outline-2 focus-visible:outline-offset-2';

  return (
    <nav
      aria-label={label}
      className='flex flex-wrap items-center justify-center gap-1 py-6 select-none sm:gap-2'
    >
      <Button
        type='button'
        onClick={() => onPageChange(currentPage - 1)}
        aria-label='Предыдущая страница'
        title='Предыдущая страница'
        size='square'
        className={buttonClass}
        color='bordered'
        disabled={currentPage === 1}
      >
        <LuChevronLeft size={20} aria-hidden />
      </Button>
      {getPaginationRange(currentPage, totalPages).map((page, index) => {
        if (typeof page === 'string') {
          return (
            <span key={`gap-${index}`} aria-hidden className='px-0.5 sm:px-2'>
              {page}
            </span>
          );
        }
        const isCurrent = page === currentPage;
        return (
          <Button
            key={page}
            type='button'
            aria-label={`Страница ${page}`}
            aria-current={isCurrent ? 'page' : undefined}
            onClick={() => {
              if (!isCurrent) onPageChange(page);
            }}
            size='square'
            color={isCurrent ? 'purple' : 'bordered'}
            className={buttonClass}
          >
            {page}
          </Button>
        );
      })}
      <Button
        type='button'
        onClick={() => onPageChange(currentPage + 1)}
        aria-label='Следующая страница'
        title='Следующая страница'
        size='square'
        className={buttonClass}
        color='bordered'
        disabled={currentPage === totalPages}
      >
        <LuChevronRight size={20} aria-hidden />
      </Button>
    </nav>
  );
}
