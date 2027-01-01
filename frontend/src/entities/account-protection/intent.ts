import { authSecurityAuthorize } from '@/shared/api/generated';

export type ActionIntent = { summary: string; fingerprint: string };

export async function fingerprint(method: string, path: string, body: string) {
  const input = new TextEncoder().encode([method, path, body].join('\n'));
  const bytes = await crypto.subtle.digest('SHA-256', input);
  return Array.from(new Uint8Array(bytes), (v) =>
    v.toString(16).padStart(2, '0'),
  ).join('');
}

export async function permission(
  fingerprint: string,
  password: string,
  code: string,
) {
  const { data } = await authSecurityAuthorize({
    body: { fingerprint, password, code: code || undefined },
    throwOnError: true,
  });
  return data.token;
}

type Input = {
  action?: string;
  permanent?: boolean;
  newRole?: string;
  expectedRole?: string;
  sanction?: { permanent?: boolean; authorId?: number };
  userId?: number;
  roleId?: number;
  id?: number;
  name?: string;
  permissions?: string[];
  suspended?: boolean;
  allCategories?: boolean;
  categoryIds?: number[];
  remove?: boolean;
  expiresAt?: string;
  restoreRevision?: number;
  title?: string;
  key?: string;
  revision?: number;
  settings?: { maintenance?: boolean };
};

const roleNames: Record<string, string> = {
  member: 'Участник',
  superAdmin: 'Главный администратор',
  moderator: 'Модератор',
  rude: 'Ограниченная роль',
};
const roleName = (value?: string) =>
  value ? (roleNames[value] ?? value) : '—';
function summary(path: string, v: Input) {
  const user = path.match(/^\/api\/admin\/users\/(\d+)\/actions$/)?.[1];
  if (user) {
    if (v.action === 'role')
      return (
        'Смена роли пользователя №' +
        user +
        ' с ' +
        roleName(v.expectedRole) +
        ' на ' +
        roleName(v.newRole)
      );
    return v.permanent
      ? 'Бессрочная блокировка пользователя №' + user
      : 'window';
  }
  const report = path.match(/^\/api\/admin\/reports\/(\d+)\/decision$/)?.[1];
  if (report)
    return v.sanction?.permanent
      ? 'Бессрочная блокировка пользователя №' +
          v.sanction.authorId +
          ' по жалобе №' +
          report
      : undefined;
  switch (path) {
    case '/api/admin/staff/grants':
      if (v.roleId === 0) return 'Отзыв прав сотрудника №' + v.userId;
      return [
        (v.suspended ? 'Приостановка доступа' : 'Изменение прав') +
          ' сотрудника №' +
          v.userId,
        'роль №' + v.roleId,
        v.allCategories
          ? 'все разделы'
          : 'разделы ' + (v.categoryIds?.join(', ') || 'не выбраны'),
        v.expiresAt
          ? 'до ' + new Date(v.expiresAt).toLocaleString('ru-RU')
          : 'без срока',
      ].join(' · ');
    case '/api/admin/staff/roles':
      return (
        (v.remove ? 'Удаление роли ' : 'Изменение роли ') +
        (v.name || '№' + v.id) +
        (v.permissions?.length ? ' · ' + v.permissions.join(', ') : '')
      );
    case '/api/admin/automod/batch':
      return (
        'Групповое действие по проверенной выборке из предпросмотра' +
        (v.sanction?.permanent
          ? ' · бессрочная блокировка пользователя №' + v.sanction.authorId
          : '')
      );
    case '/api/admin/media/apply':
      return 'Применение проверенной операции с выбранными медиафайлами';
    case '/api/admin/automod':
      return 'Изменение правил наблюдения за публикациями';
    case '/api/admin/site/settings':
      return v.restoreRevision
        ? 'Возврат настроек сайта к версии №' + v.restoreRevision
        : 'Сохранение настроек сайта · версия №' +
            v.revision +
            (v.settings?.maintenance ? ' · включение технических работ' : '');
    case '/api/admin/site/documents':
      return 'Изменение документа сайта · ' + (v.title || v.key || '№' + v.id);
    case '/api/admin/site/announcements':
      return 'Изменение объявления · ' + (v.title || '№' + v.id);
    case '/api/admin/site/help/categories':
      return 'Изменение раздела справки · ' + (v.name || '№' + v.id);
  }
}

// Inspect the final Request. The server independently selects protected
// operations using the matched route and the decoded parameters.
export async function actionIntent(
  request: Request,
): Promise<ActionIntent | 'window' | undefined> {
  if (request.method === 'GET' || request.method === 'HEAD') return;
  const { pathname, search } = new URL(request.url);
  if (
    request.method === 'DELETE' &&
    /^\/api\/admin\/categories\/\d+$/.test(pathname)
  )
    return 'window';
  if (
    !/^\/api\/admin\/(staff\/|automod|media\/apply|site\/|users\/\d+\/actions|reports\/\d+\/decision)/.test(
      pathname,
    )
  )
    return;
  const raw = await request.clone().text();
  const input: Input = raw ? JSON.parse(raw) : {};
  const label = summary(pathname, input);
  if (!label) return undefined;
  if (label === 'window') return 'window';
  return {
    summary: label,
    fingerprint: await fingerprint(request.method, pathname + search, raw),
  };
}
