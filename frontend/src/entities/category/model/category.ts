import { AppRouter } from '@/shared/config/app-router';

export const categoryLabel = (name: string) =>
  name === 'default' ? 'Общее обсуждение' : name;

export const categoryRoute = (name: string) =>
  `${AppRouter.posts.root}?${new URLSearchParams({ category: name })}`;

export const newPostRoute = (category?: string | null) =>
  category
    ? `${AppRouter.posts.new}?${new URLSearchParams({ category })}`
    : AppRouter.posts.new;
