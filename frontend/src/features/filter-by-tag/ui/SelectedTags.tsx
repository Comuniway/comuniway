'use client';

import { LuX } from 'react-icons/lu';

import { useTagFilter } from '../model/useTagFilter';

export function SelectedTags() {
  const { tags, toggle, clear } = useTagFilter();
  if (!tags.length) return null;

  return (
    <div className='flex flex-wrap items-center gap-2 text-sm'>
      <span className='text-gray-9e mr-1'>
        {tags.length === 1 ? 'Тег' : 'Все выбранные теги'}
      </span>
      {tags.map((tag) => (
        <button
          type='button'
          key={tag}
          aria-label={`Убрать тег ${tag}`}
          className='text-pink-d5 bg-purple-67/10 hover:bg-purple-67/20 flex max-w-full items-center gap-1.5 rounded-lg px-3 py-1.5'
          onClick={() => toggle(tag)}
        >
          <span className='truncate'>#{tag}</span>
          <LuX size={15} className='shrink-0' aria-hidden />
        </button>
      ))}
      <button
        type='button'
        className='text-gray-9e px-2 py-1.5 hover:text-white'
        onClick={clear}
      >
        Сбросить теги
      </button>
    </div>
  );
}
