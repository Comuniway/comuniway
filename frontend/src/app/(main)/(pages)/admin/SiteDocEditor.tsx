import { type FormEvent, useDeferredValue, useRef, useState } from 'react';
import {
  LuArrowLeft,
  LuBold,
  LuCode,
  LuHeading2,
  LuItalic,
  LuLink,
  LuList,
  LuListOrdered,
  LuQuote,
} from 'react-icons/lu';

import { AdminModal, inputStyle } from './AdminModal';
import { errorCode, saveError } from './model';
import { card, type Notify, primaryButton } from './moderationModel';
import { accountDate, softButton } from './userModel';

import { DocumentContent, pageNames } from '@/entities/site-document';

import {
  adminSiteDocumentSave,
  type SiteDocumentChangeWritable,
  type SiteDocumentDetail,
  type SiteDocVersion,
  type SiteHelpCategory,
} from '@/shared/api/generated';
import { communityRules } from '@/shared/config/community-rules';

const formats = [
  [LuHeading2, 'Подзаголовок', '## ', '', 'Подзаголовок'],
  [LuBold, 'Полужирный', '**', '**', 'Текст'],
  [LuItalic, 'Курсив', '*', '*', 'Текст'],
  [LuList, 'Список', '- ', '', 'Пункт'],
  [LuListOrdered, 'Нумерованный список', '1. ', '', 'Пункт'],
  [LuQuote, 'Цитата', '> ', '', 'Цитата'],
  [LuCode, 'Код', '`', '`', 'Код'],
  [LuLink, 'Ссылка', '[', '](https://)', 'Текст ссылки'],
] as const;

