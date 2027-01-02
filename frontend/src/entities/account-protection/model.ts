'use client';
import { useQuery } from '@tanstack/react-query';

import { authSecurityGet } from '@/shared/api/generated';
import { moderationAvailable } from '@/shared/config/admin';

export const fieldClass =
  'mt-2 block w-full min-w-0 rounded-xl border border-white/15 bg-[#111420] px-4 py-3 text-base font-normal text-white outline-none focus:border-violet-400 focus:ring-2 focus:ring-violet-400/30';
export const mainAction =
  'min-h-11 rounded-xl bg-[#7134d7] px-5 py-3 font-semibold text-white hover:bg-violet-600 disabled:opacity-60';
export const minorAction =
  'min-h-11 rounded-xl border border-white/15 px-4 py-2 text-sm text-violet-200 hover:bg-white/10 disabled:opacity-60';
export const noticeKey = (id: string) => ['security-notice', id] as const;
export const timeLabel = (value: string) =>
  new Date(value).toLocaleString('ru-RU', {
    dateStyle: 'short',
    timeStyle: 'short',
  });
const kinds: Record<string, string> = {
  login: 'Успешный вход',
  key_added: 'Добавлен ключ доступа',
  key_revoked: 'Отозван ключ доступа',
  key_login: 'Вход с ключом доступа',
  key_action_authorized: 'Действие подтверждено ключом доступа',
  staff_factor_required: 'Для работы в команде подключите 2FA',
  incident_updated: 'Обновлена карточка инцидента',
  key_verified: 'Ключ доступа проверен',
  key_failed: 'Ошибка входа по ключу',
  invite_issued: 'Оператор выдал приглашение',
  rescue_issued: 'Оператор выдал код восстановления',
  rescue_started: 'Начато экстренное восстановление',
  rescue_completed: 'Экстренное восстановление завершено',
  action_authorized: 'Выдано разовое подтверждение',
  admin_denied: 'Отказ в доступе к операции',
  admin_action: 'Выполнено подтверждённое действие',
  factor_replaced: 'Приложение 2FA заменено',
  new_device: 'Вход с нового устройства',
  failed: 'Ошибка входа',
  factor_failed: 'Неудачное подтверждение',
  factor_enabled: 'Приложение 2FA подключено',
  factor_disabled: 'Приложение 2FA отключено',
  backup_used: 'Использован резервный код',
  codes_issued: 'Выпущены резервные коды',
  admin_confirmed: 'Доступ подтверждён',
  password_changed: 'Пароль изменён',
  password_recovered: 'Пароль восстановлен',
  email_changed: 'Адрес почты изменён',
  recovery_failed: 'Неудачное восстановление',
  logout_all: 'Завершены все сеансы',
  session_revoked: 'Сеанс завершён удалённо',
  forum_role: 'Роль на форуме',
  staff_grant: 'Назначение сотрудника',
  staff_role: 'Права роли',
  staff_scope: 'Доступ к разделу',
};
export const eventLabel = (kind: string) =>
  kinds[kind] ?? 'Событие безопасности';

export function useSecurityState(viewerId: string) {
  return useQuery({
    queryKey: ['account-security', viewerId],
    meta: { viewerId },
    enabled: !!viewerId && moderationAvailable(),
    gcTime: 0,
    retry: false,
    staleTime: 0,
    refetchOnWindowFocus: 'always',
    queryFn: async ({ signal }) =>
      (await authSecurityGet({ signal, cache: 'no-store', throwOnError: true }))
        .data,
  });
}
