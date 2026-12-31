import { useEffect, useState } from 'react';
import { LuCheck, LuSearch } from 'react-icons/lu';
import { useQuery } from '@tanstack/react-query';

import { supportField } from '@/entities/support';

import { membersList } from '@/shared/api/generated';
import { ProfileAvatar } from '@/shared/ui';

type Props = {
  viewerId: string;
  target: string;
  select: (username: string) => void;
};

export default function StaffSearch({ viewerId, target, select }: Props) {
  const [term, setTerm] = useState('');
  const [query, setQuery] = useState('');
  const name = term.trim().replace(/^@/, '');
  useEffect(() => {
    const timer = window.setTimeout(() => setQuery(name), 300);
    return () => window.clearTimeout(timer);
  }, [name]);
  const results = useQuery({
    queryKey: ['support', 'participants', viewerId, query],
    queryFn: async ({ signal }) =>
      (
        await membersList({
          query: { q: query, page: 1, limit: 8 },
          signal,
          cache: 'no-store',
          throwOnError: true,
        })
      ).data.members
        .map((member) => member.author)
        .filter((author) => String(author.id) !== viewerId),
    enabled: !!query && name === query && !target,
    retry: false,
    gcTime: 0,
    meta: { viewerId },
  });
  return (
    <div className='grid gap-2'>
      <label htmlFor='staff-name' className='font-medium'>
        Сотрудник
      </label>
      <p className='text-sm text-slate-400' id='staff-hint'>
        Найдите участника по имени или никнейму и выберите его из списка.
      </p>
      <div className='relative'>
        <LuSearch
          aria-hidden
          className='absolute top-1/2 left-4 -translate-y-1/2 text-slate-400'
        />
        <input
          id='staff-name'
          type='search'
          aria-describedby='staff-hint'
          required
          maxLength={64}
          autoComplete='off'
          placeholder='Имя или @никнейм'
          value={term}
          onChange={(event) => {
            setTerm(event.target.value);
            select('');
          }}
          className={supportField + ' mt-0 pl-10'}
        />
      </div>
      {target ? (
        <p
          role='status'
          className='flex items-center gap-2 text-sm text-emerald-300'
        >
          <LuCheck aria-hidden /> Выбран @{target}
        </p>
      ) : (
        name &&
        (name !== query || results.isPending ? (
          <p role='status'>Поиск…</p>
        ) : results.isError ? (
          <p role='alert'>
            Не удалось найти участников.{' '}
            <button
              type='button'
              className='text-violet-300 hover:underline'
              onClick={() => void results.refetch()}
            >
              Повторить
            </button>
          </p>
        ) : !results.data.length ? (
          <p role='status'>Участников с таким именем не найдено.</p>
        ) : (
          <ul
            aria-label='Найденные участники'
            className='max-h-64 overflow-auto rounded-xl border border-white/10'
          >
            {results.data.map((author) => (
              <li key={author.id}>
                <button
                  type='button'
                  className='flex w-full items-center gap-3 p-3 text-left hover:bg-white/5 focus-visible:bg-violet-500/10'
                  onClick={() => {
                    setTerm('@' + author.username);
                    select(author.username);
                  }}
                >
                  <ProfileAvatar
                    authorName={author.displayName || author.username}
                    avatarUrl={author.avatarUrl}
                    width={36}
                    height={36}
                    className='size-9 shrink-0'
                  />
                  <span className='min-w-0 wrap-anywhere'>
                    {author.displayName}{' '}
                    <span className='text-slate-400'>@{author.username}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        ))
      )}
    </div>
  );
}
