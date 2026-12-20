'use client';

import { PostsSection } from '@/widgets/posts-section';

import { useViewerId } from '@/entities/session';

export default function MyPostsPage() {
  const viewerId = useViewerId();
  return viewerId ? <PostsSection authorId={Number(viewerId)} /> : null;
}
