import { useState } from 'react';
import { LuSearch } from 'react-icons/lu';
import Link from 'next/link';

import {
  siteHelpSuggest,
  type SitePublicDocument,
} from '@/shared/api/generated';
import { AppRouter } from '@/shared/config/app-router';

export default function SuggestedArticles({ subject }: { subject: string }) {
  const [items, setItems] = useState<SitePublicDocument[]>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  async function search() {
    if (busy) return;
    setBusy(true);
    setError(false);
    try {
      const result = await siteHelpSuggest({
        body: { text: subject },
        cache: 'no-store',
        throwOnError: true,
      });
      setItems(result.data.items);
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className='grid gap-2 rounded-xl border border-violet-300/20 bg-violet-400/5 p-4 text-sm'>
      {items ? (
        <div aria-live='polite'>
          {!items.length ? (
            <p>Подходящих статей пока нет.</p>
          ) : (
            <>
              <p className='mb-2 font-semibold'>Возможно, здесь есть ответ</p>
              <ul className='grid gap-2'>
                {items.map((item) => (
                  <li key={item.id}>
                    <Link
                      className='text-violet-200 underline underline-offset-4'
                      href={AppRouter.help + '?article=' + item.id}
                      target='_blank'
                      rel='noopener noreferrer'
                    >
                      {item.title}
                    </Link>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      ) : (
        <>
          <button
            type='button'
            className='flex min-h-9 w-fit items-center gap-2 font-semibold text-violet-200 hover:underline'
            onClick={search}
            disabled={busy}
          >
            <LuSearch aria-hidden />
            {busy ? 'Ищем статьи…' : 'Найти статьи по теме'}
          </button>
          <p className='text-slate-400'>
            Для поиска отправим только тему обращения.
          </p>
          {error && (
            <p role='alert'>
              Поиск временно недоступен. Вы можете отправить обращение.
            </p>
          )}
        </>
      )}
    </div>
  );
}
