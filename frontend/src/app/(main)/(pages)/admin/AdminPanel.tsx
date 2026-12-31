'use client';

import { Activity, useEffect, useState } from 'react';
import {
  LuArrowUpRight,
  LuBell,
  LuEyeOff,
  LuFiles,
  LuFlag,
  LuHistory,
  LuImages,
  LuKeyRound,
  LuLayers,
  LuLayoutDashboard,
  LuListChecks,
  LuPlus,
  LuRadar,
  LuRefreshCw,
  LuScale,
  LuScrollText,
  LuShieldCheck,
  LuUserCog,
  LuUsers,
} from 'react-icons/lu';

import AdminDialog from './AdminDialog';
import Alerts, { useAlerts } from './Alerts';
import Appeals from './Appeals';
import Automod from './Automod';
import Categories from './Categories';
import Dashboard from './Dashboard';
import DelegatedPanel from './DelegatedPanel';
import Desk, { type DeskFilter } from './Desk';
import Journal from './Journal';
import MediaLibrary from './MediaLibrary';
import {
  type Command,
  type DialogAction,
  errorCode,
  isReportQueue,
  pageSize,
  saveError,
  successText,
  type Tab,
  useAdmin,
} from './model';
import PostManager from './PostManager';
import Reports from './Reports';
import Staff from './Staff';
import Users from './Users';
import Workspace from './Workspace';

import { useAdminAccess } from '@/features/admin-access';

import type { StaffAccess } from '@/shared/api/generated';
import { AppRouter } from '@/shared/config/app-router';
import { cn } from '@/shared/lib/classNames';
import { Bone, Button, Container } from '@/shared/ui';

const tabs = [
  { id: 'dashboard', label: 'Обзор', Icon: LuLayoutDashboard },
  { id: 'desk', label: 'Очередь', Icon: LuListChecks },
  { id: 'categories', label: 'Разделы', Icon: LuLayers },
  { id: 'users', label: 'Пользователи', Icon: LuUsers },
  { id: 'posts', label: 'Посты', Icon: LuFiles },
  { id: 'media', label: 'Медиафайлы', Icon: LuImages },
  { id: 'pending', label: 'Жалобы', Icon: LuFlag },
  { id: 'appeals', label: 'Апелляции', Icon: LuScale },
  { id: 'hidden', label: 'Скрытые', Icon: LuEyeOff },
  { id: 'history', label: 'История жалоб', Icon: LuHistory },
  { id: 'automod', label: 'Автомодерация', Icon: LuRadar },
  { id: 'team', label: 'Команда', Icon: LuUserCog },
  { id: 'roles', label: 'Роли и права', Icon: LuKeyRound },
  { id: 'escalations', label: 'Переданные дела', Icon: LuArrowUpRight },
  { id: 'journal', label: 'Журнал', Icon: LuScrollText },
] as const;

function Loading() {
  return (
    <div role='status' className='bg-dark-1b grid gap-6 rounded-2xl p-6'>
      <span className='sr-only'>Загрузка данных…</span>
      {[1, 2, 3, 4].map((i) => (
        <Bone key={i} className='h-14 rounded-lg' />
      ))}
    </div>
  );
}

function LoadError({ retry }: { retry: () => void }) {
  return (
    <div className='bg-dark-1b flex flex-col items-center gap-5 rounded-2xl px-6 py-14 text-center'>
      <p role='alert'>Не удалось загрузить данные. Попробуйте ещё раз.</p>
      <Button color='bordered' onClick={retry}>
        Повторить
      </Button>
    </div>
  );
}

export default function AdminPanel() {
  const access = useAdminAccess();
  if (!access?.rank) return null;
  return access.rank === 4 ? (
    <FullPanel access={access} />
  ) : (
    <DelegatedPanel access={access} />
  );
}

