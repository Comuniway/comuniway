'use client';

import { useFormContext } from 'react-hook-form';
import { LuEye, LuPencil } from 'react-icons/lu';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';

import { CreatePostTypes } from '../model/create-post.schema';
import { usePublishPost } from '../model/usePublishPost';
import { useUploadMedia } from '../model/useUploadMedia';

import { FileInput } from './file-input/FileInput';
import { MarkdownArea } from './markdown-area/MarkdownArea';
import { PostPreview } from './post-preview/PostPreview';
import { PostType } from './post-type/PostType';
import { SelectCategory } from './select-category/SelectCategory';
import { TagsInput } from './tags-input/TagsInput';
import { TitleInput } from './title-input/TitleInput';

import { cn } from '@/shared/lib/classNames';
import { Button, ErrorMessage, Tile } from '@/shared/ui';

interface CreatePostPanelProps {
  editorModeParam: string;
  previewMode: string;
  formDefaultValues: CreatePostTypes;
}

export function CreatePostPanel(props: CreatePostPanelProps) {
  const { editorModeParam, previewMode, formDefaultValues } = props;
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const methods = useFormContext<CreatePostTypes>();
  const { publish, signIn, status, isPublishing, hasCategories, draft } =
    usePublishPost(formDefaultValues);
  const upload = useUploadMedia();

  const editorMode = searchParams.get(editorModeParam);
  const isPreview = editorMode === previewMode;

  const {
    handleSubmit,
    trigger,
    formState: { errors },
  } = methods;

  const toggleMode = async () => {
    if (!isPreview && !(await trigger())) return;
    const params = new URLSearchParams(searchParams);
    if (isPreview) {
      params.delete(editorModeParam);
    } else {
      params.set(editorModeParam, previewMode);
    }
    router.push(`${pathname}?${params.toString()}`, { scroll: false });
  };

  return (
    <form
      onSubmit={handleSubmit(
        (data) => {
          if (!upload.isUploading && !upload.error) return publish(data);
        },
        () => {
          if (isPreview) void toggleMode();
        },
      )}
      className='min-w-0 max-2xl:order-last'
    >
      {draft.status === 'loading' && (
        <p role='status' className='p-4'>
          Загрузка черновика…
        </p>
      )}
      {draft.status === 'conflict' && (
        <div role='alert' className='flex flex-wrap gap-4 p-4'>
          <p className='w-full'>
            В аккаунте другая версия черновика. Какую оставить?
          </p>
          <button
            type='button'
            className='underline'
            disabled={upload.isUploading}
            onClick={() => draft.resolve(true)}
          >
            Оставить текст из редактора
          </button>
          <button
            type='button'
            className='underline'
            disabled={upload.isUploading}
            onClick={() => draft.resolve(false)}
          >
            Загрузить из аккаунта
          </button>
        </div>
      )}
      {draft.status === 'read-error' && (
        <div role='alert' className='flex flex-wrap gap-4 p-4'>
          <p className='w-full'>
            Не удалось прочитать черновик в браузере. Повторите попытку или
            продолжите без автосохранения.
          </p>
          <button type='button' className='underline' onClick={draft.retry}>
            Попробовать снова
          </button>
          <button
            type='button'
            className='underline'
            onClick={draft.continueWithoutSaving}
          >
            Продолжить без сохранения
          </button>
          <button
            type='button'
            className='underline'
            onClick={() => void draft.clear()}
          >
            Очистить копию в браузере
          </button>
        </div>
      )}
      {draft.status === 'temporary' && (
        <p role='status' className='p-4'>
          Автосохранение отключено. Скопируйте текст перед выходом.
        </p>
      )}
      <fieldset
        disabled={
          isPublishing ||
          draft.status === 'loading' ||
          draft.status === 'read-error'
        }
        aria-busy={isPublishing || draft.status === 'loading'}
        className='min-w-0'
      >
        <Tile className='flex flex-col gap-y-13.5' size='xl' color='ghost'>
          {isPreview ? (
            <PostPreview />
          ) : (
            <>
              <SelectCategory />
              <PostType />
              <TitleInput />
              <MarkdownArea />
              <TagsInput />
              {status === 'authenticated' ? (
                <FileInput upload={upload} />
              ) : (
                <p className='text-gray-9e'>
                  Для загрузки файлов и публикации войдите в аккаунт.
                </p>
              )}
            </>
          )}

          {(draft.status === 'error' || draft.status === 'clear-error') && (
            <p role='alert'>
              Не удалось сохранить или загрузить черновик.{' '}
              {draft.status === 'clear-error'
                ? 'Не удалось удалить копию в браузере. При следующем открытии старый текст может появиться снова.'
                : 'Скопируйте текст перед выходом.'}{' '}
              <button type='button' className='underline' onClick={draft.retry}>
                Попробовать снова
              </button>
            </p>
          )}
          {draft.status === 'saved' && (
            <p role='status' className='text-sm'>
              {status === 'authenticated'
                ? 'Черновик сохранён в аккаунте'
                : 'Черновик сохранён в этом браузере'}
            </p>
          )}
          {errors.root?.publish?.message && (
            <ErrorMessage error={errors.root.publish.message} />
          )}
          <div
            className={cn(
              'border-t-gray-9e/10 grid gap-7.5 border-t p-5',
              'md:grid-cols-[auto_1fr]',
              'md:justify-items-end',
              'lg:grid-cols-[1fr_auto_auto] lg:justify-items-start',
            )}
          >
            <Button
              type='button'
              color='purple'
              hoverStyle='purple'
              onClick={() => {
                methods.reset(formDefaultValues);
                void draft.clear();
                upload.clearError();

                if (isPreview) {
                  const params = new URLSearchParams(searchParams);
                  params.delete(editorModeParam);
                  router.push(`${pathname}?${params.toString()}`, {
                    scroll: false,
                  });
                }
              }}
              size='max-lg'
              disabled={upload.isUploading}
              className='justify-self-start max-md:w-full'
            >
              Очистить
            </Button>
            <Button
              type='button'
              color='transparent'
              className='flex gap-x-2.5 max-md:w-full'
              onClick={toggleMode}
              disabled={upload.isUploading || Boolean(upload.error)}
            >
              {isPreview ? (
                <>
                  <LuPencil size={24} className='max-w-6' />
                  Редактировать
                </>
              ) : (
                <>
                  <LuEye size={24} className='max-w-6' />
                  Предпросмотр
                </>
              )}
            </Button>
            {status === 'anonymous' ? (
              <Button
                type='button'
                size='max-lg'
                className='max-md:w-full'
                onClick={signIn}
              >
                Войти для публикации
              </Button>
            ) : (
              <Button
                type='submit'
                color='purple'
                hoverStyle='purple'
                size='max-lg'
                className='disabled:cursor-wait disabled:opacity-60 max-md:w-full'
                disabled={
                  status === 'loading' ||
                  draft.status === 'conflict' ||
                  isPublishing ||
                  upload.isUploading ||
                  !!upload.error ||
                  !hasCategories
                }
              >
                {isPublishing
                  ? 'Публикация…'
                  : upload.isUploading
                    ? 'Загрузка файлов…'
                    : 'Опубликовать пост'}
              </Button>
            )}
          </div>
        </Tile>
      </fieldset>
    </form>
  );
}
