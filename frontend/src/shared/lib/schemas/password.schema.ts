import z from 'zod';

export const passwordHint =
  'От 8 до 128 символов, хотя бы одна строчная латинская буква и одна цифра.';

export const passwordSchema = z
  .string()
  .refine(
    (value) => Array.from(value).length >= 8,
    'Пароль должен быть не менее 8 символов',
  )
  .refine(
    (value) => Array.from(value).length <= 128,
    'Пароль должен быть не длиннее 128 символов',
  )
  .regex(/[a-z]/, {
    message: 'Пароль должен содержать хотя бы одну строчную латинскую букву',
  })
  .regex(/[0-9]/, { message: 'Пароль должен содержать хотя бы одну цифру' });
