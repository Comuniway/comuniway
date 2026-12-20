import { AppRouter } from '../../config/app-router';

// Keep login and registration redirects within known application routes.
export function authReturn(from: string | null) {
  if (from === 'new-post')
    return { route: AppRouter.posts.new, suffix: '&from=new-post' };
  if (from === 'favorites')
    return { route: AppRouter.favorites, suffix: '&from=favorites' };
  if (from && /^[1-9]\d{0,9}$/.test(from) && Number(from) <= 2147483647) {
    return { route: AppRouter.posts.getRoute(from), suffix: `&from=${from}` };
  }
  return { route: AppRouter.profile.root, suffix: '' };
}

export const postLoginRoute = (postId: number) =>
  AppRouter.auth.login + authReturn(String(postId)).suffix;
