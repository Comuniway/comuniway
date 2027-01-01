import { type ReactNode, useEffect, useId, useRef, useState } from 'react';
import { type IconType } from 'react-icons';
import {
  LuArrowLeft,
  LuArrowUpRight,
  LuBookOpen,
  LuChartColumn,
  LuChartNoAxesCombined,
  LuChevronDown,
  LuEyeOff,
  LuFlag,
  LuHeadphones,
  LuHistory,
  LuImages,
  LuInbox,
  LuLayers,
  LuLayoutDashboard,
  LuListChecks,
  LuMegaphone,
  LuMessageSquareText,
  LuMessagesSquare,
  LuPanelsTopLeft,
  LuRadar,
  LuScale,
  LuServer,
  LuSettings,
  LuShieldAlert,
  LuShieldCheck,
  LuSlidersHorizontal,
  LuUsers,
  LuX,
} from 'react-icons/lu';
import { MdMenuOpen } from 'react-icons/md';
import Image from 'next/image';

import AdminHeader, { type SearchTarget } from './AdminHeader';
import { AdminLink, EditorGuard, type ExitGuard } from './EditorExit';
import { type SupportTab, type Tab } from './model';

import type { AdminOverview, StaffAccess } from '@/shared/api/generated';
import { AppRouter } from '@/shared/config/app-router';
import { cn } from '@/shared/lib/classNames';

export function hasSupport(access: StaffAccess) {
  return (
    access.rank === 4 ||
    access.permissions.some((p) =>
      [
        'supportTechnical',
        'supportAccount',
        'supportIdea',
        'supportOther',
      ].includes(p),
    )
  );
}

export function isSupportTab(tab: Tab): tab is SupportTab {
  return (
    tab === 'support' ||
    tab === 'supportMine' ||
    tab === 'supportTemplates' ||
    tab === 'supportStats'
  );
}

type Entry = {
  id: Tab;
  label: string;
  Icon: IconType;
  count?: number;
  accessible?: string;
};
type Props = {
  tab: Tab;
  access: StaffAccess;
  overview?: AdminOverview;
  busy?: boolean;
  navigate: (tab: Tab) => void;
  unread?: number;
  refresh?: () => void;
  refreshing?: boolean;
  select?: (target: SearchTarget) => void;
  children: ReactNode;
};

const itemStyle =
  'flex w-full min-h-[46px] rounded-[10px] items-center gap-4 px-[13px] text-left text-[16px] leading-[26px] text-[#b7bbd0] font-medium hover:bg-white/5 transition-colors disabled:opacity-50 2xl:text-[17px]';
function Branch({
  label,
  Icon,
  children,
  active,
}: {
  label: string;
  Icon: IconType;
  children: ReactNode;
  active: boolean;
}) {
  const [expanded, setExpanded] = useState(active);
  const id = useId();
  return (
    <div>
      <button
        type='button'
        className={cn(itemStyle, active && 'text-[#c1a1ff]')}
        onClick={() => setExpanded(!expanded)}
        aria-expanded={expanded}
        aria-controls={id}
      >
        <Icon size={20} aria-hidden />
        {label}
        <LuChevronDown
          aria-hidden
          className={cn(
            'ml-auto transition-transform',
            expanded && 'rotate-180',
          )}
          size={16}
        />
      </button>
      <div id={id} hidden={!expanded}>
        <div className='mt-1 grid gap-1 border-l border-[#292d3f] pl-2'>
          {children}
        </div>
      </div>
    </div>
  );
}

