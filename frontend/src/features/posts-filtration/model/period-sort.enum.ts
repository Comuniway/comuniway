import z from 'zod';

export const postsPeriodSortEnum = z.enum(['all', 'week', 'month', 'year']);

export type PostsPeriodSortTypes = z.infer<typeof postsPeriodSortEnum>;

export const sortPeriodLabels: Record<PostsPeriodSortTypes, string> = {
  all: 'За всё время',
  week: 'За 7 дней',
  month: 'За 30 дней',
  year: 'За 365 дней',
} as const;
