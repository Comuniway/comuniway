import { routeGroup } from '../lib/helpers/routeGroup';

export const AppRouter = {
  main: '/',
  admin: '/admin',
  verification: '/verification',
  settings: '/settings',
  questions: '/questions',
  support: '/support',
  award: '/award',
  notification: '/notifications',
  participants: '/participants',
  faq: '/faq',
  help: '/help',
  about: '/about',
  favorites: '/favorites',
  editor: '/editor',

  posts: routeGroup('/posts', { new: '/new' }).withId(),
  tags: routeGroup('/tags').withId(),
  // A single static page handles all public profiles, including direct links.
  user: {
    root: '/user',
    getRoute: (id: string) => `/user?id=${encodeURIComponent(id)}`,
  },
  blog: routeGroup('/blog'),

  profile: routeGroup('/profile', {
    moderation: '/moderation',
    support: '/support',
    notifications: '/notifications',
    messages: '/messages',
    settings: '/settings',
    posts: '/posts',
  }),

  auth: routeGroup('/auth', {
    login: '?mode=login',
    registration: '?mode=register',
  }),

  rules: routeGroup('/rules', { community: '/community' }),

  // Политика
  policy: routeGroup('/policy', {
    privacy: '/privacy', // Конфиденциальность
    userAgreement: '/user-agreement', // Пользовательское соглашение
  }),

  recovery: routeGroup('/recovery', { password: '/password' }),
} as const;
