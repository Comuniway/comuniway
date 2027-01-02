import z from 'zod';

import { isMediaUrl } from '@/shared/guards/isMediaUrl';

export const postType = z.enum(['discussion', 'question', 'guide']);

export const titleMinLength = 5;
export const titleMaxLength = 100;

export const createPostSchema = z.object({
  category: z.object({
    id: z.string().trim().min(1, { message: 'Выберите категорию' }),
    name: z
      .string()
      .trim()
      .min(1, { message: 'Название категории не может быть пустым' }),
  }),

  type: postType,

  title: z
    .string()
    .trim()
    .min(titleMinLength, {
      message: `Заголовок должен содержать минимум ${titleMinLength} символов`,
    })
    .max(titleMaxLength, {
      message: `Заголовок не должен превышать ${titleMaxLength} символов`,
    }),

  description: z
    .string()
    .trim()
    .min(5, { message: 'Описание должно содержать минимум 5 символов' })
    .max(5000, { message: 'Описание не должно превышать 5000 символов' }),

  tags: z.array(z.string().trim()).optional(),

  fileUrl: z
    .array(z.string())
    .refine((urls) => urls.every(isMediaUrl), {
      message: 'Прикрепите файл повторно. Адрес вложения недействителен.',
    })
    .optional(),
});

export type CreatePostTypes = z.infer<typeof createPostSchema>;
export type PostTypeOption = z.infer<typeof postType>;
