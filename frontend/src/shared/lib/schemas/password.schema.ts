import z from 'zod';

export const passwordHint =
  'От 15 до 128 символов. Подойдёт длинная фраза с пробелами. Избегайте популярных паролей.';

export const passwordSchema = z
  .string()
  .refine(
    (value) => Array.from(value).length >= 15,
    'Пароль должен быть не короче 15 символов',
  )
  .refine(
    (value) => Array.from(value).length <= 128,
    'Пароль должен быть не длиннее 128 символов',
  )
  .refine(
    (value) => value.trim().length > 0,
    'Пароль не может состоять только из пробелов',
  );
