import { useMutation, useQueryClient } from '@tanstack/react-query';

import { errorCode, invalidateForum, useAdminQueries } from './model';

import type {
  AdminForecast,
  AdminItem,
  AdminRuleCode,
  AdminSelection,
  AdminTarget,
} from '@/shared/api/generated';

export const ruleNames: Record<AdminRuleCode, string> = {
  postInterval: 'Интервал между постами',
  commentInterval: 'Интервал между комментариями',
  postsHour: 'Посты за час',
  reportsHour: 'Жалобы за час',
  duplicate: 'Повтор одного текста',
  newAccountLink: 'Ссылки от новых участников',
  phrase: 'Стоп-слова и фразы',
  blockedDomain: 'Запрещённые домены',
  suspiciousLink: 'Подозрительные ссылки',
};
export const forecasts: Record<AdminForecast, string> = {
  review: 'На проверку',
  warn: 'Предупредить',
  block: 'Заблокировать',
};
export const kinds: Record<AdminItem['kind'], string> = {
  post: 'Пост',
  comment: 'Комментарий',
  report: 'Жалоба',
};
export const actionLabels: Record<AdminSelection['action'], string> = {
  hide: 'Скрыть материалы',
  restore: 'Восстановить материалы',
  dismiss: 'Отклонить жалобы',
};
export const primaryButton =
  'bg-purple-67 inline-flex min-h-11 items-center justify-center gap-2 rounded-xl px-5 py-2 text-sm font-semibold text-white transition-colors enabled:hover:bg-violet-600 disabled:opacity-50';
export const card =
  'bg-dark-1b grid min-w-0 gap-4 rounded-2xl border border-white/[0.08] p-4 sm:p-6';
export const selectTarget = ({
  kind,
  id,
  revision,
}: AdminItem): AdminTarget => ({ kind, id, revision });
export type Notify = (message: string) => void;
export type PreviewAction = (request: AdminSelection) => void;

export function useModerationWrite<Payload, Result>(
  write: (body: Payload) => Promise<Result>,
  changeForum = false,
  refreshConflict = true,
) {
  const { key } = useAdminQueries();
  const client = useQueryClient();
  const refresh = () => client.invalidateQueries({ queryKey: key });
  return useMutation({
    mutationFn: write,
    retry: false,
    networkMode: 'always',
    gcTime: 0,
    onSuccess: async () => {
      if (changeForum) invalidateForum(client);
      await refresh();
    },
    onError: (e) => {
      if (
        errorCode(e) === 'admin_forbidden' ||
        (refreshConflict && errorCode(e) === 'admin_state_changed')
      )
        void refresh();
    },
  });
}
