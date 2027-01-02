import { LiaProjectDiagramSolid } from 'react-icons/lia';
import {
  LuBell,
  LuBookmark,
  LuClipboardList,
  LuHeadphones,
  LuMessageSquare,
  LuScale,
} from 'react-icons/lu';

import { AppRouter } from '@/shared/config/app-router';
import { ListItemLinkWithIcon } from '@/shared/types/list-item-link.types';

export const profileChapters = [
  {
    id: 'review',
    icon: LiaProjectDiagramSolid,
    label: 'Обзор',
    href: AppRouter.profile.root,
  },
  {
    id: 'posts',
    icon: LuClipboardList,
    label: 'Мои посты',
    href: AppRouter.profile.posts,
  },
  {
    id: 'messages',
    icon: LuMessageSquare,
    label: 'Мои комментарии',
    href: AppRouter.profile.messages,
  },
  {
    id: 'favorites',
    icon: LuBookmark,
    label: 'Избранное',
    href: AppRouter.favorites,
  },
  {
    id: 'notifications',
    icon: LuBell,
    label: 'Уведомления',
    href: AppRouter.notification,
  },
  {
    id: 'moderation',
    icon: LuScale,
    label: 'Модерация',
    href: AppRouter.profile.moderation,
  },
  {
    id: 'support',
    icon: LuHeadphones,
    label: 'Мои обращения',
    href: AppRouter.profile.support,
  },
] as const satisfies ListItemLinkWithIcon[];
