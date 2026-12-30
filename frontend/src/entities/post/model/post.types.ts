import type { PostStats } from '@/shared/api/generated';

export interface Post {
  id: number;
  pinned?: boolean;
  locked?: boolean;
  tags: string[];
  stats?: PostStats;
  avatarUrl: string;
  title: string;
  authorId?: number;
  authorName: string;
  category: string;
  commentsCount: number;
  views: number;
  createdAt?: string;
}
