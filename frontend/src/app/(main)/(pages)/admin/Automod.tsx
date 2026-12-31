import { useState } from 'react';
import {
  LuChartNoAxesCombined,
  LuEye,
  LuLayers,
  LuListChecks,
  LuSlidersHorizontal,
  LuUndo2,
} from 'react-icons/lu';

import BatchDialog from './BatchDialog';
import BulkActions from './BulkActions';
import { type Notify } from './moderationModel';
import ModerationPolicy from './ModerationPolicy';
import ModerationStats from './ModerationStats';
import SignalQueue from './SignalQueue';
import { softButton } from './userModel';

import type { AdminBatchResult, AdminSelection } from '@/shared/api/generated';
import { cn } from '@/shared/lib/classNames';

const sections = [
  ['queue', 'На проверке', LuListChecks],
  ['rules', 'Фильтры', LuSlidersHorizontal],
  ['bulk', 'Массовые действия', LuLayers],
  ['stats', 'Статистика', LuChartNoAxesCombined],
] as const;
const done = {
  hide: 'Скрыто',
  restore: 'Восстановлено',
  dismiss: 'Отклонено жалоб',
};

export default function Automod({
  showAuthor,
  notify,
  sourceId,
}: {
  showAuthor: (id: number) => void;
  notify: Notify;
  sourceId?: number;
}) {
  const [section, setSection] = useState<(typeof sections)[number][0]>('queue');
  const [request, setRequest] = useState<AdminSelection | null>(null);
  const [last, setLast] = useState<{
    action: AdminSelection['action'];
    result: AdminBatchResult;
  } | null>(null);
  function finish(action: AdminSelection['action'], result: AdminBatchResult) {
    setRequest(null);
    setLast({ action, result });
    notify(done[action] + ' ' + result.count + '. Операция №' + result.batchId);
  }

  return (
    <section aria-label='Автомодерация' className='grid min-w-0 gap-5'>
      <div className='flex flex-col gap-2 rounded-2xl border border-violet-400/20 bg-violet-400/[0.07] px-4 py-4 sm:flex-row sm:items-center sm:gap-5 sm:px-6'>
        <h2 className='flex shrink-0 items-center gap-2 text-base font-semibold text-violet-200'>
          <LuEye aria-hidden size={20} />
          Только наблюдение
        </h2>
        <p className='text-sm leading-6 text-slate-300'>
          Фильтры отмечают совпадения. Публикации остаются видимыми. Скрыть
          материал или наказать автора может только администратор вручную.
        </p>
      </div>
      <nav
        aria-label='Разделы автомодерации'
        className='grid min-w-0 grid-cols-2 gap-1 rounded-2xl bg-white/[0.045] p-1 sm:flex sm:w-fit sm:flex-wrap'
      >
        {sections.map(([key, label, Icon]) => (
          <button
            type='button'
            key={key}
            aria-pressed={section === key}
            onClick={() => setSection(key)}
            className={cn(
              'inline-flex min-h-11 items-center justify-center gap-2 rounded-xl px-2 py-2 text-[13px] font-medium transition-colors sm:px-4 sm:text-sm',
              section === key
                ? 'bg-violet-500/25 text-violet-100'
                : 'text-slate-400 hover:text-white',
            )}
          >
            <Icon aria-hidden size={16} className='hidden shrink-0 sm:block' />
            {label}
          </button>
        ))}
      </nav>
      {last?.action === 'hide' && (
        <div className='flex flex-wrap items-center justify-between gap-3 text-sm text-slate-300'>
          <p>
            Скрыто записей в операции №{last.result.batchId} —{' '}
            {last.result.count}.
          </p>
          <button
            type='button'
            className={softButton}
            onClick={() =>
              setRequest({ action: 'restore', batchId: last.result.batchId })
            }
          >
            <LuUndo2 aria-hidden />
            Просмотреть восстановление
          </button>
        </div>
      )}
      {section === 'queue' ? (
        <SignalQueue
          sourceId={sourceId}
          showAuthor={showAuthor}
          preview={setRequest}
          notify={notify}
        />
      ) : section === 'rules' ? (
        <ModerationPolicy notify={notify} />
      ) : section === 'bulk' ? (
        <BulkActions key={last?.result.batchId} preview={setRequest} />
      ) : (
        <ModerationStats />
      )}
      {request && (
        <BatchDialog
          request={request}
          close={() => setRequest(null)}
          done={finish}
        />
      )}
    </section>
  );
}
