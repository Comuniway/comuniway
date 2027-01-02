import { useFormContext } from 'react-hook-form';

import { CreatePostTypes } from '../../model/create-post.schema';

import { TitleCounter } from './TitleCounter';

import { ErrorMessage, Input } from '@/shared/ui';

export function TitleInput() {
  const {
    register,
    formState: { errors },
  } = useFormContext<CreatePostTypes>();
  return (
    <div className='grid gap-y-3.75'>
      <h2 className='font-bold text-white'>
        <label htmlFor='title'>
          <span aria-hidden>3. </span>Заголовок
        </label>
      </h2>
      <div className='grid gap-y-2.5'>
        <div className='relative'>
          <Input
            type='text'
            color='ghost'
            inputSize='lg'
            data-forum-compose=''
            aria-invalid={!!errors.title}
            aria-describedby={
              errors.title ? 'title-count title-error' : 'title-count'
            }
            {...register('title')}
            className='w-full pr-20 sm:pr-30'
            placeholder='Введите заголовок'
          />
          <TitleCounter className='max-sm:text-sm' />
        </div>
        {errors.title?.message && (
          <div id='title-error'>
            <ErrorMessage error={errors.title.message} />
          </div>
        )}
        <p className='text-gray-9e max-sm:text-sm'>
          Короткий, но понятный заголовок может привлечь внимание.
        </p>
      </div>
    </div>
  );
}
