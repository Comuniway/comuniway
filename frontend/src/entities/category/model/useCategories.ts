'use client';

import { useQuery } from '@tanstack/react-query';

import { categoriesListOptions } from '@/shared/api/generated/@tanstack/react-query.gen';

export const useCategories = () =>
  useQuery({
    ...categoriesListOptions(),
    select: (items) => [...items].sort((a, b) => a.id - b.id),
  });
