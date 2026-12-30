import type { AccountRestriction } from '../../api/generated';

export function restrictionTime(value?: string) {
  if (!value) return 'бессрочно';
  return (
    'до ' +
    new Date(value).toLocaleString('ru-RU', {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    })
  );
}

export function restrictionMessage(error: unknown): string | undefined {
  if (!error || typeof error !== 'object') return;
  const { kind, reason, expiresAt } = error as Partial<AccountRestriction>;
  if ((kind !== 'ban' && kind !== 'mute') || !reason) return;
  const text =
    kind === 'ban'
      ? 'Аккаунт заблокирован'
      : 'Публикация постов и комментариев ограничена';
  return text + ' ' + restrictionTime(expiresAt) + '. ' + reason;
}
