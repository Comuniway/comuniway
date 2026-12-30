import type { IconType } from 'react-icons';
import {
  LuArrowDown,
  LuArrowUp,
  LuBrainCircuit,
  LuCodeXml,
  LuCpu,
  LuFolder,
  LuGamepad2,
  LuLightbulb,
  LuLockKeyhole,
  LuMessagesSquare,
  LuPalette,
  LuPencil,
  LuShieldCheck,
  LuTrash2,
} from 'react-icons/lu';
import Link from 'next/link';

import type { Command, DialogAction } from './model';

import { categoryLabel, categoryRoute } from '@/entities/category';

import type { AdminCategory } from '@/shared/api/generated';
import { cn } from '@/shared/lib/classNames';
import { formatCount } from '@/shared/lib/helpers/formatCount';

const topics = new Map<string, [IconType, string]>([
  ['default', [LuMessagesSquare, 'bg-violet-400/10 text-violet-300']],
  ['Программирование', [LuCodeXml, 'bg-sky-400/10 text-sky-300']],
  ['Идеи и предложения', [LuLightbulb, 'bg-amber-400/10 text-amber-300']],
  ['Дизайн', [LuPalette, 'bg-pink-400/10 text-pink-300']],
  ['Железо и ПК', [LuCpu, 'bg-cyan-400/10 text-cyan-300']],
  [
    'Искусственный интеллект',
    [LuBrainCircuit, 'bg-indigo-400/10 text-indigo-300'],
  ],
  ['Безопасность', [LuShieldCheck, 'bg-emerald-400/10 text-emerald-300']],
  ['Развлечения', [LuGamepad2, 'bg-orange-400/10 text-orange-300']],
]);
const rowLayout =
  'grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 gap-y-3 px-4 sm:grid-cols-[minmax(0,1fr)_72px_100px_96px] sm:gap-x-5 sm:px-6 lg:grid-cols-[minmax(0,1fr)_120px_144px_112px] lg:px-7';

function Action({
  name,
  Icon,
  disabled,
  click,
  danger = false,
}: {
  name: string;
  Icon: IconType;
  disabled: boolean;
  click: () => void;
  danger?: boolean;
}) {
  return (
    <button
      type='button'
      title={name}
      aria-label={name}
      disabled={disabled}
      onClick={click}
      className={cn(
        'grid size-10 shrink-0 place-items-center rounded-lg text-slate-400 transition-colors disabled:cursor-not-allowed disabled:opacity-30',
        danger
          ? 'enabled:hover:bg-rose-400/10 enabled:hover:text-rose-300'
          : 'enabled:hover:bg-white/[0.07] enabled:hover:text-white',
      )}
    >
      <Icon aria-hidden size={18} />
    </button>
  );
}

type Props = {
  rows: AdminCategory[];
  busy: boolean;
  open: (action: DialogAction) => void;
  submit: (cmd: Command) => void;
};

export default function Categories({ rows, busy, open, submit }: Props) {
  function move(index: number, offset: 1 | -1) {
    const previous = rows.map((c) => c.id);
    const ids = [...previous];
    const other = index + offset;
    [ids[index], ids[other]] = [ids[other], ids[index]];
    submit({ kind: 'order', body: { previous, ids } });
  }
  return (
    <section aria-label='Разделы форума' aria-busy={busy}>
      <div className='bg-dark-1b overflow-hidden rounded-2xl border border-white/[0.08]'>
        <div
          aria-hidden
          className={cn(
            rowLayout,
            'hidden border-b border-white/[0.07] bg-white/[0.025] py-4 text-center text-sm font-medium text-slate-400 sm:grid',
          )}
        >
          <span className='text-left'>Раздел</span>
          <span>Посты</span>
          <span>Порядок</span>
          <span>Действия</span>
        </div>
        <ul className='divide-y divide-white/[0.07]'>
          {rows.map((row, index) => {
            const label = categoryLabel(row.name);
            const locked = row.id === 0;
            const [Icon, colors] = topics.get(row.name) ?? [
              LuFolder,
              'bg-violet-400/10 text-violet-300',
            ];
            const count = formatCount(row.postCount, 'пост', 'поста', 'постов');
            return (
              <li
                key={row.id}
                className={cn(
                  rowLayout,
                  'py-3.5 transition-colors hover:bg-white/[0.018] sm:min-h-20 sm:py-4',
                )}
              >
                <div className='col-span-2 flex min-w-0 items-center gap-3 sm:col-span-1 sm:gap-4'>
                  <div
                    className={cn(
                      'grid size-10 shrink-0 place-items-center rounded-xl sm:size-11',
                      colors,
                    )}
                  >
                    <Icon size={22} aria-hidden />
                  </div>
                  <div className='min-w-0'>
                    <Link
                      href={categoryRoute(row.name)}
                      className='hover:text-pink-d5 font-semibold wrap-anywhere'
                    >
                      {label}
                    </Link>
                    {row.description && (
                      <p className='mt-1 text-sm leading-5 wrap-anywhere whitespace-pre-line text-slate-400'>
                        {row.description}
                      </p>
                    )}
                    <p className='mt-1 text-xs text-slate-400 sm:hidden'>
                      {count}
                    </p>
                  </div>
                </div>
                <span
                  className='hidden text-center text-sm font-medium text-slate-300 tabular-nums sm:block'
                  aria-label={count}
                >
                  {row.postCount.toLocaleString('ru-RU')}
                </span>
                {locked ? (
                  <div className='col-span-2 flex items-center gap-2 pl-[52px] text-sm text-slate-400 sm:justify-end sm:pr-3 sm:pl-0'>
                    <LuLockKeyhole aria-hidden size={15} /> Основной раздел
                  </div>
                ) : (
                  <>
                    <div className='flex w-fit items-center divide-x divide-white/[0.07] rounded-xl border border-white/[0.09] sm:mx-auto'>
                      <Action
                        Icon={LuArrowUp}
                        name={'Переместить выше — ' + label}
                        disabled={busy || index === 1}
                        click={() => move(index, -1)}
                      />
                      <Action
                        Icon={LuArrowDown}
                        name={'Переместить ниже — ' + label}
                        disabled={busy || index === rows.length - 1}
                        click={() => move(index, 1)}
                      />
                    </div>
                    <div className='flex justify-end gap-2 sm:justify-center lg:gap-3'>
                      <Action
                        Icon={LuPencil}
                        name={'Изменить раздел — ' + label}
                        disabled={busy}
                        click={() => open({ kind: 'edit', category: row })}
                      />
                      <Action
                        Icon={LuTrash2}
                        danger
                        name={
                          row.postCount
                            ? 'Раздел содержит посты — ' + label
                            : 'Удалить раздел — ' + label
                        }
                        disabled={busy || row.postCount > 0}
                        click={() => open({ kind: 'delete', category: row })}
                      />
                    </div>
                  </>
                )}
              </li>
            );
          })}
        </ul>
      </div>
      <p className='mt-4 text-sm leading-6 text-slate-400'>
        Удалить можно только пустой раздел. Скрытые посты тоже учитываются.
      </p>
    </section>
  );
}
