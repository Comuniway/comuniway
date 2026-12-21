import { z } from 'zod';

export const loginFormSchema = z.object({
  login: z
    .string()
    .trim()
    .min(1, 'Заполните поле')
    .max(255, 'Слишком длинное значение')
    .refine(
      (value) => {
        const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

        return !value.includes('@') || emailRegex.test(value);
      },
      {
        message: 'Введите имя пользователя или корректный email',
      },
    )
    .transform((value) => (value.includes('@') ? value.toLowerCase() : value)),
  password: z.string().min(1, 'Введите пароль'),
  rememberMe: z.boolean(),
});

export type LoginFormTypes = z.infer<typeof loginFormSchema>;
