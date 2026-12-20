import { cn } from '@/shared/lib/classNames';
import { StyledPostHtml } from '@/shared/ui/StyledPostHtml';

interface PostContentProps {
  content: string;
  className?: string;
}

export function PostContent({ content, className }: PostContentProps) {
  return (
    <StyledPostHtml
      markdown={content}
      className={cn(
        'font-(family-name:--font-inter) text-base leading-normal sm:text-xl',
        className,
      )}
    />
  );
}
