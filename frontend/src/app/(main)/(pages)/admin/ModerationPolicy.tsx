import { type FormEvent, useState } from 'react';
import { LuSave } from 'react-icons/lu';
import { useQuery } from '@tanstack/react-query';

import { inputStyle } from './AdminModal';
import { errorCode, saveError, useAdminQueries } from './model';
import {
  card,
  forecasts,
  type Notify,
  primaryButton,
  ruleNames,
  useModerationWrite,
} from './moderationModel';
import { selectStyle, softButton } from './userModel';

import {
  type AdminForecast,
  type AdminPolicy,
  adminPolicyGet,
  adminPolicySave,
  type AdminRuleCode,
} from '@/shared/api/generated';
import { Bone } from '@/shared/ui';

const thresholds: Partial<Record<AdminRuleCode, [string, number]>> = {
  postInterval: ['сек.', 86400],
  commentInterval: ['сек.', 86400],
  postsHour: ['постов', 1000],
  reportsHour: ['жалоб', 1000],
  duplicate: ['мин.', 1440],
  newAccountLink: ['часов', 720],
};
const descriptions: Record<AdminRuleCode, string> = {
  postInterval: 'Отметить повторную публикацию раньше указанного времени.',
  commentInterval: 'Отметить следующий комментарий автора, даже в другой теме.',
  postsHour: 'Отмечать посты сверх лимита за последние 60 минут.',
  reportsHour: 'Учитывать обращения отправителя по всем типам жалоб.',
  duplicate:
    'Сравнить текст постов или комментариев одного автора за период. Регистр и лишние пробелы не учитываются.',
  newAccountLink: 'Учитывать внешние ссылки в первые часы после регистрации.',
  phrase: 'Искать слова целиком, без учёта регистра, в заголовке и тексте.',
  blockedDomain: 'Учитывать домен и все его поддомены.',
  suspiciousLink:
    'Отмечать сокращатели, IP-адреса, подмену домена через @, смешение алфавитов и ссылки на три разных внешних домена.',
};
const lists = [
  [
    'phrases',
    'Стоп-слова и фразы',
    'По одной фразе до 100 знаков на строку.',
    'короткая фраза',
  ],
  [
    'blockedDomains',
    'Запрещённые домены',
    'Без протокола, пути и символа *.',
    'spam.example',
  ],
  [
    'trustedDomains',
    'Доверенные домены',
    'Исключить из проверок внешних ссылок.',
    'comuniway.com',
  ],
] as const;

