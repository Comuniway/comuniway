import { type ReactNode, useEffect, useRef, useState } from 'react';
import { LuSearch, LuX } from 'react-icons/lu';

import AdminPager from './AdminPager';
import { errorCode, pageSize } from './model';
import { softButton } from './userModel';

import { Bone } from '@/shared/ui';

export function useListSearch(initial = '') {
  const [page, setPage] = useState(1);
  const [term, setTerm] = useState(initial);
  const [query, setQuery] = useState(initial.trim());
  const waiting = term.trim() !== query;
  useEffect(() => {
    if (!waiting) return;
    const handle = window.setTimeout(() => {
      setQuery(term.trim());
      setPage(1);
    }, 300);
    return () => window.clearTimeout(handle);
  }, [term, waiting]);
  return { page, setPage, term, setTerm, query, waiting };
}
type Search = ReturnType<typeof useListSearch>;
export function SearchBox({
  search,
  placeholder,
  label = placeholder,
}: {
  search: Search;
  placeholder: string;
  label?: string;
}) {
  const ref = useRef<HTMLInputElement>(null);
  return (
    <div className='bg-dark-1b flex min-h-12 min-w-0 flex-1 items-center gap-3 rounded-xl border border-white/10 pr-1 pl-4 text-slate-400 focus-within:border-violet-400'>
      <LuSearch aria-hidden size={18} />
      <input
        type='search'
        ref={ref}
        aria-label={label}
        title={label}
        placeholder={placeholder}
        maxLength={100}
        value={search.term}
        autoComplete='off'
        className='min-w-0 flex-1 text-base text-white outline-none placeholder:text-slate-400 [&::-webkit-search-cancel-button]:hidden'
        onChange={(event) => search.setTerm(event.target.value)}
      />
      {search.term && (
        <button
          aria-label='Очистить поиск'
          type='button'
          className='grid size-10 place-items-center'
          onClick={() => {
            search.setTerm('');
            ref.current?.focus();
          }}
        >
          <LuX size={18} aria-hidden />
        </button>
      )}
    </div>
  );
}

interface ListProps {
  search: Search;
  perPage?: number;
  total?: number;
  error: unknown;
  retry: () => void;
  children: ReactNode;
}
export function ListResults({
  search,
  perPage = pageSize,
  total,
  error,
  retry,
  children,
}: ListProps) {
  if (error)
    return (
      <div
        role='alert'
        className='bg-dark-1b grid justify-items-center gap-4 rounded-2xl p-8'
      >
        {errorCode(error) === 'admin_forbidden'
          ? 'Недостаточно прав.'
          : 'Не удалось загрузить список.'}
        <button type='button' className={softButton} onClick={retry}>
          Повторить
        </button>
      </div>
    );
  if (search.waiting || total === undefined)
    return (
      <div role='status' className='grid gap-3'>
        <span className='sr-only'>Загрузка списка…</span>
        <Bone className='h-32 rounded-2xl' />
        <Bone className='h-32 rounded-2xl' />
      </div>
    );
  const pages = Math.ceil(total / perPage);
  if (!total || search.page > pages)
    return (
      <div className='bg-dark-1b grid justify-items-center gap-3 rounded-2xl p-10 text-center'>
        <p role='status'>
          {search.page === 1
            ? 'Записей не найдено'
            : 'На этой странице больше нет записей'}
        </p>
        {search.page > 1 && (
          <button
            className={softButton}
            type='button'
            onClick={() => search.setPage(1)}
          >
            В начало списка
          </button>
        )}
      </div>
    );
  return (
    <>
      {children}
      <AdminPager
        page={search.page}
        pages={pages}
        navigate={(p) => {
          search.setPage(p);
          window.scrollTo({ top: 0, behavior: 'instant' });
        }}
      />
    </>
  );
}
