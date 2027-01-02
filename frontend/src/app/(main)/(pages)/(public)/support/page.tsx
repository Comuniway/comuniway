'use client';

import { type FormEvent, useRef, useState } from 'react';
import { LuHeadphones, LuMessagesSquare, LuSend } from 'react-icons/lu';
import Link from 'next/link';
import { useRouter } from 'next/navigation';

import StaffSearch from './StaffSearch';
import SuggestedArticles from './SuggestedArticles';

import { SupportImages } from '@/features/support-images';

import { useViewerId } from '@/entities/session';
import {
  supportCategories,
  supportError,
  supportField,
  supportTicketRoute,
} from '@/entities/support';

import { type SupportCategory, supportCreate } from '@/shared/api/generated';
import { moderationAvailable } from '@/shared/config/admin';
import { AppRouter } from '@/shared/config/app-router';
import { useSiteSettings } from '@/shared/config/site-settings';
import { Bone, Button, Container, Tile } from '@/shared/ui';

function TicketForm({ viewerId }: { viewerId: string }) {
  const router = useRouter();
  const [category, setCategory] = useState<SupportCategory>('technical');
  const [target, setTarget] = useState('');
  const [subject, setSubject] = useState('');
  const [images, setImages] = useState<number[]>([]);
  const [uploading, setUploading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const locked = useRef(false);
  const complaint = category === 'staff';

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (locked.current || uploading) return;
    const fields = new FormData(event.currentTarget);
    const subject = String(fields.get('subject') ?? '').trim();
    const body = String(fields.get('body') ?? '').trim();
    if (complaint && !target)
      return setError('Выберите сотрудника из списка участников.');
    if (Array.from(subject).length < 3)
      return setError('В теме должно быть не менее трёх символов.');
    if (!body) return setError('Напишите сообщение.');
    locked.current = true;
    setBusy(true);
    setError('');
    try {
      const { data } = await supportCreate({
        body: {
          category,
          subject,
          body,
          target: complaint ? target : undefined,
          imageIds: images,
        },
        throwOnError: true,
      });
      router.replace(supportTicketRoute(data.id));
    } catch (failure) {
      setError(supportError(failure, complaint));
      locked.current = false;
      setBusy(false);
    }
  }

  return (
    <div className='grid min-w-0 items-start gap-5 lg:grid-cols-[minmax(0,1fr)_18rem]'>
      <Tile size='xl'>
        <form onSubmit={submit} onChange={() => setError('')}>
          <fieldset disabled={busy} className='grid min-w-0 gap-5'>
            <legend className='sr-only'>Новое обращение</legend>
            <label className='font-medium'>
              Категория
              <select
                className={supportField + ' scheme-dark'}
                value={category}
                onChange={(event) => {
                  setCategory(event.target.value as SupportCategory);
                  setTarget('');
                }}
              >
                {Object.entries(supportCategories).map(([code, label]) => (
                  <option key={code} value={code}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            {complaint && (
              <StaffSearch
                viewerId={viewerId}
                target={target}
                select={setTarget}
              />
            )}
            <label className='font-medium'>
              Тема
              <input
                name='subject'
                value={subject}
                onChange={(event) => setSubject(event.target.value)}
                className={supportField}
                placeholder='Коротко опишите вопрос'
                minLength={3}
                maxLength={150}
                required
              />
            </label>
            {!complaint && subject.trim().length >= 3 && (
              <SuggestedArticles key={subject} subject={subject.trim()} />
            )}
            <label className='font-medium'>
              Сообщение
              <textarea
                name='body'
                className={supportField}
                rows={7}
                placeholder={
                  complaint
                    ? 'Укажите дату, детали ситуации и ссылку на публикацию, если она есть.'
                    : 'Расскажите, что произошло и какая помощь нужна.'
                }
                maxLength={4000}
                required
                aria-describedby='privacy-hint'
              />
            </label>
            <p className='-mt-3 text-sm text-slate-400' id='privacy-hint'>
              Не отправляйте пароли или коды подтверждения. Скройте личные
              данные на скриншотах.
            </p>
            <SupportImages
              ids={images}
              onChange={setImages}
              disabled={busy}
              onBusyChange={setUploading}
            />
            {error && (
              <p role='alert' className='text-rose-300'>
                {error}
              </p>
            )}
            <div className='flex flex-wrap justify-end gap-3'>
              <Button
                type='submit'
                color='purple'
                className='gap-2'
                disabled={busy || uploading}
              >
                <LuSend aria-hidden />
                {busy ? 'Отправка…' : 'Отправить обращение'}
              </Button>
            </div>
          </fieldset>
        </form>
      </Tile>
      <aside className='grid gap-5'>
        <Tile className='grid gap-3'>
          <LuMessagesSquare aria-hidden size={24} className='text-violet-300' />
          <h2 className='text-lg font-semibold'>Уже писали?</h2>
          <p className='text-sm leading-6 text-slate-300'>
            Продолжите переписку в том же обращении. О новом ответе сообщим в
            уведомлениях.
          </p>
          <Link
            className='text-violet-300 hover:underline'
            href={AppRouter.profile.support}
          >
            Мои обращения
          </Link>
        </Tile>
        <Tile className='grid gap-3'>
          <h2 className='text-lg font-semibold'>Оспорить решение</h2>
          <p className='text-sm leading-6 text-slate-300'>
            Если вы не согласны со скрытием публикации или ограничением
            аккаунта, подайте апелляцию из профиля.
          </p>
          <Link
            className='text-violet-300 hover:underline'
            href={AppRouter.profile.moderation}
          >
            Мои решения и апелляции
          </Link>
        </Tile>
      </aside>
    </div>
  );
}

export default function SupportPage() {
  const site = useSiteSettings();
  const viewerId = useViewerId();
  return (
    <Container className='mx-auto grid w-full max-w-5xl min-w-0 gap-7 py-10 md:py-14'>
      <div className='flex items-center gap-3'>
        <LuHeadphones aria-hidden className='size-8 shrink-0 text-violet-300' />
        <h1 className='text-3xl font-semibold sm:text-4xl'>Поддержка</h1>
      </div>
      {moderationAvailable() && (
        <Link
          className='w-fit text-violet-300 hover:underline'
          href={AppRouter.help}
        >
          База знаний
        </Link>
      )}
      {!moderationAvailable() ? (
        <p>Раздел пока недоступен.</p>
      ) : !site.support ? (
        <p>
          Приём обращений временно приостановлен. Вы можете посмотреть{' '}
          <Link className='text-violet-300' href={AppRouter.profile.support}>
            историю обращений
          </Link>{' '}
          или найти ответ в базе знаний.
        </p>
      ) : viewerId === undefined ? (
        <Bone className='h-60 rounded-2xl' />
      ) : !viewerId ? (
        <Tile className='grid justify-items-start gap-4'>
          <h2 className='text-xl font-semibold'>Написать в поддержку</h2>
          <p className='text-slate-300'>
            Войдите в аккаунт, чтобы задать вопрос и получать ответы в профиле.
          </p>
          <Button href={AppRouter.auth.login + '&from=support'} color='purple'>
            Войти
          </Button>
        </Tile>
      ) : (
        <TicketForm key={viewerId} viewerId={viewerId} />
      )}
    </Container>
  );
}
