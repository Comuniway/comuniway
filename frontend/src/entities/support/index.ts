import type { SupportTicket } from '@/shared/api/generated';
import { AppRouter } from '@/shared/config/app-router';

export const supportCategories: Record<SupportTicket['category'], string> = {
  technical: 'Техническая проблема',
  account: 'Аккаунт и доступ',
  staff: 'Жалоба на сотрудника',
  idea: 'Идея или предложение',
  other: 'Другое',
};
export const supportStatuses: Record<SupportTicket['status'], string> = {
  new: 'Новое',
  working: 'В работе',
  waiting: 'Ждём ответа участника',
  resolved: 'Решено',
  closed: 'Закрыто',
};
export const supportPriorities: Record<SupportTicket['priority'], string> = {
  low: 'Низкий',
  normal: 'Обычный',
  high: 'Высокий',
  urgent: 'Срочный',
};

export const supportTicketRoute = (id: number) =>
  AppRouter.profile.support + '?ticket=' + id;

export function supportNotificationRoute(staff: boolean, excerpt = '') {
  // Only accept a ticket number from the server-generated summary.
  const id = Number(/№([1-9]\d{0,9})(?!\d)/.exec(excerpt)?.[1]);
  if (!id || id > 2147483647)
    return staff ? AppRouter.admin : AppRouter.profile.support;
  return staff ? AppRouter.admin + '?ticket=' + id : supportTicketRoute(id);
}

export const supportField =
  'bg-dark-0e border-gray-9e/30 focus:border-purple-86 mt-2 w-full min-w-0 rounded-xl border p-3 font-normal text-white outline-none focus:ring-2 focus:ring-violet-400/20';

export function supportError(failure: unknown, complaint = false) {
  const code =
    failure && typeof failure === 'object' && 'message' in failure
      ? failure.message
      : '';
  switch (code) {
    case 'admin_independent_review':
      return 'Сейчас нет независимого администратора для рассмотрения жалобы. Обращение не отправлено.';
    case 'admin_state_changed':
      return 'Обращение уже изменилось. Проверьте последние сообщения и повторите действие.';
    case 'admin_forbidden':
      return 'Нет доступа к этому обращению.';
    case 'invalid_session':
      return 'Сеанс истёк. Войдите в аккаунт ещё раз.';
    case 'invalid_admin_input':
      return complaint
        ? 'Проверьте выбранного сотрудника, текст и вложения.'
        : 'Проверьте текст и вложения.';
    default:
      return 'Не удалось сохранить изменения. Попробуйте ещё раз.';
  }
}
