'use client';

import { BsGrid3X2GapFill } from 'react-icons/bs';
import { LuMessageSquare } from 'react-icons/lu';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';

import type { PostScope } from './PostsSection';
import { CategoriesSkeleton } from './PostsSkeleton';

import { SelectedTags } from '@/features/filter-by-tag';

import {
  categoryLabel,
  newPostRoute,
  useCategories,
} from '@/entities/category';

import { AppRouter } from '@/shared/config/app-router';
import { useSiteSettings } from '@/shared/config/site-settings';
import { Button, SearchForm } from '@/shared/ui';

const CATEGORY_QUERY_KEY = 'category';

export function PostsHeader({
  favorites = false,
  authorId,
  guides,
}: PostScope) {
  const searchParams = useSearchParams();
  const { posts } = useSiteSettings();
  const pathname = usePathname();
  const router = useRouter();

  const {
    data: categories = [],
    isPending,
    isError,
    refetch,
  } = useCategories();
  const currentCategory = searchParams.get(CATEGORY_QUERY_KEY) || '';
  const description = categories.find(
    ({ name }) => name === currentCategory,
  )?.description;
  const options = [
    { name: '', label: 'Все разделы', icon: BsGrid3X2GapFill },
    ...categories.map(({ name }) => ({
      name,
      label: categoryLabel(name),
      icon: LuMessageSquare,
    })),
  ];

  const handleFilterChange = (name: string) => {
    if (name === currentCategory) return;
    const params = new URLSearchParams(searchParams);
    if (name) params.set(CATEGORY_QUERY_KEY, name);
    else params.delete(CATEGORY_QUERY_KEY);
    params.delete('page');
    router.replace(params.size ? `${pathname}?${params}` : pathname);
  };

  return (
    <header className='grid gap-y-5 md:gap-y-7.5'>
      <div className='flex flex-col justify-between gap-y-3 xl:flex-row xl:items-center xl:gap-y-0'>
        <div className='grid max-w-130.5 gap-y-2 md:gap-y-3.25'>
          <h1 className='text-4xl md:text-5xl'>
            {favorites
              ? 'Избранное'
              : authorId
                ? 'Мои посты'
                : guides
                  ? 'Блог сообщества'
                  : 'Все посты'}
          </h1>
          <p className='text-gray-9e text-sm md:text-base'>
            {favorites
              ? 'Сохранённые посты видны только вам. Сначала показаны недавно добавленные.'
              : authorId
                ? 'Ваши публикации во всех разделах форума.'
                : guides
                  ? 'Гайды, инструкции и практические советы участников форума.'
                  : 'Читайте обсуждения, делитесь опытом и находите ответы на интересующие вас вопросы.'}
          </p>
        </div>
        <div className='flex flex-wrap items-center gap-3'>
          {authorId && (
            <Button color='bordered' href={AppRouter.profile.root}>
              К профилю
            </Button>
          )}
          {favorites || posts ? (
            <Button
              size='lg'
              color='purple'
              href={
                favorites ? AppRouter.posts.root : newPostRoute(currentCategory)
              }
              className='w-full max-w-120 whitespace-nowrap xl:w-fit'
            >
              {favorites ? 'Ко всем постам' : 'Создать новый пост'}
            </Button>
          ) : (
            <p className='text-sm text-slate-400'>
              Публикация постов временно отключена.
            </p>
          )}
        </div>
      </div>
      <SearchForm
        id='post-search'
        label='Поиск по постам'
        placeholder='Заголовок, текст или тег'
      />
      {isPending ? (
        <CategoriesSkeleton />
      ) : (
        <ul
          aria-label='Разделы форума'
          className='flex flex-wrap gap-2 sm:gap-4'
        >
          {options.map(({ icon: Icon, label, name }) => (
            <li key={name} className='max-w-full min-w-0'>
              <Button
                size='min-sm'
                className='flex max-w-full items-center gap-x-2.5'
                color={currentCategory === name ? 'purple' : 'bordered'}
                aria-pressed={currentCategory === name}
                onClick={() => handleFilterChange(name)}
              >
                <Icon size={20} aria-hidden className='min-w-5' />
                <span className='wrap-anywhere whitespace-normal'>{label}</span>
              </Button>
            </li>
          ))}
          {isError && (
            <li>
              <Button
                size='min-sm'
                color='bordered'
                onClick={() => void refetch()}
              >
                Загрузить разделы повторно
              </Button>
            </li>
          )}
        </ul>
      )}
      {description && (
        <p className='text-sm leading-6 wrap-anywhere whitespace-pre-line text-slate-300'>
          {description}
        </p>
      )}
      <SelectedTags />
    </header>
  );
}