function Editor({
  initial,
  notify,
  reload,
}: {
  initial: AdminPolicy;
  notify: Notify;
  reload: () => void;
}) {
  const [problem, setProblem] = useState('');
  const [dirty, setDirty] = useState(false);
  const save = useModerationWrite(
    async (body: AdminPolicy) => {
      await adminPolicySave({ body, throwOnError: true });
      notify('Настройки наблюдения сохранены');
    },
    false,
    false,
  );
  const stale = errorCode(save.error) === 'admin_state_changed';
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (save.isPending || stale) return;
    const values = new FormData(e.currentTarget);
    const body = structuredClone(initial);
    for (const rule of body.rules) {
      rule.enabled = values.has(rule.code);
      rule.action = String(
        values.get('forecast-' + rule.code),
      ) as AdminForecast;
      rule.threshold = Number(values.get('limit-' + rule.code));
    }
    for (const [name, title] of lists) {
      const entries = String(values.get(name) ?? '')
        .split(/\r?\n/)
        .map((x) => x.trim().toLowerCase().replace(/\s+/g, ' '))
        .filter(Boolean);
      if (
        entries.length > 100 ||
        new Set(entries).size !== entries.length ||
        entries.some((x) => x.length > (name === 'phrases' ? 100 : 253))
      ) {
        setProblem(
          'Проверьте список «' +
            title +
            '». Уберите повторы, слишком длинные строки и оставьте не больше 100 записей.',
        );
        return;
      }
      body[name] = entries;
    }
    const conflict = body.blockedDomains.some((b) =>
      body.trustedDomains.some(
        (d) => b === d || b.endsWith('.' + d) || d.endsWith('.' + b),
      ),
    );
    if (conflict) {
      setProblem(
        'Один домен или его поддомен есть в обоих списках. Оставьте его в одном списке.',
      );
      return;
    }
    save.mutate(body);
  }
  return (
    <form
      className='grid min-w-0 gap-5'
      onChange={() => {
        setProblem('');
        setDirty(true);
        if (!stale) save.reset();
      }}
      onSubmit={submit}
    >
      <div className='grid gap-1'>
        <h3 className='text-xl font-semibold'>Правила наблюдения</h3>
        <p className='text-sm leading-6 text-slate-400'>
          Прогноз показывает, какое действие предложил бы фильтр. Оно не
          выполняется. Изменения действуют с момента сохранения только для новых
          записей.
        </p>
      </div>
      <fieldset
        disabled={save.isPending}
        className='bg-dark-1b min-w-0 divide-y divide-white/10 rounded-2xl border border-white/[0.08]'
      >
        <legend className='sr-only'>Настройка правил</legend>
        {initial.rules.map((rule) => {
          const title = ruleNames[rule.code];
          const limit = thresholds[rule.code];
          return (
            <div
              key={rule.code}
              className='grid min-w-0 grid-cols-2 items-center gap-3 p-4 sm:px-6 md:grid-cols-[minmax(0,1fr)_150px_180px] md:gap-6'
            >
              <div className='col-span-2 grid gap-1 md:col-span-1'>
                <label className='flex w-fit cursor-pointer items-center gap-3 text-[15px] font-semibold'>
                  <input
                    name={rule.code}
                    type='checkbox'
                    defaultChecked={rule.enabled}
                    className='size-5 shrink-0 accent-violet-500'
                  />
                  {title}
                </label>
                <p className='pl-8 text-sm leading-5 text-slate-400'>
                  {descriptions[rule.code]}
                </p>
              </div>
              {limit && (
                <label className='grid min-w-0 gap-1.5 text-xs text-slate-400'>
                  Порог, {limit[0]}
                  <input
                    aria-label={title + ', ' + limit[0]}
                    name={'limit-' + rule.code}
                    className={selectStyle + ' w-full min-w-0'}
                    type='number'
                    defaultValue={rule.threshold}
                    required
                    min={1}
                    max={limit[1]}
                  />
                </label>
              )}
              <label
                className={
                  'grid min-w-0 gap-1.5 text-xs text-slate-400 ' +
                  (limit ? '' : 'col-span-2 md:col-span-1 md:col-start-3')
                }
              >
                Прогноз
                <select
                  aria-label={'Прогноз для правила «' + title + '»'}
                  name={'forecast-' + rule.code}
                  className={selectStyle + ' w-full min-w-0'}
                  defaultValue={rule.action}
                >
                  {Object.entries(forecasts).map(([v, name]) => (
                    <option key={v} value={v}>
                      {name}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          );
        })}
      </fieldset>
      <fieldset
        className='grid min-w-0 gap-4 lg:grid-cols-3'
        disabled={save.isPending}
      >
        <legend className='sr-only'>Списки фильтров</legend>
        {lists.map(([name, title, help, example]) => (
          <div key={name} className={card}>
            <label className='grid min-w-0 text-base font-semibold'>
              {title}
              <textarea
                name={name}
                autoComplete='off'
                rows={5}
                spellCheck={false}
                aria-describedby={name + '-hint'}
                className={inputStyle}
                placeholder={example}
                defaultValue={initial[name].join('\n')}
              />
            </label>
            <p id={name + '-hint'} className='text-sm leading-5 text-slate-400'>
              {help} До 100 строк.
            </p>
          </div>
        ))}
      </fieldset>
      <div className='flex flex-wrap items-center justify-between gap-3'>
        {stale && (
          <button type='button' className={softButton} onClick={reload}>
            Загрузить актуальные настройки
          </button>
        )}
        <p className='text-sm text-slate-400'>
          Версия {initial.version}
          {dirty ? ' · Есть несохранённые изменения' : ''}
        </p>
        <button
          type='submit'
          className={primaryButton}
          disabled={!dirty || save.isPending || stale}
        >
          <LuSave aria-hidden />
          {save.isPending ? 'Сохранение…' : 'Сохранить настройки'}
        </button>
      </div>
      {(problem || save.error) && (
        <p role='alert' className='text-sm text-rose-300'>
          {problem ||
            (stale
              ? 'Настройки уже изменены. Загрузите текущую версию перед сохранением.'
              : errorCode(save.error) === 'invalid_admin_input'
                ? 'Проверьте пороги и домены. Укажите только имена сайтов без протокола, пути и пересекающихся записей.'
                : saveError(save.error))}
        </p>
      )}
    </form>
  );
}

export default function ModerationPolicy({ notify }: { notify: Notify }) {
  const { key, privateQuery } = useAdminQueries();
  const policy = useQuery({
    ...privateQuery,
    queryKey: [...key, 'moderation-policy'],
    refetchOnWindowFocus: false,
    refetchInterval: false,
    queryFn: async ({ signal }) =>
      (await adminPolicyGet({ signal, throwOnError: true, cache: 'no-store' }))
        .data,
  });
  if (policy.isError)
    return (
      <div role='alert' className={card}>
        Не удалось загрузить настройки.
        <button
          className={softButton}
          type='button'
          onClick={() => void policy.refetch()}
        >
          Повторить
        </button>
      </div>
    );
  if (!policy.data) return <Bone className='h-52 rounded-2xl' />;
  return (
    <Editor
      key={policy.data.version}
      initial={policy.data}
      notify={notify}
      reload={() => void policy.refetch()}
    />
  );
}
