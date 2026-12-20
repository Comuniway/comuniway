'use client';

import { LuBookmark } from 'react-icons/lu';

import { PostsSection, PostsSectionSkeleton } from '@/widgets/posts-section';

import { useViewerId } from '@/entities/session';

import { AppRouter } from '@/shared/config/app-router';
import { Button, Container } from '@/shared/ui';

export default function FavoritesPage() {
  const viewerId = useViewerId();
  if (viewerId === undefined) return <PostsSectionSkeleton />;
  if (!viewerId) {
    return (
      <Container className='flex flex-col items-center gap-5 py-24 text-center'>
        <LuBookmark className='text-purple-86' size={36} aria-hidden />
        <h1 className='text-4xl font-semibold'>Избранное</h1>
        <p className='text-gray-9e'>
          Войдите, чтобы просматривать сохранённые посты.
        </p>
        <Button
          color='purple'
          size='lg'
          href={`${AppRouter.auth.login}&from=favorites`}
        >
          Войти
        </Button>
      </Container>
    );
  }
  return <PostsSection favorites />;
}
