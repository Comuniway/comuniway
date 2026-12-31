import { useId, useState } from 'react';
import { type IconType } from 'react-icons';
import {
  LuArrowUpRight,
  LuBookOpen,
  LuChartNoAxesCombined,
  LuChevronDown,
  LuEyeOff,
  LuFiles,
  LuFlag,
  LuHeadphones,
  LuHistory,
  LuImages,
  LuInbox,
  LuKeyRound,
  LuLayers,
  LuLayoutDashboard,
  LuListChecks,
  LuMegaphone,
  LuMenu,
  LuMessageSquareText,
  LuPanelsTopLeft,
  LuRadar,
  LuScale,
  LuScrollText,
  LuSettings,
  LuShieldCheck,
  LuSlidersHorizontal,
  LuUserCog,
  LuUsers,
  LuX,
} from 'react-icons/lu';

import { type SupportTab, type Tab } from './model';

import type { AdminOverview, StaffAccess } from '@/shared/api/generated';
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

type Entry = { id: Tab; label: string; Icon: IconType; count?: number };
type Group = { title: string; items: Entry[]; collapsed?: boolean };
type Props = {
  tab: Tab;
  access: StaffAccess;
  overview?: AdminOverview;
  busy?: boolean;
  navigate: (tab: Tab) => void;
};

function sections({ access, overview: d }: Props): Group[] {
  const full = access.rank === 4;
  const global = (p: string) =>
    access.allCategories && access.permissions.includes(p);
  const groups: Group[] = [];
  const forum: Entry[] = [];
  if (full)
    forum.push({ id: 'dashboard', label: 'Обзор', Icon: LuLayoutDashboard });
  if (full || global('categories'))
    forum.push({
      id: 'categories',
      label: 'Разделы',
      Icon: LuLayers,
      count: d?.categories.length,
    });
  if (full)
    forum.push(
      { id: 'users', label: 'Пользователи', Icon: LuUsers, count: d?.users },
      { id: 'posts', label: 'Посты', Icon: LuFiles },
      { id: 'media', label: 'Медиафайлы', Icon: LuImages },
    );
  if (forum.length) groups.push({ title: 'Форум', items: forum });
  const moderation: Entry[] = [];
  if (full || access.permissions.includes('reports'))
    moderation.push({
      id: 'desk',
      label: full ? 'Очередь' : 'Очередь модерации',
      Icon: LuListChecks,
    });
  if (full)
    moderation.push(
      { id: 'escalations', label: 'Переданные дела', Icon: LuArrowUpRight },
      { id: 'pending', label: 'Жалобы', Icon: LuFlag, count: d?.pending },
      {
        id: 'appeals',
        label: 'Апелляции',
        Icon: LuScale,
        count: d?.appealsPending,
      },
      { id: 'hidden', label: 'Скрытые', Icon: LuEyeOff, count: d?.hidden },
      {
        id: 'history',
        label: 'История жалоб',
        Icon: LuHistory,
        count: d?.history,
      },
    );
  if (full || global('filters'))
    moderation.push({
      id: 'automod',
      label: full ? 'Автомодерация' : 'Настройки фильтров',
      Icon: LuRadar,
      count: d?.automodPending,
    });
  if (moderation.length) groups.push({ title: 'Модерация', items: moderation });
  if (hasSupport(access)) {
    const items: Entry[] = [
      { id: 'support', label: 'Все обращения', Icon: LuHeadphones },
      { id: 'supportMine', label: 'Мои обращения', Icon: LuInbox },
      {
        id: 'supportTemplates',
        label: 'Шаблоны ответов',
        Icon: LuMessageSquareText,
      },
    ];
    if (full)
      items.push({
        id: 'supportStats',
        label: 'Статистика поддержки',
        Icon: LuChartNoAxesCombined,
      });
    groups.push({ title: 'Поддержка', collapsed: full, items });
  }
  if (full)
    groups.push({
      title: 'Администрирование',
      items: [
        { id: 'team', label: 'Команда', Icon: LuUserCog },
        { id: 'roles', label: 'Роли и права', Icon: LuKeyRound },
        { id: 'journal', label: 'Журнал', Icon: LuScrollText },
      ],
    });
  if (full)
    groups.push({
      title: 'Управление сайтом',
      collapsed: true,
      items: [
        { id: 'siteSettings', label: 'Общие настройки', Icon: LuSettings },
        { id: 'siteAnnouncements', label: 'Объявления', Icon: LuMegaphone },
        { id: 'sitePages', label: 'Страницы', Icon: LuPanelsTopLeft },
        { id: 'siteHelp', label: 'База знаний', Icon: LuBookOpen },
        {
          id: 'siteFeatures',
          label: 'Функциональность',
          Icon: LuSlidersHorizontal,
        },
      ],
    });
  return groups;
}

