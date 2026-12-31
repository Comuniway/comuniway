import { useEffect, useRef } from 'react';
import { useFormContext } from 'react-hook-form';
import { useRouter, useSearchParams } from 'next/navigation';
import { useMutation, useQueryClient } from '@tanstack/react-query';

import type { CreatePostTypes, PostTypeOption } from './create-post.schema';
import { useDrafts } from './useDrafts';

import { useCategories } from '@/entities/category';
import { selectStatus, useAuthStore } from '@/entities/session';
import { invalidateMembers } from '@/entities/user';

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
import { useSiteSettings } from '@/shared/config/site-settings';
import { restrictionMessage } from '@/shared/lib/helpers/accountRestriction';

const apiType: Record<PostTypeOption, PostCreateRequest['type']> = {
  discussion: 'Обсуждение',
  question: 'Вопрос',
  guide: 'Гайд',
};

export function usePublishPost(defaults: CreatePostTypes) {
  const { posts } = useSiteSettings();
  const router = useRouter();
  const client = useQueryClient();
  const methods = useFormContext<CreatePostTypes>();
  const draft = useDrafts(methods, defaults);
  const status = useAuthStore(selectStatus);
  const { data: categories, refetch: refreshCategories } = useCategories();
  const initialCategory = useSearchParams().get('category');
  const categoryApplied = useRef(false);
  const { getValues, setValue, setError } = methods;
  // Saved drafts belong to a section ID. A reused name is not the same section.
  useEffect(() => {
    if (
      !categories ||
      draft.status === 'loading' ||
      draft.status === 'conflict'
    )
      return;
    const saved = getValues('category');
    if (!saved.id) return;
    categoryApplied.current = true;
    const current = categories.find(({ id }) => String(id) === saved.id);
    if (!current) {
      setValue('category', { id: '', name: '' });
      setError('category.id', {
        message: 'Раздел из черновика удалён. Выберите другой.',
      });
    } else if (current.name !== saved.name) {
      setValue('category.name', current.name);
    }
  }, [categories, draft.status, getValues, setValue, setError]);
  useEffect(() => {
    if (
      draft.status === 'loading' ||
      !initialCategory ||
      !categories ||
      categoryApplied.current
    )
      return;
    categoryApplied.current = true;
    // A saved draft takes precedence over the section the author came from.
    if (getValues('category.name')) return;
    const category = categories.find(({ name }) => name === initialCategory);
    if (category)
      setValue('category', { id: String(category.id), name: category.name });
  }, [categories, draft.status, getValues, initialCategory, setValue]);
  const mutation = useMutation(postCreateMutation());
  const submitting = useRef(false);

  const signIn = () => {
    if (draft.transfer()) {
      router.push(`${AppRouter.auth.login}&from=new-post`);
    } else {
      methods.setError('root.publish', {
        message:
          'Не удалось сохранить черновик. Скопируйте текст перед входом.',
      });
    }
  };

  const publish = async (data: CreatePostTypes) => {
    if (
      !posts ||
      submitting.current ||
      status === 'loading' ||
      draft.status === 'loading' ||
      draft.status === 'conflict'
    )
      return;
    if (status !== 'authenticated') return signIn();

    // A draft may reference a section that no longer exists.
    const category = categories?.find(
      ({ id }) => String(id) === data.category.id,
    );
    if (!category) {
      methods.setError('root.publish', {
        message: 'Выберите доступную категорию в редакторе.',
      });
      return;
    }

    submitting.current = true;
    void draft.flush();
    try {
      const post = await mutation.mutateAsync({
        body: {
          category: category.name,
          categoryId: category.id,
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
      await draft.clear();
      invalidateMembers(client);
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
      const restriction = restrictionMessage(error);
      if (restriction) {
        methods.setError('root.publish', { message: restriction });
        return;
      }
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
    canPublish: posts,
    draft,
    signIn,
    status,
    isPublishing: mutation.isPending || mutation.isSuccess,
    hasCategories: Boolean(categories?.length),
  };
}
