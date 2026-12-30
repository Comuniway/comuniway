import { useState } from 'react';
import { useFormContext } from 'react-hook-form';
import { LuUpload } from 'react-icons/lu';

import { CreatePostTypes } from '../../model/create-post.schema';
import type { useUploadMedia } from '../../model/useUploadMedia';

import { cn } from '@/shared/lib/classNames';
import { ErrorMessage, PreviewImageList } from '@/shared/ui';

export function FileInput({
  upload,
}: {
  upload: ReturnType<typeof useUploadMedia>;
}) {
  const {
    watch,
    formState: { errors },
    setValue,
  } = useFormContext<CreatePostTypes>();
  const [isDragActive, setIsDragActive] = useState(false);

  const fileUrls = watch('fileUrl') || [];

  const removeImage = (url: string) => {
    const updatedFileUrls = fileUrls.filter((fileUrl) => fileUrl !== url);
    setValue('fileUrl', updatedFileUrls, {
      shouldValidate: true,
      shouldDirty: true,
    });
  };

  const { handleFileChange, isUploading, handleDragOver, handleDrop } = upload;

  return (
    <div className='grid gap-y-3.75'>
      <h2 className='font-bold text-white'>
        6. Прикрепить файлы{' '}
        <span className='text-gray-9e text-base font-light'>
          {'(необязательно)'}
        </span>
      </h2>
      <div className='grid gap-y-2.5'>
        <label
          className='block cursor-pointer'
          onDragOver={(e) => {
            handleDragOver(e);
            setIsDragActive(true);
          }}
          onDragLeave={() => setIsDragActive(false)}
          onDrop={(e) => {
            setIsDragActive(false);
            handleDrop(e);
          }}
        >
          <input
            type='file'
            className='peer sr-only z-50'
            onChange={handleFileChange}
            onDragOver={handleDragOver}
            onDrop={handleDrop}
            multiple
            accept='image/*,.pdf,.doc,.docx'
          />

          <div
            className={cn(
              'border-gray-9e/20 bg-dark-1b/5 flex h-30 w-full items-center justify-center gap-x-2.5 rounded-[0.625rem] border border-dashed transition-all select-none',
              'hover:border-gray-9e/40 hover:bg-white/5',
              'peer-focus-visible:ring-offset-dark-1b peer-focus-visible:ring-2 peer-focus-visible:ring-white peer-focus-visible:ring-offset-2',
              'sm:px-5',
              isDragActive && 'bg-white/10 ring-2 ring-white',
            )}
          >
            <LuUpload size={26} className='text-gray-9e min-w-6.5' />

            <p className='text-gray-9e font-md max-w-61 text-lg leading-5.5'>
              Перетащите файлы сюда или нажмите для выбора
            </p>
          </div>
        </label>
        {errors.fileUrl?.message && (
          <ErrorMessage error={errors.fileUrl.message} />
        )}
        {upload.error && (
          <div className='grid justify-items-start gap-y-1'>
            <div className='whitespace-pre-line'>
              <ErrorMessage error={upload.error} />{' '}
            </div>
            {upload.failed.map(({ id, file }) => (
              <div key={id} className='flex min-w-0 items-center gap-3'>
                <span className='max-w-80 min-w-0 truncate' title={file.name}>
                  {file.name}
                </span>
                <button
                  type='button'
                  className='underline'
                  onClick={() => upload.retry(id)}
                >
                  Повторить
                </button>
              </div>
            ))}

            {upload.failedMessage && (
              <ErrorMessage error={upload.failedMessage} />
            )}

            <button
              type='button'
              className='underline'
              onClick={upload.clearError}
            >
              Продолжить без этих файлов
            </button>
          </div>
        )}
        {isUploading && <p role='status'>Загрузка файлов…</p>}

        <p className='text-gray-9e max-sm:text-sm'>
          Изображения и документы до 5 МБ каждый
        </p>
        <PreviewImageList
          className='flex-wrap gap-y-5'
          urls={fileUrls}
          onRemove={removeImage}
        />
      </div>
    </div>
  );
}