function SidebarGroup({
  group,
  tab,
  navigate,
  busy,
}: { group: Group } & Pick<Props, 'tab' | 'navigate' | 'busy'>) {
  const id = useId();
  const [open, setOpen] = useState(
    !group.collapsed || group.items.some((item) => item.id === tab),
  );
  return (
    <div className='py-2'>
      <button
        type='button'
        className='flex min-h-10 w-full items-center justify-between gap-2 px-3 text-left text-xs font-semibold tracking-wider text-slate-400 uppercase hover:text-white'
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen(!open)}
      >
        {group.title}
        <LuChevronDown
          aria-hidden
          size={16}
          className={cn('transition-transform', !open && '-rotate-90')}
        />
      </button>
      <div id={id} hidden={!open}>
        {group.items.map(({ id: target, label, Icon, count }) => {
          const active = target === tab;
          return (
            <button
              type='button'
              key={target}
              disabled={busy}
              aria-pressed={active}
              onClick={() => navigate(target)}
              className={cn(
                'flex min-h-11 w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-sm font-medium disabled:opacity-60',
                active
                  ? 'bg-violet-500/20 text-violet-100 ring-1 ring-violet-400/30 ring-inset'
                  : 'text-slate-300 hover:bg-white/5 hover:text-white',
              )}
            >
              <Icon
                aria-hidden
                size={17}
                className={cn('shrink-0', active && 'text-violet-300')}
              />
              <span className='min-w-0 flex-1'>{label}</span>
              {count !== undefined && (
                <span
                  title={String(count)}
                  className={cn(
                    'min-w-5 rounded-md px-1.5 py-0.5 text-center text-xs font-semibold tabular-nums',
                    count && ['pending', 'appeals', 'automod'].includes(target)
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
      </div>
    </div>
  );
}

export default function AdminSidebar(props: Props) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const groups = sections(props);
  const current = groups
    .flatMap((g) => g.items)
    .find((item) => item.id === props.tab);
  const Icon = current?.Icon ?? LuShieldCheck;
  return (
    <aside className='min-w-0 self-start lg:sticky lg:top-24'>
      <button
        type='button'
        aria-label='Меню управления'
        aria-expanded={open}
        aria-controls={id}
        className='bg-dark-1b flex min-h-12 w-full items-center gap-3 rounded-xl border border-white/10 px-4 text-left text-sm font-semibold text-violet-100 lg:hidden'
        onClick={() => setOpen(!open)}
      >
        <Icon size={18} aria-hidden />
        <span className='flex-1'>{current?.label ?? 'Уведомления'}</span>
        {open ? (
          <LuX aria-hidden size={19} />
        ) : (
          <LuMenu aria-hidden size={19} />
        )}
      </button>
      <nav
        id={id}
        aria-label='Управление форумом'
        className={cn(
          'bg-dark-1b mt-2 divide-y divide-white/10 overflow-y-auto rounded-2xl border border-white/10 px-2.5 lg:mt-0 lg:block lg:max-h-[calc(100dvh-7rem)]',
          !open && 'hidden',
        )}
      >
        {groups.map((group) => (
          <SidebarGroup
            key={
              group.title + group.items.some((item) => item.id === props.tab)
            }
            group={group}
            tab={props.tab}
            busy={props.busy}
            navigate={(tab) => {
              props.navigate(tab);
              setOpen(false);
            }}
          />
        ))}
      </nav>
    </aside>
  );
}
