import { useMemo } from 'react';
import DOMPurify from 'isomorphic-dompurify';
import MarkdownIt from 'markdown-it';

import type { SiteDocumentKey } from '@/shared/api/generated';
import { AppRouter } from '@/shared/config/app-router';

export type PageKey = Exclude<SiteDocumentKey, 'faq'>;
export const pageLinks: Record<PageKey, string> = {
  rules: AppRouter.rules.root,
  agreement: AppRouter.policy.userAgreement,
  privacy: AppRouter.policy.privacy,
  about: AppRouter.about,
};
export const pageNames: Record<PageKey, string> = {
  rules: 'Правила форума',
  agreement: 'Пользовательское соглашение',
  privacy: 'Политика конфиденциальности',
  about: 'О проекте',
};
export const articleUrl = (id: number) => AppRouter.help + '?article=' + id;

// Keep external assets out of the editor and public documents alike.
const markdown = new MarkdownIt({ html: false, linkify: false, breaks: true });
markdown.renderer.rules.image = (tokens, index) =>
  markdown.utils.escapeHtml(tokens[index].content);
function sanitized(text: string) {
  return DOMPurify.sanitize(markdown.render(text), {
    ALLOWED_TAGS: [
      'p',
      'br',
      'strong',
      'em',
      's',
      'h1',
      'h2',
      'h3',
      'h4',
      'h5',
      'h6',
      'blockquote',
      'ul',
      'ol',
      'li',
      'pre',
      'code',
      'a',
      'hr',
      'table',
      'thead',
      'tbody',
      'th',
      'tr',
      'td',
    ],
    ALLOWED_ATTR: ['href', 'title', 'start'],
    ALLOW_DATA_ATTR: false,
    ALLOW_ARIA_ATTR: false,
  });
}
export function DocumentContent({ text }: { text: string }) {
  const html = useMemo(() => sanitized(text), [text]);
  return (
    <div
      className='min-w-0 space-y-4 text-base leading-7 wrap-anywhere text-slate-200 [&_:is(h1,h2,h3,h4,h5,h6)]:mt-6 [&_:is(h1,h2,h3,h4,h5,h6)]:font-semibold [&_:is(td,th)]:border [&_:is(td,th)]:border-white/20 [&_:is(td,th)]:p-2 [&_a]:text-violet-300 [&_a]:underline [&_blockquote]:border-l-2 [&_blockquote]:border-violet-400 [&_blockquote]:pl-4 [&_code]:rounded [&_code]:bg-white/10 [&_code]:px-1 [&_h1]:text-2xl [&_h2]:text-xl [&_h3]:text-lg [&_li]:my-1 [&_ol]:list-decimal [&_ol]:pl-6 [&_pre]:overflow-auto [&_pre]:rounded-lg [&_pre]:bg-black/30 [&_pre]:p-3 [&_table]:block [&_table]:overflow-auto [&_ul]:list-disc [&_ul]:pl-6'
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}
