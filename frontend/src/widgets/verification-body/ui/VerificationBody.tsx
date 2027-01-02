import { VerificationForm } from '@/features/auth';

export const VerificationBody = () => (
  <section className='flex flex-col items-center gap-y-5 text-center'>
    <h1 className='text-2xl font-bold md:text-3xl'>Подтверждение почты</h1>
    <VerificationForm />
  </section>
);
