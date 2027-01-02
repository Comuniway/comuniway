import {
  type QueryClient,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';

import { useViewerId } from '@/entities/session';

import {
  type AdminCategory,
  adminCategoryCreate,
  adminCategoryDelete,
  type AdminCategoryInput,
  adminCategoryOrder,
  adminCategoryUpdate,
  type AdminOrder,
  adminOverviewGet,
  type AdminReport,
  adminReportDecide,
  adminReportRestore,
  adminReportsList,
  type AdminReportsListData,
  type AdminSanction,
} from '@/shared/api/generated';
import { userMeQueryKey } from '@/shared/api/generated/@tanstack/react-query.gen';

export type SupportTab =
  | 'support'
  | 'supportMine'
  | 'supportTemplates'
  | 'supportStats';
export type SiteTab =
  | 'siteSettings'
  | 'siteAnnouncements'
  | 'sitePages'
  | 'siteHelp'
  | 'siteFeatures';
export type Tab =
  | SiteTab
  | SupportTab
  | 'dashboard'
  | 'statistics'
  | 'desk'
  | 'team'
  | 'roles'
  | 'escalations'
  | 'alerts'
  | 'categories'
  | 'users'
  | 'posts'
  | 'media'
  | 'journal'
  | 'security'
  | 'automod'
  | 'appeals'
  | AdminReportsListData['query']['queue'];
export type ReportQueue = AdminReportsListData['query']['queue'];
export function isReportQueue(tab: Tab): tab is ReportQueue {
  return tab === 'pending' || tab === 'hidden' || tab === 'history';
}
export type DialogAction =
  | { kind: 'create' }
  | { kind: 'edit' | 'delete'; category: AdminCategory }
  | { kind: 'hide' | 'dismiss' | 'restore' | 'resolve'; report: AdminReport };
export type Command =
  | { kind: 'create'; body: AdminCategoryInput }
  | { kind: 'edit'; category: AdminCategory; body: AdminCategoryInput }
  | { kind: 'delete'; category: AdminCategory }
  | { kind: 'order'; body: AdminOrder }
  | {
      kind: 'hide' | 'dismiss' | 'restore' | 'resolve';
      reportId: number;
      note: string;
      publicReason?: string;
      sanction?: AdminSanction;
      takePassword?: () => string;
    };

export const pageSize = 10;

export function reportLabel(report: AdminReport) {
  if (report.reporter) return 'Жалоба №' + report.id;
  return report.batchId
    ? 'Операция №' + report.batchId
    : 'Решение №' + (report.decisionId ?? report.id);
}

export const successText: Record<Command['kind'], string> = {
  create: 'Раздел создан',
  edit: 'Изменения сохранены',
  delete: 'Раздел удалён',
  order: 'Порядок разделов сохранён',
  hide: 'Материал скрыт. Связанные жалобы закрыты.',
  resolve: 'Жалоба подтверждена',
  dismiss: 'Жалоба отклонена',
  restore: 'Решение о скрытии отменено',
};

const reasons: Record<string, string> = {
  template_name_taken: 'Шаблон с таким названием уже есть.',
  appeal_duration_invalid:
    'Укажите срок меньше оставшегося. Если ограничение уже снято, обновите список.',
  category_name_taken: 'Такое название уже занято. Выберите другое.',
  category_not_empty:
    'В разделе есть посты. Удалять можно только пустые разделы.',
  default_category_protected: 'Общее обсуждение защищено от изменений.',
  admin_batch_too_large:
    'Найдено больше 100 записей. Сократите период или выберите записи вручную.',
  admin_batch_empty: 'Для этой операции нет подходящих записей.',
  admin_state_changed:
    'Данные уже изменились. Проверьте обновлённый список и повторите действие.',
  invalid_admin_input: 'Проверьте заполнение полей и повторите попытку.',
  admin_forbidden: 'Недостаточно прав для управления форумом.',
  admin_self_action:
    'Нельзя изменить собственную учётную запись в этой панели.',
  admin_protected_account:
    'Управление главными администраторами через панель запрещено.',
  admin_independent_review:
    'Это ваше решение. Передайте апелляцию другому сотруднику с правом пересмотра.',
  staff_mfa_required:
    'Для выдачи или расширения прав сотруднику необходимо подключить 2FA в настройках профиля.',
  admin_wrong_password: 'Неверный пароль администратора.',
  admin_user_not_found: 'Пользователь не найден.',
  admin_restricted_role: 'Снимите ограничения перед назначением модератора.',
};

// Only transient read failures may leave an already mounted editor visible.
// An expired session or revoked permission must still replace the editor.
export class TemporaryAdminError extends Error {}

export function readAdminData<T>({
  data,
  error,
  response,
}: {
  data?: T;
  error?: unknown;
  response?: Response;
}): T {
  if (data !== undefined) return data;
  if (!response || response.status >= 500 || response.status === 429)
    throw new TemporaryAdminError('Не удалось обновить данные.', {
      cause: error,
    });
  throw error ?? new Error('Не удалось загрузить данные.');
}

export function errorCode(error: unknown) {
  return error &&
    typeof error === 'object' &&
    'message' in error &&
    typeof error.message === 'string'
    ? error.message
    : '';
}

export function saveError(error: unknown) {
  if (
    error &&
    typeof error === 'object' &&
    'code' in error &&
    error.code === 'RateLimited'
  )
    return 'Слишком много попыток. Повторите через минуту.';
  const code = errorCode(error);
  return Object.hasOwn(reasons, code)
    ? reasons[code]
    : 'Не удалось сохранить изменения. Проверьте соединение и повторите попытку.';
}

async function apply(command: Command) {
  const throwOnError = true;
  switch (command.kind) {
    case 'create':
      await adminCategoryCreate({ body: command.body, throwOnError });
      break;
    case 'order':
      await adminCategoryOrder({ body: command.body, throwOnError });
      break;
    case 'edit':
    case 'delete': {
      const options = {
        path: { categoryId: command.category.id },
        query: { revision: command.category.revision },
        throwOnError,
      };
      if (command.kind === 'edit')
        await adminCategoryUpdate({ ...options, body: command.body });
      else await adminCategoryDelete(options);
      break;
    }
    case 'hide':
    case 'resolve':
    case 'dismiss':
      await adminReportDecide({
        path: { reportId: command.reportId },
        body: {
          action: command.kind,
          note: command.note,
          publicReason: command.publicReason,
          sanction: command.sanction,
          password: command.takePassword?.(),
        },
        throwOnError,
      });
      break;
    case 'restore':
      await adminReportRestore({
        path: { reportId: command.reportId },
        body: { note: command.note },
        throwOnError,
      });
  }
}

// Include both the public lists and viewer-specific caches. Inactive post
// details must not flash the old article after it has been hidden.
const forumReads = new Set([
  'categoriesList',
  'postsList',
  'postGet',
  'forumOverview',
  'tagsList',
  'myPostStats',
  'myComments',
  'myNotifications',
  'myModeration',
  'unreadNotifications',
  'memberGet',
  'membersList',
]);

export function invalidateForum(client: QueryClient) {
  const affected = {
    predicate: ({ queryKey }: { queryKey: readonly unknown[] }) => {
      const first = queryKey[0];
      return (
        !!first &&
        typeof first === 'object' &&
        '_id' in first &&
        forumReads.has(String(first._id))
      );
    },
  };
  client.removeQueries({ ...affected, type: 'inactive' });
  void client.invalidateQueries(affected);
}

export function useAdminQueries() {
  const viewerId = useViewerId();
  const key = ['admin', viewerId] as const;
  const privateQuery = {
    meta: { viewerId },
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: 'always',
    refetchInterval: 60000,
  } as const;
  return { viewerId, key, privateQuery };
}

export function useAdmin(tab: Tab, page: number, sourceId?: number) {
  const { viewerId, key, privateQuery } = useAdminQueries();
  const client = useQueryClient();
  const overview = useQuery({
    ...privateQuery,
    queryKey: [...key, 'overview'],
    queryFn: async ({ signal }) =>
      readAdminData(
        await adminOverviewGet({
          signal,
          cache: 'no-store',
        }),
      ),
    enabled: !!viewerId,
  });
  const reports = useQuery({
    ...privateQuery,
    queryKey: [...key, tab, page, sourceId],
    enabled: !!viewerId && isReportQueue(tab) && overview.isSuccess,
    queryFn: async ({ signal }) => {
      if (!isReportQueue(tab)) throw new Error('Invalid queue');
      return (
        await adminReportsList({
          signal,
          cache: 'no-store',
          query: { queue: tab, page, limit: pageSize, sourceId },
          throwOnError: true,
        })
      ).data;
    },
  });
  const refresh = () => client.invalidateQueries({ queryKey: key });
  const save = useMutation({
    mutationFn: apply,
    retry: false,
    networkMode: 'always',
    gcTime: 0,
    onSuccess: async (_, action) => {
      if (action.kind !== 'dismiss') {
        invalidateForum(client);
      }
      await refresh();
    },
    onError: (error) => {
      const code = errorCode(error);
      if (code === 'admin_forbidden')
        void client.invalidateQueries({ queryKey: userMeQueryKey() });
      if (
        [
          'admin_state_changed',
          'category_not_empty',
          'category_name_taken',
        ].includes(code)
      )
        void refresh();
    },
  });
  const denied = [overview.error, reports.error, save.error].some(
    (e) => errorCode(e) === 'admin_forbidden',
  );
  return { overview, reports, refresh, save, denied };
}
