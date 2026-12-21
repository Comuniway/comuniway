import type { UserCreateError } from '../../api/generated';

export const getErrorMessage = (error: UserCreateError): string => {
  if (!error || typeof error !== 'object')
    return 'Не удалось связаться с сервером. Попробуйте ещё раз.';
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
    if (error.message === 'Invalid new password')
      return 'Проверьте требования к новому паролю.';
    if (error.message === 'Invalid birth date')
      return 'Проверьте дату рождения.';
    if (error.message?.includes('incorrect login or password'))
      return 'Проверьте имя пользователя, почту и пароль.';
  }
  return 'Не удалось выполнить запрос. Попробуйте ещё раз.';
};
