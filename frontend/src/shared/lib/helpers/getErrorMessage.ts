import type { AccountRestriction, UserCreateError } from '../../api/generated';

import { restrictionMessage } from './accountRestriction';
import { securityMessage } from './securityMessage';

export const getErrorMessage = (
  error: UserCreateError | AccountRestriction,
): string => {
  if (!error || typeof error !== 'object')
    return 'Не удалось связаться с сервером. Попробуйте ещё раз.';
  if ('kind' in error) return restrictionMessage(error) ?? 'Доступ ограничен.';
  if (error.code === 'RateLimited') {
    return `Слишком много попыток. Повторите через ${error.retryAfter} сек.`;
  }
  if (error.code === 'ErrorNotUnique') {
    const name = error.data?.includes('name');
    const email = error.data?.includes('email');
    if (name && email) return 'Имя пользователя и почта уже заняты.';
    if (name) return 'Такое имя пользователя уже занято.';
    if (email) return 'На эту почту уже зарегистрирован аккаунт.';
  }
  if (error.code === 'ErrorStringMessage') {
    if (
      error.message === 'Invalid new password' ||
      error.message?.startsWith('mfa_') ||
      error.message === 'weak_password'
    )
      return securityMessage(error);
    if (error.message === 'Invalid birth date')
      return 'Проверьте дату рождения.';
    if (error.message?.includes('incorrect login or password'))
      return 'Проверьте имя пользователя, почту и пароль.';
  }
  return 'Не удалось выполнить запрос. Попробуйте ещё раз.';
};
