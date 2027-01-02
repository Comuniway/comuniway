import { type ReactNode } from 'react';
import { type IconType } from 'react-icons';
import { LuCalendarDays } from 'react-icons/lu';

import { cn } from '@/shared/lib/classNames';

const dateFormat = new Intl.DateTimeFormat('ru-RU', {
  day: 'numeric',
  month: 'long',
  year: 'numeric',
});

export function AdminTitle({
  title,
  children,
}: {
  title: string;
  children?: ReactNode;
}) {
  return (
    <div className='flex flex-wrap items-center justify-between gap-x-4 gap-y-1'>
      <h1 className='text-[23px] leading-tight font-semibold wrap-anywhere text-[#f8f9fe] sm:text-[28px] lg:text-[33px] lg:leading-[48px]'>
        {title}
      </h1>
      {children ?? (
        <div className='hidden items-center gap-2 text-[17px] leading-[30px] font-medium text-[#b7bbd0] md:flex'>
          <LuCalendarDays aria-hidden size={18} className='text-[#a2a9c0]' />
          {dateFormat.format(new Date()).replace(/\sг\.$/, '')}
        </div>
      )}
    </div>
  );
}

export function AdminTabs<T extends string>({
  items,
  value,
  onChange,
  counts,
  icons,
  compact = false,
  label = 'Разделы',
}: {
  items: readonly T[];
  value: T;
  onChange: (value: T) => void;
  counts?: Partial<Record<T, number>>;
  icons?: Partial<Record<T, IconType>>;
  compact?: boolean;
  label?: string;
}) {
  return (
    <div
      role='group'
      aria-label={label}
      className={cn(
        compact ? 'mt-2 mb-5' : 'mt-2.5 mb-7',
        'flex min-w-0 [scrollbar-width:thin] gap-5 overflow-x-auto border-b border-[#292d3f] xl:gap-9',
      )}
    >
      {items.map((item) => {
        const Icon: IconType | undefined = icons?.[item];
        const active = item === value;
        const count = counts?.[item];
        return (
          <button
            key={item}
            type='button'
            aria-pressed={active}
            onClick={() => onChange(item)}
            className={cn(
              'flex h-[53px] shrink-0 items-center gap-3 border-b-[3px] px-0.5 text-[15px] leading-7 font-semibold whitespace-nowrap transition-colors hover:text-white focus-visible:-outline-offset-2 lg:text-[17px]',
              active
                ? 'border-[#a26aff] text-[#c1a1ff]'
                : 'border-transparent text-[#b7bbd0]',
            )}
          >
            {Icon && <Icon aria-hidden size={18} />} {item}
            {count !== undefined && (
              <span className='min-w-[30px] rounded-lg bg-current/10 px-1 text-[14px] font-semibold tabular-nums'>
                {count}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
