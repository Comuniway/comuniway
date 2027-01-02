import { AppRouter } from '@/shared/config/app-router';
import { Button } from '@/shared/ui';

export function VerificationForm() {
  return (
    <div className='flex flex-col items-center gap-y-5 text-center'>
      <p className='text-gray-9e max-w-md'>
        Подтверждать почту пока не нужно. После регистрации можно сразу войти в
        аккаунт.
      </p>
      <Button href={AppRouter.auth.login}>Перейти ко входу</Button>
    </div>
  );
}
