import { Controller, useFormContext } from 'react-hook-form';

import { CreatePostTypes } from '../../model/create-post.schema';

import { categoryLabel, useCategories } from '@/entities/category';

import {
  ErrorMessage,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/shared/ui';

export function SelectCategory() {
  const {
    control,
    formState: { errors },
  } = useFormContext<CreatePostTypes>();

  const {
    data: categories = [],
    isPending,
    isError,
    refetch,
  } = useCategories();
  const options = categories.map(({ name }) => ({
    label: categoryLabel(name),
    value: name,
  }));

  return (
    <div className='grid grid-cols-1 gap-y-3.75'>
      <h2 className='font-bold text-white'>1. Выберите категорию</h2>
      <div className='grid grid-cols-1 gap-y-2.5'>
        <Label>
          <Controller
            name='category'
            control={control}
            render={({ field }) => (
              <Select
                options={options}
                value={field.value.name}
                onChange={(name) => {
                  const category = categories.find(
                    (item) => item.name === name,
                  );
                  if (category)
                    field.onChange({ id: String(category.id), name });
                }}
              >
                <SelectTrigger
                  aria-label='Категория'
                  disabled={!options.length}
                  className='*:last:text-purple-86 text-left wrap-anywhere text-white max-sm:text-sm'
                >
                  <SelectValue
                    placeholder={
                      isPending ? 'Загрузка категорий…' : 'Выберите категорию'
                    }
                  />
                </SelectTrigger>

                <SelectContent data-select-content>
                  {options.map((opt) => (
                    <SelectItem key={opt.value} value={opt.value}>
                      <span className='wrap-anywhere'>{opt.label}</span>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          />
        </Label>

        {!isPending && !categories.length && (
          <div role='alert'>
            {isError
              ? 'Не удалось загрузить категории.'
              : 'Нет доступных категорий.'}{' '}
            <button
              type='button'
              className='text-purple-86 underline'
              onClick={() => void refetch()}
            >
              Повторить
            </button>
          </div>
        )}
        {errors.category?.id && (
          <ErrorMessage
            error={errors.category.id.message || 'Выберите категорию'}
          />
        )}

        <p className='text-gray-9e max-sm:text-sm'>
          Поделитесь своей идеей, задайте вопрос или начните обсуждение.
        </p>
      </div>
    </div>
  );
}
