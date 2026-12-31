import { useState } from 'react';
import { LuShieldCheck } from 'react-icons/lu';

import AdminDialog from './AdminDialog';
import AdminSidebar, { isSupportTab } from './AdminSidebar';
import Categories from './Categories';
import {
  type DialogAction,
  errorCode,
  saveError,
  successText,
  type Tab,
  useAdmin,
} from './model';
import ModerationPolicy from './ModerationPolicy';
import Support from './Support';
import Workspace from './Workspace';

import type { StaffAccess } from '@/shared/api/generated';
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

export default function DelegatedPanel({
  access,
  ticket,
}: {
  access: StaffAccess;
  ticket?: number;
}) {
  const moderator = access.permissions.includes('reports');
  const [initialTicket, setInitialTicket] = useState(ticket);
  const [tab, setTab] = useState<Tab>(
    ticket || !moderator ? 'support' : 'desk',
  );
  const [notice, setNotice] = useState('');
  const global = (key: string) =>
    access.allCategories && access.permissions.includes(key);
  return (
    <Container className='mx-auto w-full max-w-[1480px] py-8 sm:py-12'>
      <div className='flex flex-wrap items-center gap-3'>
        <LuShieldCheck aria-hidden className='size-8 text-violet-300' />
        <h1 className='text-2xl font-bold sm:text-3xl'>
          {moderator ? 'Модерация форума' : 'Центр поддержки'}
        </h1>
        <span className='rounded-lg bg-violet-500/15 px-3 py-1 text-sm text-violet-200'>
          {access.roleName}
        </span>
      </div>
      <p className='mt-2 mb-6 text-sm text-slate-400'>
        {moderator
          ? access.allCategories
            ? 'Все разделы'
            : 'Только назначенные разделы'
          : 'Только назначенные категории обращений'}
        {access.expiresAt &&
          ' · Доступ до ' + new Date(access.expiresAt).toLocaleString('ru-RU')}
      </p>
      <div className='grid min-w-0 items-start gap-5 lg:grid-cols-[244px_minmax(0,1fr)] xl:gap-7'>
        <AdminSidebar
          tab={tab}
          access={access}
          navigate={(next) => {
            setNotice('');
            setInitialTicket(undefined);
            setTab(next);
          }}
        />
        <div className='min-w-0'>
          {notice && (
            <p role='status' className='mb-4 text-emerald-300'>
              {notice}
            </p>
          )}
          {isSupportTab(tab) ? (
            <Support
              key={tab}
              view={tab}
              access={access}
              notify={setNotice}
              initialTicket={initialTicket}
            />
          ) : tab === 'categories' && global('categories') ? (
            <Sections notify={setNotice} />
          ) : tab === 'automod' && global('filters') ? (
            <ModerationPolicy notify={setNotice} />
          ) : (
            moderator && <Workspace access={access} />
          )}
        </div>
      </div>
    </Container>
  );
}
