import type {
  AdminUser,
  AdminUserActionKind,
  AdminUserSearch,
  AssignableRole,
  UserRole,
} from '@/shared/api/generated';

export const roles: Record<UserRole, string> = {
  member: 'Участник',
  moderator: 'Модератор',
  superAdmin: 'Суперадмин',
  rude: 'Невоспитанный',
};

export const assignableRoles: AssignableRole[] = [
  'member',
  'moderator',
  'rude',
];
export const states: Record<NonNullable<AdminUserSearch['status']>, string> = {
  active: 'Без ограничений',
  mute: 'Мут',
  ban: 'Блокировка',
};

export const actionTitles: Record<AdminUserActionKind, string> = {
  warn: 'Предупреждение',
  mute: 'Мут',
  unmute: 'Мут снят',
  ban: 'Блокировка',
  unban: 'Блокировка снята',
  logout: 'Завершение сеансов',
  role: 'Изменение роли',
};

export const actionDone: Record<AdminUserActionKind, string> = {
  warn: 'Предупреждение отправлено',
  mute: 'Публикации ограничены',
  unmute: 'Мут снят',
  ban: 'Аккаунт заблокирован',
  unban: 'Аккаунт разблокирован',
  logout: 'Все сеансы завершены',
  role: 'Роль изменена',
};

export const selectStyle =
  'min-h-11 rounded-[10px] border border-[#363c52] bg-[#101421] px-3 text-sm text-white scheme-dark focus-visible:outline-2 focus-visible:outline-violet-400';
export const softButton =
  'inline-flex min-h-11 items-center justify-center gap-2 rounded-[10px] border border-[#363c52] bg-[#1f2434] px-4 py-2 text-sm font-semibold transition-colors enabled:hover:bg-white/[0.06] disabled:opacity-50';

const dates = new Intl.DateTimeFormat('ru-RU', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
});
export const accountDate = (date: string) => dates.format(new Date(date));

export type AccountDialog = { account: AdminUser; action: AdminUserActionKind };
