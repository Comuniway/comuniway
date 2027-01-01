const messages: Record<string, string> = {
  admin_invitation_required: 'Требуется действующее приглашение оператора dev.',
  passkey_invalid:
    'Не удалось подтвердить ключ. Проверьте устройство или войдите с паролем и кодом.',
  action_proof_required:
    'Нужно новое разовое подтверждение. Проверьте параметры и повторите действие.',
  mfa_required: 'Введите код приложения или один резервный код.',
  mfa_invalid:
    'Этот код неверен или уже использован. Дождитесь следующего кода или введите резервный.',
  mfa_mandatory: 'Для доступа к админке подключите приложение-аутентификатор.',
  admin_reauth: 'Подтвердите доступ к панели заново.',
  admin_step_up: 'Подтвердите важные действия, затем повторите операцию.',
  enrollment_expired: 'Срок настройки истёк. Запросите новый QR-код.',
  recovery_invalid:
    'Не удалось подтвердить восстановление. Проверьте логин и коды.',
  weak_password:
    'Задайте другую, менее распространённую фразу от 15 до 128 символов.',
  repeat_email: 'Повторите новый адрес почты без изменений.',
  device_unavailable: 'Этот сеанс уже завершён или недоступен.',
  'Incorrect current password': 'Неверный текущий пароль.',
  'Name or email unavailable': 'Имя или адрес почты уже заняты.',
  'Invalid new password':
    'Используйте другую фразу от 15 до 128 символов. Избегайте популярных паролей.',
};
export const securityReason = (error: unknown) =>
  error &&
  typeof error === 'object' &&
  'message' in error &&
  typeof error.message === 'string'
    ? error.message
    : '';
export function securityMessage(error: unknown) {
  if (
    error &&
    typeof error === 'object' &&
    'retryAfter' in error &&
    typeof error.retryAfter === 'number'
  )
    return (
      'Слишком много попыток. Повторите через ' + error.retryAfter + ' сек.'
    );
  return (
    messages[securityReason(error)] ??
    'Не удалось выполнить действие. Проверьте подключение и повторите попытку.'
  );
}
