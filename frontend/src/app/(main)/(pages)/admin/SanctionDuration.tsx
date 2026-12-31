import { inputStyle } from './AdminModal';
import { selectStyle } from './userModel';

import { cn } from '@/shared/lib/classNames';

const durations = [
  [60, '1 час'],
  [1440, '24 часа'],
  [4320, '3 дня'],
  [10080, '7 дней'],
  [43200, '30 дней'],
] as const;

// Keep passwords out of TanStack mutation variables and clear the control
// before submission. The request consumes the value exactly once.
export function takePassword(form: HTMLFormElement) {
  const input = form.elements.namedItem('password');
  if (!(input instanceof HTMLInputElement)) return;
  let secret = input.value;
  input.value = '';
  return () => {
    const value = secret;
    secret = '';
    return value;
  };
}

export function parseDuration(
  fields: FormData,
  duration: string,
  ban: boolean,
): string | { durationMinutes: number } | { permanent: true } {
  if (duration === 'permanent' && ban) {
    if (!fields.has('confirmed')) return 'Подтвердите бессрочную блокировку.';
    if (!fields.get('password'))
      return 'Введите свой пароль для подтверждения.';
    return { permanent: true };
  }
  const minutes =
    duration === 'custom'
      ? Number(fields.get('amount')) * Number(fields.get('unit'))
      : Number(duration);
  if (!Number.isSafeInteger(minutes) || minutes < 1 || minutes > 5256000)
    return 'Выберите срок от одной минуты до 3 650 дней.';
  return { durationMinutes: minutes };
}

export default function SanctionDuration({
  duration,
  setDuration,
  action,
  busy,
}: {
  duration: string;
  setDuration: (value: string) => void;
  action: 'mute' | 'ban';
  busy: boolean;
}) {
  const permanent = action === 'ban' && duration === 'permanent';
  return (
    <div className='grid gap-3'>
      <label className='grid gap-2 text-sm font-medium'>
        Срок
        <select
          value={duration}
          onChange={(e) => setDuration(e.target.value)}
          className={selectStyle}
          disabled={busy}
        >
          {durations.map(([minutes, label]) => (
            <option key={minutes} value={minutes}>
              {label}
            </option>
          ))}
          <option value='custom'>Свой срок</option>
          {action === 'ban' && <option value='permanent'>Бессрочно</option>}
        </select>
      </label>
      {duration === 'custom' && (
        <div className='grid grid-cols-2 gap-3'>
          <input
            type='number'
            inputMode='numeric'
            min={1}
            max={5256000}
            step={1}
            defaultValue={2}
            name='amount'
            required
            aria-label='Длительность'
            className={cn(inputStyle, 'mt-0 min-w-0')}
            disabled={busy}
          />
          <select
            name='unit'
            aria-label='Единица времени'
            defaultValue='1440'
            className={selectStyle}
            disabled={busy}
          >
            <option value='1'>Минуты</option>
            <option value='60'>Часы</option>
            <option value='1440'>Дни</option>
          </select>
        </div>
      )}
      {permanent && (
        <>
          <label className='grid gap-2 text-sm'>
            Ваш пароль
            <input
              type='password'
              name='password'
              autoComplete='current-password'
              maxLength={256}
              disabled={busy}
              className={inputStyle}
            />
          </label>
          <label className='flex items-start gap-3 rounded-xl bg-rose-400/10 p-3 text-sm leading-5 text-rose-200'>
            <input
              type='checkbox'
              name='confirmed'
              className='mt-0.5 size-4 shrink-0 accent-rose-500'
              disabled={busy}
            />
            Подтверждаю бессрочную блокировку.
          </label>
        </>
      )}
    </div>
  );
}
