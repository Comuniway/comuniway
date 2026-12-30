import { PostComment } from '@/widgets/post-comments';

import { UserPreview } from '@/entities/user';

import type { PostStats } from '@/shared/api/generated';

export interface PostDetailsData {
  id: number;
  pinned?: boolean;
  locked?: boolean;
  type: string;
  title: string;
  content: string;
  tags: string[];
  files: string[];
  category: string;
  author: UserPreview;
  stats: PostStats;
  commentsCount: number;
  viewsCount: number;
  createdAt: string;
  lastCommentAt: string | null;
  comments: PostComment[];
}

export interface RelatedPost {
  id: string;
  title: string;
  position: number;
  commentsCount: number;
  views: string;
}
