import { useEffect, useRef } from 'react';
import { useFormContext } from 'react-hook-form';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  onlineManager,
  useMutation,
  useQueryClient,
} from '@tanstack/react-query';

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

const apiType: Record<PostTypeOption, PostCreateRequest['type']> = {
  discussion: 'Обсуждение',
  question: 'Вопрос',
  guide: 'Гайд',
};

export function usePublishPost(defaults: CreatePostTypes) {
  const router = useRouter();
  const client = useQueryClient();
  const methods = useFormContext<CreatePostTypes>();
  const draft = useDrafts(methods, defaults);
  const status = useAuthStore(selectStatus);
  const { data: categories, refetch: refreshCategories } = useCategories();
  const initialCategory = useSearchParams().get('category');
  const categoryApplied = useRef(false);
  const { getValues, setValue } = methods;
  useEffect(() => {
    if (
      draft.status === 'loading' ||
      draft.status === 'read-error' ||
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
  // A queued mutation could run with another user's cookie after reconnecting.
  const mutation = useMutation({
    ...postCreateMutation(),
    networkMode: 'always',
    retry: false,
    gcTime: 0,
  });
  const submitting = useRef(false);
  // A response from a previous editor must not redirect a new viewer.
  useEffect(
    () => () => {
      submitting.current = false;
    },
    [],
  );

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
      submitting.current ||
      status === 'loading' ||
      draft.status === 'loading' ||
      draft.status === 'conflict'
    )
      return;
    if (status !== 'authenticated') return signIn();
    if (!onlineManager.isOnline()) {
      methods.setError('root.publish', {
        message:
          'Не удалось опубликовать пост. Подключитесь к сети и повторите отправку.',
      });
      return;
    }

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
    const session = useAuthStore.getState();
    const isCurrent = () =>
      submitting.current && useAuthStore.getState() === session;
    void draft.flush();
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
      if (isCurrent()) await draft.clear();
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
      if (isCurrent())
        router.replace(AppRouter.posts.getRoute(String(post.id)));
    } catch (error) {
      submitting.current = false;
      if (useAuthStore.getState().status === 'anonymous') return;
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
          'Не удалось опубликовать пост. Проверьте соединение и попробуйте ещё раз.',
      });
    }
  };

  return {
    publish,
    draft,
    signIn,
    status,
    isPublishing: mutation.isPending || mutation.isSuccess,
    hasCategories: Boolean(categories?.length),
  };
}
