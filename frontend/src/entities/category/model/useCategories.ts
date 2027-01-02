'use client';

import { useQuery } from '@tanstack/react-query';
import { z } from 'zod';

import { categoriesListOptions } from '@/shared/api/generated/@tanstack/react-query.gen';

const categories = z.array(z.object({ id: z.int(), name: z.string().min(1) }));

export const useCategories = () =>
  useQuery({
    ...categoriesListOptions(),
    select: (items) => categories.parse(items).sort((a, b) => a.id - b.id),
  });
