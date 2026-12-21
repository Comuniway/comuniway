import { AppRouter } from '@/shared/config/app-router';

export function selectedTags(searchParams: Pick<URLSearchParams, 'getAll'>) {
  return [
    ...new Set(
      searchParams
        .getAll('tags')
        .flatMap((value) => value.split(','))
        .map((tag) => tag.trim().toLowerCase())
        .filter(Boolean),
    ),
  ];
}

export const tagRoute = (tag: string) =>
  `${AppRouter.posts.root}?${new URLSearchParams({ tags: tag })}`;
