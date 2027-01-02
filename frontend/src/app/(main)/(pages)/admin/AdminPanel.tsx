'use client';

import { Activity, useEffect, useState } from 'react';
import { LuPlus } from 'react-icons/lu';
import { useSearchParams } from 'next/navigation';

import AdminDialog from './AdminDialog';
import type { SearchTarget } from './AdminHeader';
import AdminShell, { hasSupport, isSupportTab } from './AdminSidebar';
import { AdminTitle } from './AdminTitle';
import Alerts, { useAlerts } from './Alerts';
import Appeals from './Appeals';
import Automod from './Automod';
import Categories from './Categories';
import Dashboard from './Dashboard';
import type { Period } from './DashboardPeriod';
import DelegatedPanel from './DelegatedPanel';
import Desk, { type DeskFilter } from './Desk';
import HomeDashboard from './HomeDashboard';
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
  TemporaryAdminError,
  useAdmin,
} from './model';
import PostManager from './PostManager';
import Reports from './Reports';
import SecurityCenter from './SecurityCenter';
import SiteAnnouncements from './SiteAnnouncements';
import SiteDocuments from './SiteDocuments';
import SiteSettingsPanel from './SiteSettingsPanel';
import Staff from './Staff';
import Support from './Support';
import Users from './Users';
import Workspace from './Workspace';

import { SecurityNotice } from '@/features/account-security/SecurityNotice';
import { useAdminAccess } from '@/features/admin-access';

import type { StaffAccess } from '@/shared/api/generated';
import { AppRouter } from '@/shared/config/app-router';
import { cn } from '@/shared/lib/classNames';
import { Bone, Button, Container } from '@/shared/ui';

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
  const search = useSearchParams();
  const ticketId = Number(search?.get('ticket'));
  const ticket =
    access &&
    hasSupport(access) &&
    Number.isSafeInteger(ticketId) &&
    ticketId > 0 &&
    ticketId <= 2147483647
      ? ticketId
      : undefined;
  if (!access?.rank) return null;
  return access.rank === 4 ? (
    <FullPanel key={ticket} access={access} ticket={ticket} />
  ) : (
    <DelegatedPanel key={ticket} access={access} ticket={ticket} />
  );
}

function FullPanel({
  access,
  ticket,
}: {
  access: StaffAccess;
  ticket?: number;
}) {
  const [tab, setTab] = useState<Tab>(ticket ? 'support' : 'dashboard');
  const [period, setPeriod] = useState<Period>('week');
  const [target, setTarget] = useState<SearchTarget>();
  const [newAnnouncement, setNewAnnouncement] = useState(false);
  const [initialTicket, setInitialTicket] = useState(ticket);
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
  const keepEditor =
    overview.isRefetchError &&
    overview.error instanceof TemporaryAdminError &&
    (tab === 'sitePages' ||
      tab === 'siteHelp' ||
      tab === 'siteSettings' ||
      tab === 'siteFeatures' ||
      isSupportTab(tab));
  const showError =
    (overview.isError && !keepEditor) ||
    (isReportQueue(tab) && reports.isError);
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
  const [serverFocus, setServerFocus] = useState(false);
  function navigate(next: Tab, initial?: DeskFilter) {
    setServerFocus(false);
    open(null);
    setReportAuthor(null);
    setTarget(undefined);
    setNewAnnouncement(false);
    document.documentElement.scrollTop = 0;
    setInitialTicket(undefined);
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
    <AdminShell
      tab={tab}
      access={access}
      overview={data}
      busy={busy}
      navigate={navigate}
      unread={alerts.data?.unread}
      refreshing={refreshing}
      refresh={() => {
        save.reset();
        void refresh();
      }}
      select={(result) => {
        navigate(result.kind === 'user' ? 'users' : 'posts');
        setTarget(result);
      }}
    >
      <div className='min-w-0'>
        <SecurityNotice />
        {tab === 'categories' && (
          <div className='mb-7'>
            <AdminTitle title='Разделы форума'>
              <button
                type='button'
                onClick={() => open({ kind: 'create' })}
                className='bg-purple-86 flex min-h-11 items-center gap-2 rounded-[10px] px-5 font-semibold hover:bg-violet-600 disabled:opacity-50'
                disabled={busy || !data || overview.isError}
              >
                <LuPlus size={19} aria-hidden />
                Создать раздел
              </button>
            </AdminTitle>
          </div>
        )}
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
        {keepEditor && (
          <p role='alert' className='mb-4 text-amber-200'>
            Не удалось обновить сводку.{' '}
            <button
              type='button'
              className='underline'
              onClick={() => void overview.refetch()}
            >
              Повторить
            </button>
          </p>
        )}
        {showError ? (
          <LoadError retry={() => void refresh()} />
        ) : !data ? (
          <Loading />
        ) : tab === 'siteSettings' || tab === 'siteFeatures' ? (
          <SiteSettingsPanel
            key={tab}
            features={tab === 'siteFeatures'}
            notify={setNotice}
          />
        ) : tab === 'siteAnnouncements' ? (
          <SiteAnnouncements create={newAnnouncement} notify={setNotice} />
        ) : tab === 'sitePages' || tab === 'siteHelp' ? (
          <SiteDocuments
            key={tab}
            help={tab === 'siteHelp'}
            notify={setNotice}
          />
        ) : isSupportTab(tab) ? (
          <Support
            key={tab}
            view={tab}
            initialTicket={initialTicket}
            access={access}
            notify={setNotice}
          />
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
          <HomeDashboard
            period={period}
            setPeriod={setPeriod}
            navigate={navigate}
            overview={data}
            createAnnouncement={() => {
              navigate('siteAnnouncements');
              setNewAnnouncement(true);
            }}
          />
        ) : tab === 'statistics' ? (
          <Dashboard
            initialServer={serverFocus}
            navigate={navigate}
            period={period}
            setPeriod={setPeriod}
          />
        ) : tab === 'alerts' ? (
          <Alerts
            onServer={() => {
              navigate('statistics');
              setServerFocus(true);
            }}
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
            key={
              reportAuthor?.id ?? (target?.kind === 'user' ? target.id : 'list')
            }
            initialUserId={
              reportAuthor?.id ??
              (target?.kind === 'user' ? target.id : undefined)
            }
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
          <PostManager
            key={target?.kind === 'post' ? target.query : 'default'}
            initialSearch={target?.kind === 'post' ? target.query : undefined}
            navigate={navigate}
            categories={data.categories}
          />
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
        ) : tab === 'security' ? (
          <SecurityCenter period={period} setPeriod={setPeriod} />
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
      </div>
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
    </AdminShell>
  );
}
