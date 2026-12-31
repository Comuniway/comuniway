import { supportCategories, supportStatuses } from '@/entities/support';

import type { SupportTicket } from '@/shared/api/generated';
import { cn } from '@/shared/lib/classNames';

const shortDate = new Intl.DateTimeFormat('ru-RU', {
  year: 'numeric',
  month: 'short',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
});
export function TicketTime({ at }: { at: string }) {
  return (
    <time className='text-xs text-slate-400' dateTime={at}>
      {shortDate.format(new Date(at))}
    </time>
  );
}

const colors = {
  new: 'bg-sky-400/10 text-sky-200',
  working: 'bg-violet-400/10 text-violet-200',
  waiting: 'bg-amber-400/10 text-amber-200',
  resolved: 'bg-emerald-400/10 text-emerald-200',
  closed: 'bg-white/5 text-slate-300',
};

export function TicketInfo({ ticket }: { ticket: SupportTicket }) {
  return (
    <>
      <div className='flex flex-wrap items-center justify-between gap-3'>
        <span
          className={cn(
            'inline-flex items-center gap-2 rounded-full px-3 py-1 text-sm font-medium',
            colors[ticket.status],
          )}
        >
          <span aria-hidden className='size-1.5 rounded-full bg-current' />
          {ticket.status === 'waiting'
            ? 'Ждём вашего ответа'
            : supportStatuses[ticket.status]}
        </span>
        <TicketTime at={ticket.updatedAt} />
      </div>
      <div className='grid min-w-0 gap-1 wrap-anywhere'>
        <p className='text-sm text-slate-400'>
          №{ticket.id} · {supportCategories[ticket.category]}
          {ticket.target && ' · @' + ticket.target}
        </p>
        <h2 className='text-lg font-semibold group-hover:text-violet-300 md:text-xl'>
          {ticket.subject}
        </h2>
      </div>
    </>
  );
}
