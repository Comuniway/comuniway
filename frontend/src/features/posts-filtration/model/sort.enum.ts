import z from 'zod';

export const postsSortEnum = z.enum([
  'newest',
  'oldest',
  'last_activity',
  'views',
  'likes',
  'popular',
]);

export type PostsSortTypes = z.infer<typeof postsSortEnum>;

export const sortLabels: Record<PostsSortTypes, string> = {
  newest: 'Сначала новые',
  oldest: 'Сначала старые',
  last_activity: 'Последняя активность',
  likes: 'По лайкам',
  views: 'По просмотрам',
  popular: 'Популярные',
} as const;
