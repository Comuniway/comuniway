import { useFormContext, useWatch } from 'react-hook-form';

import {
  type CreatePostTypes,
  titleMaxLength,
} from '../../model/create-post.schema';

import { cn } from '@/shared/lib/classNames';

export function TitleCounter({ className }: { className?: string }) {
  const { control } = useFormContext<CreatePostTypes>();

  const title = useWatch({
    control,
    name: 'title',
  });

  // Match server and schema code points, including a restored draft. Native
  // maxLength counts UTF-16 units and would reject a valid final emoji.
  const currentLength = Array.from(title?.trim() ?? '').length;
  return (
    <span
      id='title-count'
      className={cn(
        'text-gray-9e absolute top-1/2 right-0 -translate-y-1/2 px-5 text-lg',
        currentLength > titleMaxLength && 'text-rose-300',
        className,
      )}
    >
      {currentLength} / {titleMaxLength}
    </span>
  );
}
