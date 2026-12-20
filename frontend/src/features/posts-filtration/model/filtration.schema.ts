import z from 'zod';

import { postsPeriodSortEnum } from './period-sort.enum';
import { postsSortEnum } from './sort.enum';

export const postsFiltrationSchema = z.object({
  sortBy: postsSortEnum,
  period: postsPeriodSortEnum,
  withoutComments: z.boolean(),
});

export type PostsFiltrationTypes = z.infer<typeof postsFiltrationSchema>;

export const defaultFilters: PostsFiltrationTypes = {
  sortBy: 'newest',
  period: 'all',
  withoutComments: false,
};

export function readPostFilters(
  params: Pick<URLSearchParams, 'get'>,
): PostsFiltrationTypes {
  const period = params.get('period');
  // Older links stored the chronological order in the period field.
  const order =
    period === 'oldest' || period === 'newest' ? period : params.get('sortBy');
  return {
    sortBy: postsSortEnum.safeParse(order).data ?? defaultFilters.sortBy,
    period: postsPeriodSortEnum.safeParse(period).data ?? defaultFilters.period,
    withoutComments: params.get('withoutComments') === 'true',
  };
}