function FullPanel({ access }: { access: StaffAccess }) {
  const [tab, setTab] = useState<Tab>('dashboard');
  const [deskFilter, setDeskFilter] = useState<DeskFilter>();
  const [focus, setFocus] = useState<{
    tab: 'pending' | 'automod' | 'appeals';
    id: number;
  }>();
  const [reportAuthor, setReportAuthor] = useState<{
    id: number;
    from: Tab;
  } | null>(null);
  const [page, setPage] = useState(1);
  const [dialog, setDialog] = useState<DialogAction | null>(null);
  const [notice, setNotice] = useState('');
  const sourceId = focus?.tab === tab ? focus.id : undefined;
  const { overview, reports, save, refresh, denied } = useAdmin(
    tab,
    page,
    sourceId,
  );
  const data = overview.data;
  const alerts = useAlerts(
    overview.isSuccess && !denied,
    tab === 'alerts' ? page : 1,
  );
  const busy = save.isPending;
  const refreshing = overview.isFetching || reports.isFetching;
  const current = reports.data;
  const showError = overview.isError || (isReportQueue(tab) && reports.isError);
  useEffect(() => {
    if (!notice) return;
    const id = window.setTimeout(() => setNotice(''), 4000);
    return () => window.clearTimeout(id);
  }, [notice]);

  function open(action: DialogAction | null) {
    save.reset();
    setNotice('');
    setDialog(action);
  }
  function navigate(next: Tab, initial?: DeskFilter) {
    open(null);
    setReportAuthor(null);
    setDeskFilter(initial);
    setFocus(undefined);
    setTab(next);
    setPage(1);
  }
  function submit(command: Command) {
    if (busy) return;
    setNotice('');
    save.mutate(command, {
      onSuccess: () => {
        setDialog(null);
        setNotice(
          successText[command.kind] +
            ('sanction' in command && command.sanction
              ? ' Решение по аккаунту сохранено.'
              : ''),
        );
        if (tab !== 'categories' && page > 1 && current?.items.length === 1)
          setPage(page - 1);
      },
    });
  }
  if (denied)
    return (
      <Container className='flex flex-col items-center gap-5 py-20 text-center'>
        <h1 className='text-3xl font-semibold'>Доступ ограничен</h1>
        <p role='alert'>У вас нет прав на управление форумом.</p>
        <Button href={AppRouter.main}>На главную</Button>
      </Container>
    );

  return (
    <Container className='mx-auto w-full max-w-[1440px] py-7 sm:py-11 lg:py-14'>
      <div className='mb-7 grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-2 sm:mb-9 sm:gap-3 md:flex'>
        <div className='flex min-w-0 flex-1 items-center gap-3 sm:gap-4'>
          <div className='bg-purple-67/20 text-pink-d5 hidden size-11 shrink-0 place-items-center rounded-2xl min-[460px]:grid sm:size-14'>
            <LuShieldCheck aria-hidden className='size-6 sm:size-8' />
          </div>
          <h1 className='text-xl leading-tight font-bold min-[390px]:text-2xl sm:text-3xl lg:text-4xl'>
            Управление форумом
          </h1>
        </div>
        <div className='contents'>
          <button
            type='button'
            aria-pressed={tab === 'alerts'}
            disabled={busy || !data}
            aria-label={
              'Уведомления администрации' +
              (alerts.data?.unread ? ' · новых ' + alerts.data.unread : '')
            }
            title='Уведомления администрации'
            onClick={() => navigate('alerts')}
            className={cn(
              'relative inline-flex min-h-11 items-center gap-1.5 rounded-xl border px-3 text-sm transition hover:text-white',
              tab === 'alerts'
                ? 'border-violet-400 bg-violet-500/15 text-violet-100'
                : 'bg-dark-1b border-white/10 text-slate-300',
            )}
          >
            <LuBell size={18} aria-hidden />
            <span className='hidden lg:inline'>Уведомления</span>
            {!!alerts.data?.unread && (
              <span className='absolute -top-2 -right-1 rounded-md bg-amber-200 px-1.5 py-0.5 text-xs font-semibold text-amber-950 sm:static sm:bg-amber-400/15 sm:text-amber-200'>
                {alerts.data.unread > 99 ? '99+' : alerts.data.unread}
              </span>
            )}
          </button>
          <button
            type='button'
            title='Обновить данные'
            aria-label='Обновить данные'
            disabled={busy || refreshing}
            onClick={() => {
              save.reset();
              void refresh();
            }}
            className='bg-dark-1b grid size-11 shrink-0 place-items-center rounded-xl border border-white/10 text-slate-300 transition-colors hover:border-white/30 hover:text-white disabled:opacity-60'
          >
            <LuRefreshCw
              size={18}
              aria-hidden
              className={cn(refreshing && 'motion-safe:animate-spin')}
            />
          </button>
          {tab === 'categories' && (
            <button
              type='button'
              onClick={() => open({ kind: 'create' })}
              className='bg-purple-67 col-span-full flex min-h-11 items-center justify-center gap-2 rounded-xl px-5 text-sm font-semibold text-white transition-colors hover:bg-violet-600 disabled:opacity-50'
              disabled={busy || !data || overview.isError}
            >
              <LuPlus size={19} aria-hidden />
              Создать раздел
            </button>
          )}
        </div>
      </div>
      <nav
        aria-label='Управление форумом'
        className='mb-5 grid grid-cols-2 gap-1 border-b border-white/10 min-[1150px]:grid-cols-5 sm:mb-7 sm:grid-cols-3 md:grid-cols-4 xl:gap-x-2'
      >
        {tabs.map(({ id, Icon, label }) => {
          const count =
            id === 'categories'
              ? data?.categories.length
              : id === 'automod'
                ? data?.automodPending
                : id === 'appeals'
                  ? data?.appealsPending
                  : id === 'team' ||
                      id === 'roles' ||
                      id === 'escalations' ||
                      id === 'posts' ||
                      id === 'journal' ||
                      id === 'media' ||
                      id === 'dashboard' ||
                      id === 'desk'
                    ? undefined
                    : data?.[id];
          const active = tab === id;
          return (
            <button
              key={id}
              type='button'
              aria-pressed={active}
              disabled={busy}
              onClick={() => navigate(id)}
              className={cn(
                'flex min-h-12 items-center justify-center gap-1 border-b-2 px-1 text-xs font-medium transition-colors min-[370px]:text-[13px] min-[1440px]:gap-2 min-[1440px]:text-base sm:gap-1.5 sm:text-sm',
                active
                  ? 'text-pink-d5 border-violet-500'
                  : 'border-transparent text-slate-400 hover:text-white',
              )}
            >
              <Icon
                size={18}
                aria-hidden
                className='hidden shrink-0 min-[450px]:block min-[1150px]:hidden min-[1340px]:block'
              />
              {label}
              {count !== undefined && (
                <span
                  title={String(count)}
                  className={cn(
                    'min-w-5 rounded-md px-1.5 py-0.5 text-xs font-semibold tabular-nums',
                    active
                      ? 'bg-violet-500/20 text-violet-200'
                      : (id === 'pending' ||
                            id === 'automod' ||
                            id === 'appeals') &&
                          count
                        ? 'bg-amber-400/15 text-amber-200'
                        : 'bg-white/[0.07] text-slate-300',
                  )}
                >
                  {count > 999 ? '999+' : count}
                </span>
              )}
            </button>
          );
        })}
      </nav>
      {data && !overview.isError && (tab === 'desk' || focus) && (
        <Activity mode={tab === 'desk' ? 'visible' : 'hidden'}>
          <Desk
            key={deskFilter?.caseKey ?? 'queue'}
            initial={deskFilter}
            categories={data.categories}
            notify={setNotice}
            openSource={(kind, id) => {
              const next =
                kind === 'report'
                  ? 'pending'
                  : kind === 'signal'
                    ? 'automod'
                    : 'appeals';
              setFocus({ tab: next, id });
              setTab(next);
              setPage(1);
              window.scrollTo({ top: 0, behavior: 'instant' });
            }}
          />
        </Activity>
      )}
      {sourceId && data && !overview.isError && (
        <div className='mb-5 flex flex-wrap items-center gap-3 text-sm text-slate-300'>
          <button
            type='button'
            className='min-h-11 rounded-xl border border-violet-400/40 px-4 text-violet-200 hover:bg-violet-500/10'
            onClick={() => navigate('desk', deskFilter)}
          >
            ← К очереди
          </button>
          <span>
            {tab === 'pending'
              ? 'Жалоба'
              : tab === 'appeals'
                ? 'Апелляция'
                : 'Сигнал'}{' '}
            №{sourceId}
          </span>
        </div>
      )}
      {showError ? (
        <LoadError retry={() => void refresh()} />
      ) : !data ? (
        <Loading />
      ) : tab === 'team' || tab === 'roles' ? (
        <Staff
          key={tab}
          view={tab}
          categories={data.categories}
          notify={setNotice}
        />
      ) : tab === 'escalations' ? (
        <Workspace access={access} />
      ) : tab === 'dashboard' ? (
        <Dashboard navigate={navigate} />
      ) : tab === 'alerts' ? (
        <Alerts
          feed={alerts}
          page={page}
          navigate={navigate}
          setPage={setPage}
          notify={setNotice}
        />
      ) : tab === 'desk' ? null : tab === 'categories' ? (
        <Categories
          rows={data.categories}
          busy={busy}
          open={open}
          submit={submit}
        />
      ) : tab === 'users' ? (
        <Users
          key={reportAuthor?.id ?? 'list'}
          initialUserId={reportAuthor?.id}
          returnLabel={
            reportAuthor?.from === 'automod'
              ? 'К автомодерации'
              : reportAuthor?.from === 'appeals'
                ? 'К апелляциям'
                : 'К жалобам'
          }
          returnToReports={
            reportAuthor
              ? () => {
                  setTab(reportAuthor.from);
                  setReportAuthor(null);
                }
              : undefined
          }
        />
      ) : tab === 'posts' ? (
        <PostManager categories={data.categories} />
      ) : tab === 'media' ? (
        <MediaLibrary notify={setNotice} />
      ) : tab === 'appeals' ? (
        <Appeals
          key={sourceId}
          sourceId={sourceId}
          notify={setNotice}
          showAuthor={(id) => {
            setReportAuthor({ id, from: 'appeals' });
            setTab('users');
            window.scrollTo({ top: 0, behavior: 'instant' });
          }}
        />
      ) : tab === 'automod' ? (
        <Automod
          key={sourceId}
          sourceId={sourceId}
          showAuthor={(id) => {
            setReportAuthor({ id, from: 'automod' });
            setTab('users');
            window.scrollTo({ top: 0, behavior: 'instant' });
          }}
          notify={setNotice}
        />
      ) : tab === 'journal' ? (
        <Journal />
      ) : !current ? (
        <Loading />
      ) : sourceId && !current.total ? (
        <p role='status' className='p-5 text-center text-slate-300'>
          Жалоба уже рассмотрена или недоступна.
        </p>
      ) : (
        <Reports
          tab={tab}
          showAuthor={(id) => {
            setReportAuthor({ id, from: tab });
            setTab('users');
            window.scrollTo({ top: 0, behavior: 'instant' });
          }}
          rows={current.items}
          page={page}
          pages={Math.max(1, Math.ceil(current.total / pageSize))}
          setPage={setPage}
          open={open}
        />
      )}
      {dialog && (
        <AdminDialog
          action={dialog}
          busy={busy}
          stale={errorCode(save.error) === 'admin_state_changed'}
          error={save.error ? saveError(save.error) : null}
          close={() => open(null)}
          submit={submit}
        />
      )}
      <div
        role='status'
        className={cn(
          'pointer-events-none fixed inset-x-3 bottom-5 z-50 mx-auto w-fit max-w-[94%] rounded-xl text-sm font-medium shadow-xl',
          notice &&
            'border border-emerald-300/25 bg-[#16312d] px-5 py-3 text-emerald-100',
        )}
      >
        {notice}
      </div>
      {!dialog && save.error && (
        <div
          role='alert'
          className='fixed inset-x-3 bottom-5 z-50 mx-auto flex w-fit items-center gap-4 rounded-xl border border-rose-300/20 bg-[#391e2b] px-5 py-3 text-sm text-rose-100'
        >
          {saveError(save.error)}{' '}
          <button
            type='button'
            onClick={() => save.reset()}
            className='underline'
          >
            Закрыть
          </button>
        </div>
      )}
    </Container>
  );
}