function TextEditor({
  text,
  change,
}: {
  text: string;
  change: (value: string) => void;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  function format(prefix: string, suffix: string, placeholder: string) {
    const area = ref.current;
    if (!area) return;
    const { selectionStart: start, selectionEnd: end } = area;
    const selection = text.slice(start, end) || placeholder;
    const line = !suffix && start > 0 && text[start - 1] !== '\n' ? '\n' : '';
    const replacement =
      line +
      prefix +
      (suffix ? selection : selection.split('\n').join('\n' + prefix)) +
      suffix;
    const result = text.slice(0, start) + replacement + text.slice(end);
    if (result.length > 30000) return;
    change(result);
    area.focus();
    requestAnimationFrame(() => {
      const link = prefix === '[';
      const pos =
        start + line.length + prefix.length + (link ? selection.length + 2 : 0);
      area.setSelectionRange(pos, pos + (link ? 8 : selection.length));
    });
  }
  return (
    <div className='grid min-w-0 content-start gap-2'>
      <div
        role='group'
        aria-label='Форматирование'
        className='flex flex-wrap gap-1'
      >
        {formats.map(([Icon, label, prefix, suffix, placeholder]) => (
          <button
            type='button'
            key={label}
            aria-label={label}
            title={label}
            className='grid size-10 place-items-center rounded-lg border border-white/10 hover:bg-white/10'
            onClick={() => format(prefix, suffix, placeholder)}
          >
            <Icon aria-hidden size={18} />
          </button>
        ))}
      </div>
      <textarea
        aria-label='Текст документа'
        ref={ref}
        value={text}
        onChange={(event) => change(event.target.value)}
        maxLength={30000}
        rows={13}
        className={inputStyle + ' mt-0 leading-7'}
        placeholder='Введите текст. Выделите фрагмент для форматирования.'
      />
      <p className='text-right text-xs text-slate-400'>
        Markdown · {text.length} из 30 000
      </p>
    </div>
  );
}

const notices = {
  save: 'Черновик сохранён',
  publish: 'Версия опубликована',
  unpublish: 'Публикация снята',
  restore: 'Версия восстановлена в черновик',
};
type Review = {
  action: 'restore' | 'publish' | 'unpublish';
  version: SiteDocVersion;
};
const actions = {
  restore: 'Восстановить в черновик',
  publish: 'Опубликовать',
  unpublish: 'Снять с публикации',
};
interface Props {
  detail?: SiteDocumentDetail;
  categories: SiteHelpCategory[];
  sourceTicketId?: number;
  notify: Notify;
  saved: (detail: SiteDocumentDetail) => void;
  back: () => void;
}

export default function SiteDocEditor({
  detail,
  categories,
  sourceTicketId,
  notify,
  saved,
  back,
}: Props) {
  const doc = detail?.document;
  const versions = detail?.versions ?? [];
  const faq = !doc || doc.key === 'faq';
  const fromSupport = !!sourceTicketId || doc?.fromSupport;
  const published = versions.find(
    (version) => version.id === doc?.publishedVersionId,
  );
  const draft = versions.find((version) => version.id === doc?.draftVersionId);
  const current = draft ?? published ?? versions[0];
  const [title, setTitle] = useState(current?.title ?? doc?.title ?? '');
  const [body, setBody] = useState(
    current?.body ??
      (doc?.key === 'rules'
        ? communityRules.map((line) => '- ' + line).join('\n')
        : ''),
  );
  const [categoryId, setCategory] = useState(current?.categoryId ?? 0);
  const preview = useDeferredValue(body);
  const [review, setReview] = useState<Review>();
  const [historyId, setHistory] = useState<number>();
  const [discard, setDiscard] = useState(false);
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const [error, setError] = useState('');
  const history = versions.find((version) => version.id === historyId);
  const dirty = current
    ? title !== current.title ||
      body !== current.body ||
      (current.categoryId ?? 0) !== categoryId
    : !!body.trim() || title !== (doc?.title ?? '');
  const incomplete =
    title.trim().length < 2 || !body.trim() || (faq && !categoryId);
  function ask(action?: Review) {
    setReview(action);
    setError('');
  }
  async function change(
    input: Omit<SiteDocumentChangeWritable, 'id' | 'revision'>,
  ) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError('');
    try {
      const result = await adminSiteDocumentSave({
        body: { id: doc?.id ?? 0, revision: doc?.revision ?? 0, ...input },
        throwOnError: true,
      });
      saved(result.data);
      notify(
        sourceTicketId
          ? 'Черновик сохранён в базе знаний'
          : notices[input.action],
      );
    } catch (failure) {
      const code = errorCode(failure);
      setError(
        fromSupport && code === 'invalid_admin_input'
          ? 'Проверьте текст. Уберите данные автора, цитаты из обращения и ссылки на вложения.'
          : fromSupport && code === 'admin_state_changed'
            ? 'Обращение или статья изменились. Проверьте статус обращения и наличие статьи в базе знаний.'
            : saveError(failure),
      );
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }
  function confirm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!review) return;
    const { action, version } = review;
    const input = event.currentTarget.elements.namedItem('password');
    const password =
      input instanceof HTMLInputElement ? input.value : undefined;
    if (input instanceof HTMLInputElement) input.value = '';
    const privacyChecked =
      fromSupport && action === 'publish'
        ? new FormData(event.currentTarget).has('privacy')
        : undefined;
    if (privacyChecked === false || (action !== 'restore' && !password)) return;
    void change({ action, versionId: version.id, password, privacyChecked });
  }
  return (
    <section className='grid min-w-0 gap-4' aria-label='Редактор документа'>
      <div className='flex flex-wrap items-center justify-between gap-3'>
        <button
          type='button'
          className={softButton}
          disabled={busy}
          onClick={() => (dirty ? setDiscard(true) : back())}
        >
          <LuArrowLeft aria-hidden />
          {sourceTicketId ? 'К обращению' : 'К списку'}
        </button>
        <p className='text-sm text-slate-300'>
          {doc && doc.key !== 'faq' ? pageNames[doc.key] : 'Статья базы знаний'}{' '}
          · {published ? 'На сайте версия №' + published.id : 'Не опубликовано'}
        </p>
      </div>
      {fromSupport && (
        <p className='rounded-xl border border-amber-400/20 bg-amber-400/5 p-4 text-sm text-amber-100'>
          Сформулируйте общую инструкцию своими словами. Не указывайте имена,
          контакты, номера обращений, цитаты и ссылки на вложения.
        </p>
      )}
      <fieldset disabled={busy} className={card}>
        <label className='text-sm'>
          Заголовок
          <input
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            maxLength={150}
            className={inputStyle}
          />
        </label>
        {faq && (
          <label className='text-sm'>
            Категория статьи
            <select
              className={inputStyle}
              value={categoryId}
              onChange={(event) => setCategory(Number(event.target.value))}
            >
              <option value={0} disabled>
                Выберите категорию
              </option>
              {categories.map((category) => (
                <option key={category.id} value={category.id}>
                  {category.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <div className='grid min-w-0 gap-4 xl:grid-cols-2'>
          <TextEditor text={body} change={setBody} />
          <section aria-label='Предпросмотр' className='min-w-0'>
            <h2 className='mb-2 flex min-h-10 items-center text-sm font-semibold text-slate-300'>
              Предпросмотр
            </h2>
            <div className='max-h-[28rem] min-h-36 space-y-4 overflow-auto rounded-xl border border-white/10 p-4'>
              <h3 className='text-xl font-semibold wrap-anywhere'>{title}</h3>
              <DocumentContent text={preview} />
            </div>
          </section>
        </div>
        <div className='flex flex-wrap items-center gap-3'>
          <button
            type='button'
            className={primaryButton}
            disabled={incomplete || !dirty}
            onClick={() =>
              void change({
                action: 'save',
                title: title.trim(),
                body: body.trim(),
                categoryId: categoryId || undefined,
                sourceTicketId,
              })
            }
          >
            Сохранить черновик
          </button>
          {draft && (
            <button
              type='button'
              className={softButton}
              disabled={dirty}
              onClick={() => ask({ action: 'publish', version: draft })}
            >
              Опубликовать
            </button>
          )}
          {published && (
            <button
              type='button'
              className={softButton}
              disabled={dirty}
              onClick={() => ask({ action: 'unpublish', version: published })}
            >
              Снять с публикации
            </button>
          )}
        </div>
        <p className='text-sm text-slate-400'>
          {dirty
            ? 'Сохраните изменения в черновик перед публикацией.'
            : 'Публикуется только сохранённая версия.'}
        </p>
        {!review && error && (
          <p role='alert' className='text-rose-200'>
            {error}
          </p>
        )}
      </fieldset>
      {!!versions.length && (
        <details className={card}>
          <summary className='cursor-pointer font-semibold'>
            История версий ({versions.length})
          </summary>
          <div className='mt-4 grid min-w-0 gap-4'>
            <ul className='max-h-60 divide-y divide-white/10 overflow-auto'>
              {versions.map((version) => (
                <li key={version.id}>
                  <button
                    type='button'
                    className='grid w-full gap-1 rounded-xl p-3 text-left hover:bg-white/5 aria-pressed:bg-violet-500/10'
                    aria-pressed={version.id === historyId}
                    onClick={() => setHistory(version.id)}
                  >
                    <span className='font-semibold wrap-anywhere'>
                      №{version.id} · {version.title}
                    </span>
                    <span className='text-sm text-slate-400'>
                      @{version.author} · {accountDate(version.createdAt)}{' '}
                      {version.id === draft?.id
                        ? '· Черновик'
                        : version.id === published?.id
                          ? '· На сайте'
                          : ''}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
            {history && (
              <>
                <div className='max-h-72 overflow-auto rounded-xl border border-white/10 p-4'>
                  <DocumentContent text={history.body} />
                </div>
                {draft?.id !== history.id && (
                  <button
                    type='button'
                    className={softButton}
                    disabled={busy || dirty}
                    onClick={() => ask({ action: 'restore', version: history })}
                  >
                    Восстановить в черновик
                  </button>
                )}
              </>
            )}
          </div>
        </details>
      )}
      {discard && (
        <AdminModal
          title='Выйти из редактора?'
          busy={false}
          close={() => setDiscard(false)}
        >
          <p>Несохранённые изменения будут потеряны.</p>
          <div className='mt-4 flex flex-wrap gap-2'>
            <button
              type='button'
              className={softButton}
              data-cancel
              onClick={() => setDiscard(false)}
            >
              Остаться
            </button>
            <button type='button' className={softButton} onClick={back}>
              Выйти без сохранения
            </button>
          </div>
        </AdminModal>
      )}
      {review && (
        <AdminModal
          title={actions[review.action]}
          busy={busy}
          close={() => ask()}
        >
          <form className='grid min-w-0 gap-4 text-sm' onSubmit={confirm}>
            <p className='font-semibold wrap-anywhere'>
              Версия №{review.version.id} · {review.version.title}
            </p>
            {review.action === 'restore' ? (
              <p>
                Восстановим текст в новый черновик. На сайте ничего не
                изменится.
              </p>
            ) : (
              <>
                <p>
                  {review.action === 'publish'
                    ? 'Эту версию увидят все посетители.'
                    : 'Эта версия перестанет отображаться на сайте.'}
                </p>
                {review.action === 'publish' && fromSupport && (
                  <label className='flex items-start gap-2'>
                    <input
                      type='checkbox'
                      name='privacy'
                      required
                      className='mt-1 size-4 shrink-0 accent-violet-500'
                    />
                    Я проверил текст и заголовок. В них нет персональных данных,
                    переписки и вложений из обращения.
                  </label>
                )}
                <label>
                  Ваш текущий пароль
                  <input
                    className={inputStyle}
                    name='password'
                    type='password'
                    required
                    autoComplete='current-password'
                    maxLength={256}
                  />
                </label>
              </>
            )}
            {error && (
              <p role='alert' className='text-rose-200'>
                {error}
              </p>
            )}
            <div className='flex flex-wrap justify-end gap-2'>
              <button
                type='button'
                className={softButton}
                disabled={busy}
                data-cancel
                onClick={() => ask()}
              >
                Отмена
              </button>
              <button type='submit' disabled={busy} className={primaryButton}>
                {actions[review.action]}
              </button>
            </div>
          </form>
        </AdminModal>
      )}
    </section>
  );
}
