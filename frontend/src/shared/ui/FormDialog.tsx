'use client';

import { type ReactNode, useEffect, useId, useRef } from 'react';
import { LuX } from 'react-icons/lu';

export function FormDialog({
  title,
  busy,
  close,
  children,
}: {
  title: string;
  busy: boolean;
  close: () => void;
  children: ReactNode;
}) {
  const titleId = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const node = dialog.current!;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    node.showModal();
    node
      .querySelector<HTMLElement>(
        'input:not([type=hidden]),textarea,select,[data-cancel]',
      )
      ?.focus();
    return () => {
      node.close();
      document.body.style.overflow = overflow;
    };
  }, []);

  return (
    <dialog
      ref={dialog}
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) close();
      }}
      className='bg-dark-1b fixed inset-0 m-auto max-h-[90dvh] w-[calc(100%-1.5rem)] max-w-lg overflow-y-auto rounded-2xl border border-white/10 p-5 text-white shadow-2xl backdrop:bg-black/65 backdrop:backdrop-blur-sm sm:p-7'
    >
      <div className='mb-5 flex items-center justify-between gap-3'>
        <h2
          id={titleId}
          className='text-xl leading-tight font-bold sm:text-2xl'
        >
          {title}
        </h2>
        <button
          type='button'
          aria-label='Закрыть'
          className='grid size-9 shrink-0 place-items-center rounded-lg text-slate-400 hover:bg-white/5 hover:text-white'
          disabled={busy}
          onClick={close}
        >
          <LuX aria-hidden size={21} />
        </button>
      </div>
      {children}
    </dialog>
  );
}
