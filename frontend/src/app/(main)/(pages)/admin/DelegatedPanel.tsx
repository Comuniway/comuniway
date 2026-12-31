import { useState } from 'react';
import { LuShieldCheck } from 'react-icons/lu';

import AdminDialog from './AdminDialog';
import Categories from './Categories';
import {
  type DialogAction,
  errorCode,
  saveError,
  successText,
  useAdmin,
} from './model';
import ModerationPolicy from './ModerationPolicy';
import Workspace from './Workspace';

import type { StaffAccess } from '@/shared/api/generated';
import { cn } from '@/shared/lib/classNames';
import { Bone, Button, Container } from '@/shared/ui';

function Sections({ notify }: { notify: (message: string) => void }) {
  const { overview, save } = useAdmin('categories', 1);
  const [action, setAction] = useState<DialogAction | null>(null);
  function open(next: DialogAction | null) {
    save.reset();
    setAction(next);
  }
  if (overview.isError)
    return (
      <p role='alert'>
        Нет доступа к разделам. Обновите страницу для проверки прав.
      </p>
    );
  if (!overview.data) return <Bone className='h-52 rounded-2xl' />;
  return (
    <div className='grid gap-4'>
      <div className='flex justify-end'>
        <Button
          disabled={save.isPending}
          onClick={() => open({ kind: 'create' })}
        >
          Создать раздел
        </Button>
      </div>
      <Categories
        rows={overview.data.categories}
        busy={save.isPending}
        open={open}
        submit={(cmd) =>
          save.mutate(cmd, { onSuccess: () => notify(successText[cmd.kind]) })
        }
      />
      {action ? (
        <AdminDialog
          action={action}
          busy={save.isPending}
          stale={errorCode(save.error) === 'admin_state_changed'}
          error={save.error ? saveError(save.error) : null}
          close={() => open(null)}
          submit={(cmd) =>
            save.mutate(cmd, {
              onSuccess: () => {
                open(null);
                notify(successText[cmd.kind]);
              },
            })
          }
        />
      ) : (
        save.error && <p role='alert'>{saveError(save.error)}</p>
      )}
    </div>
  );
}

export default function DelegatedPanel({ access }: { access: StaffAccess }) {
  const [tab, setTab] = useState('reports');
  const [notice, setNotice] = useState('');
  const global = (key: string) =>
    access.allCategories && access.permissions.includes(key);
  const pages = [
    ['reports', 'Мои обращения'],
    ...(global('categories') ? [['categories', 'Разделы']] : []),
    ...(global('filters') ? [['filters', 'Настройки фильтров']] : []),
  ];
  return (
    <Container className='mx-auto w-full max-w-[1160px] py-8 sm:py-12'>
      <div className='flex flex-wrap items-center gap-3'>
        <LuShieldCheck aria-hidden className='size-8 text-violet-300' />
        <h1 className='text-2xl font-bold sm:text-3xl'>Модерация форума</h1>
        <span className='rounded-lg bg-violet-500/15 px-3 py-1 text-sm text-violet-200'>
          {access.roleName}
        </span>
      </div>
      <p className='mt-2 mb-6 text-sm text-slate-400'>
        {access.allCategories ? 'Все разделы' : 'Только назначенные разделы'}
        {access.expiresAt &&
          ' · Доступ до ' + new Date(access.expiresAt).toLocaleString('ru-RU')}
      </p>
      {pages.length > 1 && (
        <nav
          aria-label='Модерация'
          className='mb-6 flex flex-wrap border-b border-white/10'
        >
          {pages.map(([id, label]) => (
            <button
              type='button'
              key={id}
              aria-pressed={tab === id}
              className={cn(
                'min-h-12 border-b-2 px-4',
                tab === id
                  ? 'border-violet-400 text-violet-200'
                  : 'border-transparent text-slate-400',
              )}
              onClick={() => {
                setNotice('');
                setTab(id);
              }}
            >
              {label}
            </button>
          ))}
        </nav>
      )}
      {notice && (
        <p role='status' className='mb-4 text-emerald-300'>
          {notice}
        </p>
      )}
      {tab === 'categories' && global('categories') ? (
        <Sections notify={setNotice} />
      ) : tab === 'filters' && global('filters') ? (
        <ModerationPolicy notify={setNotice} />
      ) : (
        <Workspace access={access} />
      )}
    </Container>
  );
}
