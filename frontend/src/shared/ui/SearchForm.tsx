'use client';

import { type FormEvent, useEffect, useRef } from 'react';
import { LuSearch, LuX } from 'react-icons/lu';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';

const limit = 100;

// Cap the work even for a long pasted value. for...of keeps surrogate pairs intact.
function clipQuery(value: string) {
  let end = 0;
  let count = 0;
  for (const point of value) {
    if (count === limit) return value.slice(0, end);
    end += point.length;
    count++;
  }
  return value;
}

function termOf(raw: string) {
  return clipQuery(raw.trim()).trimEnd();
}

function limitInput(input: HTMLInputElement) {
  const text = input.value.trimStart();
  const clipped = clipQuery(text);
  if (clipped.length < text.length) input.value = clipped;
}

export function searchTerm(params: Pick<URLSearchParams, 'get'>) {
  return termOf(params.get('q') ?? '') || undefined;
}

export function SearchForm({
  label,
  id,
  placeholder,
}: {
  label: string;
  id: string;
  placeholder: string;
}) {
  const params = useSearchParams();
  const pathname = usePathname();
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const value = searchTerm(params) ?? '';
  useEffect(() => {
    if (window.location.hash === '#' + id) input.current?.focus();
  }, [id]);
  function submit(raw: string) {
    const next = new URLSearchParams(params);
    const term = termOf(raw);
    if (input.current) input.current.value = term;
    if (term) next.set('q', term);
    else next.delete('q');
    next.delete('page');
    router.push(next.size ? `${pathname}?${next}` : pathname, {
      scroll: false,
    });
  }
  function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    submit(input.current?.value ?? '');
  }
  return (
    <form
      role='search'
      aria-label={label}
      onSubmit={search}
      className='border-gray-9e/20 bg-dark-1b/50 focus-within:border-purple-86 flex w-full max-w-3xl min-w-0 items-center gap-2 rounded-xl border p-1.5 pl-3'
    >
      <LuSearch className='text-gray-9e shrink-0' size={20} aria-hidden />
      <input
        key={value}
        ref={input}
        id={id}
        type='search'
        name='q'
        aria-label={label}
        placeholder={placeholder}
        autoComplete='off'
        onInput={(event) => {
          if (!(event.nativeEvent as InputEvent).isComposing)
            limitInput(event.currentTarget);
        }}
        onCompositionEnd={(event) => limitInput(event.currentTarget)}
        defaultValue={value}
        className='min-w-0 grow scroll-mt-24 bg-transparent py-2 text-sm outline-none sm:text-base'
      />
      {value && (
        <button
          type='button'
          aria-label='Сбросить поиск'
          className='text-gray-9e hover:text-light p-1'
          onClick={() => submit('')}
        >
          <LuX size={18} aria-hidden />
        </button>
      )}
      <button
        type='submit'
        className='bg-purple-67 hover:bg-purple-86 shrink-0 rounded-lg px-4 py-2 text-sm font-medium'
      >
        Найти
      </button>
    </form>
  );
}
