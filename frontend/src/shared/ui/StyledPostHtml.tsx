import { useMemo } from 'react';

import { cn } from '../lib/classNames';
import { md } from '../lib/markdown/parser';
import { sanitize } from '../lib/markdown/sanitize';

const defaultPreviewStyles = cn(
  'min-w-0 max-w-full prose prose-invert wrap-anywhere overflow-x-auto',
  // Headings
  '**:[h1]:text-4xl **:[h1]:mb-5',
  '**:[h2]:text-3xl **:[h2]:mb-4',
  '**:[h3]:text-2xl **:[h3]:mb-3',
  '**:[p]:not-last:mb-4',
  // Elements
  '**:[hr]:my-3',
  '**:[ul]:list-disc **:[ul]:pl-8',
  '**:[ol]:list-decimal **:[ol]:pl-8',
  '**:[blockquote]:bg-purple-9d/40 **:[blockquote]:p-2 **:[blockquote]:rounded-lg **:[blockquote]:border-l-5 **:[blockquote]:border-purple-9d',
  '**:[a]:text-purple-9d **:[a]:underline',
  // Table
  '**:[table]:border-gray-9e **:[table]:border-3 **:[table]:rounded-sm',
  '**:[thead]:bg-gray-9e/20 **:[thead]:text-white **:[thead]:font-bold **:[thead]:border-b-3 **:[thead]:border-gray-9e',
  '**:[tr]:not-last:border-b-3 **:[tr]:border-gray-9e',
  '**:[td]:not-last:border-r-3 **:[td]:border-gray-9e **:[td]:p-2',
  // Code block
  '**:[pre]:rounded-lg **:[pre]:border-1 **:[pre]:border-transparent **:[pre]:overflow-x-auto',
);

interface StyledPostHtmlProps {
  markdown?: string;
  className?: string;
}

export function StyledPostHtml({ markdown, className }: StyledPostHtmlProps) {
  const parsedMarkdown = useMemo(
    () => sanitize(md.render(markdown || '')),
    [markdown],
  );

  return (
    <div
      className={cn(defaultPreviewStyles, className)}
      dangerouslySetInnerHTML={{ __html: parsedMarkdown }}
    />
  );
}
