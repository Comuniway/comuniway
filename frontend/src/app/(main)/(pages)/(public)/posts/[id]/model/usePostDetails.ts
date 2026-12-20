'use client';

import { useQuery } from '@tanstack/react-query';

import mapPostDetails from './mapPostDetails';

import { postDetailOptions } from '@/entities/post';
import { useViewerId } from '@/entities/session';

export const isValidPostId = (postId: number) =>
  Number.isInteger(postId) && postId > 0;

export const usePostDetails = (postId: number) =>
  useQuery({
    ...postDetailOptions(useViewerId(), postId),
    select: mapPostDetails,
  });
