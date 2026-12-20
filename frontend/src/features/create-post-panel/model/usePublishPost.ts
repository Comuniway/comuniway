import { useEffect, useRef } from 'react';
import { useFormContext } from 'react-hook-form';
import { useRouter, useSearchParams } from 'next/navigation';
import { useMutation, useQueryClient } from '@tanstack/react-query';

import type { CreatePostTypes, PostTypeOption } from './create-post.schema';
import { useDrafts } from './useDrafts';

import { useCategories } from '@/entities/category';
import { selectStatus, useAuthStore } from '@/entities/session';

import type { PostCreateRequest } from '@/shared/api/generated';
import {
  forumOverviewQueryKey,
  myPostStatsQueryKey,
  postCreateMutation,
  postsListQueryKey,
  tagsListQueryKey,
  userMeQueryKey,
} from '@/shared/api/generated/@tanstack/react-query.gen';
import { AppRouter } from '@/shared/config/app-router';

const apiType: Record<PostTypeOption, PostCreateRequest['type']> = {
  discussion: 'Обсуждение',
  question: 'Вопрос',
  guide: 'Гайд',
};

export function usePublishPost() {
  const router = useRouter();
  const client = useQueryClient();
  const methods = useFormContext<CreatePostTypes>();
  const { saveDraft, deleteDraft } = useDrafts(methods);
  const status = useAuthStore(selectStatus);
  const { data: categories, refetch: refreshCategories } = useCategories();
  const initialCategory = useSearchParams().get('category');
  const categoryApplied = useRef(false);
  const { getValues, setValue } = methods;
  useEffect(() => {
    if (!initialCategory || !categories || categoryApplied.current) return;
    categoryApplied.current = true;
    // A saved draft takes precedence over the section the author came from.
    if (getValues('category.name')) return;
    const category = categories.find(({ name }) => name === initialCategory);
    if (category)
      setValue('category', { id: String(category.id), name: category.name });
  }, [categories, getValues, initialCategory, setValue]);
  const mutation = useMutation(postCreateMutation());
  const submitting = useRef(false);

  const signIn = () => {
    if (saveDraft()) {
      router.push(`${AppRouter.auth.login}&from=new-post`);
    } else {
      methods.setError('root.publish', {
        message:
          'Не удалось сохранить черновик. Скопируйте текст перед входом.',
      });
    }
  };

  const publish = async (data: CreatePostTypes) => {
    if (submitting.current || status === 'loading') return;
    if (status !== 'authenticated') return signIn();

    // A draft may reference a section that no longer exists.
    const category = categories?.find(
      ({ name }) => name === data.category.name,
    );
    if (!category) {
      methods.setError('root.publish', {
        message: 'Выберите доступную категорию в редакторе.',
      });
      return;
    }

    submitting.current = true;
    saveDraft();
    try {
      const post = await mutation.mutateAsync({
        body: {
          category: category.name,
          type: apiType[data.type],
          title: data.title,
          contentMd: data.description,
          tags: data.tags,
          files: data.fileUrl,
        },
      });
      if (!Number.isSafeInteger(post?.id) || post.id <= 0) {
        mutation.reset();
        submitting.current = false;
        methods.setError('root.publish', {
          message:
            'Сервер не подтвердил публикацию. Проверьте ленту перед повторной отправкой.',
        });
        return;
      }
      deleteDraft();
      for (const queryKey of [
        postsListQueryKey(),
        tagsListQueryKey(),
        myPostStatsQueryKey(),
        forumOverviewQueryKey(),
        userMeQueryKey(),
      ]) {
        void client.invalidateQueries({ queryKey });
      }
      router.replace(AppRouter.posts.getRoute(String(post.id)));
    } catch (error) {
      submitting.current = false;
      if (
        error &&
        typeof error === 'object' &&
        'message' in error &&
        error.message === 'Unknown category'
      ) {
        void refreshCategories();
        methods.setError('root.publish', {
          message:
            'Раздел больше недоступен. Выберите другую категорию в редакторе.',
        });
        return;
      }
      methods.setError('root.publish', {
        message:
          useAuthStore.getState().status === 'anonymous'
            ? 'Сессия истекла. Войдите снова, чтобы опубликовать пост.'
            : 'Не удалось опубликовать пост. Проверьте соединение и попробуйте ещё раз.',
      });
    }
  };

  return {
    publish,
    deleteDraft,
    signIn,
    status,
    isPublishing: mutation.isPending || mutation.isSuccess,
    hasCategories: Boolean(categories?.length),
  };
}
