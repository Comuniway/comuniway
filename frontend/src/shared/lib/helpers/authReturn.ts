import { AppRouter } from '../../config/app-router';

// Keep login and registration redirects within known application routes.
export function authReturn(from: string | null) {
  if (from === 'new-post')
    return { route: AppRouter.posts.new, suffix: '&from=new-post' };
  const accountRoutes = {
    admin: AppRouter.admin,
    favorites: AppRouter.favorites,
    notifications: AppRouter.notification,
    award: AppRouter.award,
    messages: AppRouter.profile.messages,
    moderation: AppRouter.profile.moderation,
    support: AppRouter.support,
    'my-support': AppRouter.profile.support,
    'my-posts': AppRouter.profile.posts,
    settings: AppRouter.profile.settings,
  } as const;
  if (from && Object.hasOwn(accountRoutes, from))
    return {
      route: accountRoutes[from as keyof typeof accountRoutes],
      suffix: `&from=${from}`,
    };
  const article = from?.match(/^help-([1-9]\d{0,9})$/)?.[1];
  if (article && Number(article) <= 2147483647)
    return {
      route: AppRouter.help + '?article=' + article,
      suffix: '&from=help-' + article,
    };
  if (from && /^[1-9]\d{0,9}$/.test(from) && Number(from) <= 2147483647) {
    return { route: AppRouter.posts.getRoute(from), suffix: `&from=${from}` };
  }
  return { route: AppRouter.profile.root, suffix: '' };
}

export const postLoginRoute = (postId: number) =>
  AppRouter.auth.login + authReturn(String(postId)).suffix;
