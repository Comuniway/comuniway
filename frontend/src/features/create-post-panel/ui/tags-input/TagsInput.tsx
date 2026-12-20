import { KeyboardEvent, useState } from 'react';
import { useFormContext } from 'react-hook-form';
import { LuX } from 'react-icons/lu';

import { CreatePostTypes } from '../../model/create-post.schema';

import { Input, Tag } from '@/shared/ui';

export function TagsInput() {
  const { setValue, watch } = useFormContext<CreatePostTypes>();
  const [inputValue, setInputValue] = useState('');

  const tags = watch('tags') || [];

  const addTags = () => {
    if (!inputValue) return;
    const added = inputValue
      .toLowerCase()
      .split(',')
      .map((tag) => tag.replace(/\s/g, '').replace(/^#/, ''))
      .filter(Boolean);
    setValue('tags', [...new Set([...tags, ...added])], {
      shouldValidate: true,
      shouldDirty: true,
    });
    setInputValue('');
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' || e.key === ',') {
      e.preventDefault();
      addTags();
    }
  };

  const removeTag = (tagToRemove: string) => {
    const nextTags = tags.filter((t) => t !== tagToRemove);
    setValue('tags', nextTags, { shouldValidate: true, shouldDirty: true });
  };

  return (
    <div className='grid grid-cols-1 gap-y-3.75'>
      <h2 className='font-bold text-white'>
        5. Теги{' '}
        <span className='text-gray-9e text-base font-light'>
          {'(необязательно)'}
        </span>
      </h2>
      <div className='grid grid-cols-1 gap-y-2.5'>
        {tags.length > 0 && (
          <div className='mb-1 flex flex-wrap gap-2'>
            {tags.map((tag) => (
              <Tag key={tag} size='md' className='max-w-full'>
                <span className='truncate'>#{tag}</span>
                <button
                  type='button'
                  onClick={() => removeTag(tag)}
                  title='Удалить тег'
                  aria-label={`Удалить тег ${tag}`}
                  className='text-gray-9e transition-colors hover:text-white'
                >
                  <LuX size={14} />
                </button>
              </Tag>
            ))}
          </div>
        )}
        <Input
          type='text'
          value={inputValue}
          onChange={(e) => setInputValue(e.target.value)}
          onKeyDown={handleKeyDown}
          onBlur={addTags}
          inputColor='ghost'
          placeholder='Нажмите Enter или запятую для добавления тега'
        />
        <p className='text-gray-9e max-sm:text-sm'>
          Например: react, typescript, помощь, новичок <br /> Теги помогают
          другим пользователям найти ваш пост
        </p>
      </div>
    </div>
  );
}
