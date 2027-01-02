'use client';

import { createContext, useContext } from 'react';

import type { SiteSettings } from '../api/generated';

export const siteDefaults: SiteSettings = {
  name: 'Comuniway',
  description: 'Место, где идеи становятся реальностью, а люди — друзьями',
  logo: '',
  icon: '',
  uploadLimitMiB: 5,
  registration: true,
  posts: true,
  comments: true,
  likes: true,
  images: true,
  support: true,
  maintenance: false,
  maintenanceMessage: 'Ведём технические работы. Пожалуйста, зайдите позже.',
};
export const siteSettingsKey = ['public-site-settings'] as const;
export const SiteContext = createContext<SiteSettings>(siteDefaults);
export function useSiteSettings() {
  return useContext(SiteContext);
}
export function brandUrl(file: string) {
  return (
    (process.env.NEXT_PUBLIC_API_URL ?? '').replace(/\/$/, '') +
    '/storage/media/' +
    file
  );
}