function Navigation({ tab, access, overview, busy, navigate }: Props) {
  const full = access.rank === 4;
  const global = (p: string) =>
    access.allCategories && access.permissions.includes(p);
  const support: Entry[] = [
    { id: 'support', label: 'Все обращения', Icon: LuHeadphones },
    { id: 'supportMine', label: 'Мои обращения', Icon: LuInbox },
    {
      id: 'supportTemplates',
      label: 'Шаблоны ответов',
      Icon: LuMessageSquareText,
    },
  ];
  const moderation: Entry[] = [];
  if (full || access.permissions.includes('reports'))
    moderation.push({
      id: 'desk',
      label: full ? 'Очередь' : 'Очередь модерации',
      Icon: LuListChecks,
    });
  if (full) {
    support.push({
      id: 'supportStats',
      label: 'Статистика поддержки',
      Icon: LuChartNoAxesCombined,
    });
    moderation.push(
      { id: 'escalations', label: 'Переданные дела', Icon: LuArrowUpRight },
      {
        id: 'appeals',
        label: 'Апелляции',
        Icon: LuScale,
        count: overview?.appealsPending,
      },
      {
        id: 'hidden',
        label: 'Скрытые',
        Icon: LuEyeOff,
        count: overview?.hidden,
      },
      { id: 'history', label: 'История жалоб', Icon: LuHistory },
      { id: 'media', label: 'Медиафайлы', Icon: LuImages },
    );
  }
  if (full || global('filters'))
    moderation.push({
      id: 'automod',
      label: full ? 'Автомодерация' : 'Настройки фильтров',
      Icon: LuRadar,
      count: overview?.automodPending,
    });
  const site: Entry[] = [
    { id: 'siteSettings', label: 'Общие настройки', Icon: LuSettings },
    { id: 'siteAnnouncements', label: 'Объявления', Icon: LuMegaphone },
    { id: 'sitePages', label: 'Страницы', Icon: LuPanelsTopLeft },
    { id: 'siteHelp', label: 'База знаний', Icon: LuBookOpen },
    {
      id: 'siteFeatures',
      label: 'Функциональность',
      Icon: LuSlidersHorizontal,
    },
  ];
  function item({ id, label, Icon, count, accessible }: Entry) {
    const active = tab === id;
    return (
      <button
        key={id}
        aria-label={accessible}
        aria-pressed={active}
        disabled={busy}
        onClick={() => navigate(id)}
        type='button'
        className={cn(
          itemStyle,
          active &&
            'bg-purple-86 hover:bg-purple-86 font-semibold text-[#f8f9fe]',
        )}
      >
        <Icon aria-hidden size={21} className='shrink-0' />
        <span className='min-w-0 flex-1 wrap-anywhere'>{label}</span>
        {!!count && (
          <span
            className={cn(
              'min-w-8 rounded-lg px-1 text-center text-sm leading-7 font-semibold tabular-nums',
              active
                ? 'bg-black/20 text-white'
                : 'bg-[#c1a1ff]/10 text-[#c1a1ff]',
            )}
          >
            {count > 999 ? '999+' : count}
          </span>
        )}
      </button>
    );
  }
  const group = (title: string, content: ReactNode) => (
    <section className='grid gap-3'>
      <h2 className='pl-2.5 text-[15px] leading-6 font-semibold text-[#a2a9c0]'>
        {title}
      </h2>
      <div className='grid gap-2.5'>{content}</div>
    </section>
  );
  const help = hasSupport(access) && (
    <Branch
      key={'support' + isSupportTab(tab)}
      label='Поддержка'
      Icon={LuHeadphones}
      active={isSupportTab(tab)}
    >
      {support.map(item)}
    </Branch>
  );
  const sections = item({
    id: 'categories',
    label: full ? 'Сообщества' : 'Разделы',
    Icon: LuMessagesSquare,
    accessible: full ? 'Разделы · Сообщества' : undefined,
  });
  if (!full)
    return (
      <>
        {group(
          'Управление',
          <>
            {global('categories') && sections}
            {moderation.map(item)}
            {help}
          </>,
        )}
      </>
    );
  const siteActive = site.some((e) => e.id === tab);
  const systemActive =
    moderation.some((e) => e.id === tab) || isSupportTab(tab);
  return (
    <>
      {group(
        'Основное',
        <>
          {item({ id: 'dashboard', label: 'Обзор', Icon: LuLayoutDashboard })}
          {item({
            id: 'statistics',
            label: 'Статистика',
            Icon: LuChartColumn,
            accessible: 'Статистика форума',
          })}
        </>,
      )}
      {group(
        'Сообщество',
        <>
          {item({ id: 'users', label: 'Пользователи', Icon: LuUsers })}
          {item({
            id: 'pending',
            label: 'Жалобы',
            Icon: LuFlag,
            count: overview?.pending,
          })}
          {item({
            id: 'posts',
            label: 'Контент',
            Icon: LuLayers,
            accessible: 'Контент · Посты',
          })}
          {sections}
        </>,
      )}
      {group(
        'Управление',
        <>
          {item({ id: 'team', label: 'Модераторы', Icon: LuUsers })}
          {item({ id: 'roles', label: 'Роли и права', Icon: LuShieldCheck })}
          {item({ id: 'security', label: 'Безопасность', Icon: LuShieldAlert })}
          {item({ id: 'journal', label: 'Журнал действий', Icon: LuHistory })}
          <Branch
            key={'site' + siteActive}
            label='Настройки'
            Icon={LuSettings}
            active={siteActive}
          >
            {site.map(item)}
          </Branch>
          <Branch
            key={'system' + systemActive}
            label='Система'
            Icon={LuServer}
            active={systemActive}
          >
            {help}
            {moderation.map(item)}
          </Branch>
        </>,
      )}
    </>
  );
}
export default function AdminShell(props: Props) {
  const [collapsed, setCollapsed] = useState(false);
  const [mobile, setMobile] = useState(false);
  const id = useId();
  const toggle = useRef<HTMLButtonElement>(null);
  const drawer = useRef<HTMLElement>(null);
  const close = () => {
    setMobile(false);
    requestAnimationFrame(() => toggle.current?.focus());
  };
  useEffect(() => {
    if (!mobile) return;
    drawer.current?.querySelector('button')?.focus();
    const mq = window.matchMedia?.('(min-width:1024px)');
    const reset = () => setMobile(false);
    mq?.addEventListener?.('change', reset);
    return () => mq?.removeEventListener?.('change', reset);
  }, [mobile]);
  const guard = useRef<ExitGuard>(null);
  function transition(to: () => void) {
    if (mobile) close();
    if (guard.current) guard.current(to);
    else to();
  }
  const navigate = (tab: Tab) => {
    if (tab === props.tab && guard.current) {
      if (mobile) close();
      return;
    }
    transition(() => props.navigate(tab));
  };
  return (
    <EditorGuard.Provider value={guard}>
      <div
        data-admin-shell=''
        className={cn(
          '[&_dialog_button.bg-purple-67]:bg-purple-86 min-h-dvh min-w-0 text-[#f8f9fe] lg:grid lg:items-start [&_dialog]:rounded-2xl [&_dialog]:border-[#292d3f] [&_dialog]:bg-[#151925] [&_dialog]:text-[#f8f9fe] [&_dialog_button]:rounded-[10px] [&_dialog_input]:border-[#363c52] [&_dialog_select]:border-[#363c52] [&_dialog_textarea]:border-[#363c52]',
          collapsed
            ? 'lg:grid-cols-[minmax(0,1fr)]'
            : 'lg:grid-cols-[270px_minmax(0,1fr)] 2xl:grid-cols-[321px_minmax(0,1fr)]',
        )}
      >
        {mobile && (
          <div
            className='fixed inset-0 z-40 bg-black/70 lg:hidden'
            aria-hidden
            onClick={close}
          />
        )}
        <aside
          id={id}
          ref={drawer}
          onKeyDown={(e) => {
            if (!mobile) return;
            if (e.key === 'Escape') close();
            if (e.key === 'Tab') {
              const controls = Array.from(
                e.currentTarget.querySelectorAll<HTMLElement>(
                  'a,button:enabled',
                ),
              ).filter((el) => el.offsetWidth > 0);
              const edge = e.shiftKey ? controls[0] : controls.at(-1);
              if (edge === document.activeElement) {
                e.preventDefault();
                (e.shiftKey ? controls.at(-1) : controls[0])?.focus();
              }
            }
          }}
          className={cn(
            'fixed inset-y-0 left-0 z-50 flex h-dvh w-[min(90vw,321px)] min-w-0 flex-col border-r border-[#292d3f] bg-[#121521] lg:sticky lg:top-0 lg:z-30 lg:w-full',
            !mobile && 'hidden',
            collapsed ? 'lg:hidden' : 'lg:flex',
          )}
        >
          <div className='relative flex h-[85px] shrink-0 flex-col items-center justify-center border-b border-[#9e9e9e]/10'>
            <AdminLink
              onClick={() => {
                if (mobile) close();
              }}
              href={AppRouter.main}
              className='flex items-center text-[32px] leading-[44px] font-bold 2xl:text-[36px]'
              aria-label='Comuniway'
            >
              <Image
                unoptimized
                src='/admin-symbol.png'
                alt=''
                width={40}
                height={40}
                className='-mr-[5px] size-10'
              />
              omuniway
            </AdminLink>
            <span className='text-purple-86 text-base leading-5 font-bold'>
              Админ-панель
            </span>
            <button
              type='button'
              className='absolute top-0 right-0 grid size-10 place-items-center lg:hidden'
              aria-label='Закрыть меню'
              onClick={close}
            >
              <LuX aria-hidden size={20} />
            </button>
          </div>
          <nav
            aria-label='Управление форумом'
            className='flex min-h-0 flex-1 [scrollbar-width:thin] flex-col gap-[43px] overflow-y-auto overscroll-contain px-4 py-9 2xl:px-5'
          >
            <Navigation {...props} navigate={navigate} />
          </nav>
          <div className='mx-7 shrink-0 border-t border-[#292d3f] py-3 min-[60rem]:py-[25px]'>
            <AdminLink
              onClick={() => {
                if (mobile) close();
              }}
              href={AppRouter.main}
              className='flex h-[46px] items-center gap-5 rounded-lg pl-2 text-[16px] font-medium text-[#b7bbd0] hover:text-white'
            >
              <LuArrowLeft size={18} aria-hidden />
              Вернуться на сайт
            </AdminLink>
          </div>
        </aside>
        <div className='min-w-0' inert={mobile || undefined}>
          <AdminHeader
            {...props}
            navigate={navigate}
            select={
              props.select
                ? (result) => transition(() => props.select?.(result))
                : undefined
            }
            menu={
              <button
                ref={toggle}
                type='button'
                aria-controls={id}
                aria-expanded={mobile}
                aria-label='Меню управления'
                className='grid size-10 shrink-0 place-items-center text-[#9e9e9e] hover:text-white lg:hidden'
                onClick={() => setMobile(true)}
              >
                <MdMenuOpen size={35} aria-hidden />
              </button>
            }
            desktopMenu={
              <button
                type='button'
                aria-label={collapsed ? 'Развернуть меню' : 'Свернуть меню'}
                aria-controls={id}
                aria-expanded={!collapsed}
                className='hidden size-10 shrink-0 place-items-center text-[#9e9e9e] hover:text-white lg:grid'
                onClick={() => setCollapsed(!collapsed)}
              >
                <MdMenuOpen
                  aria-hidden
                  size={35}
                  className={cn(collapsed && 'rotate-180')}
                />
              </button>
            }
          />
          <div
            className={cn(
              'min-w-0 px-3 pt-[21px] pb-10 sm:px-6 2xl:px-9',
              props.tab === 'dashboard' && '2xl:px-0',
            )}
          >
            {props.children}
          </div>
        </div>
      </div>
    </EditorGuard.Provider>
  );
}
