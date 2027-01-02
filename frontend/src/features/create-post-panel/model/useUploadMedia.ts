import { useState } from 'react';
import { useFormContext } from 'react-hook-form';
import { useMutation } from '@tanstack/react-query';

import type { CreatePostTypes } from './create-post.schema';

import { mediaUploadMutation } from '@/shared/api/generated/@tanstack/react-query.gen';
import { useSiteSettings } from '@/shared/config/site-settings';
import { isMediaUrl } from '@/shared/guards/isMediaUrl';

export const useUploadMedia = () => {
  const { images, uploadLimitMiB } = useSiteSettings();
  const {
    getValues,
    setValue,
    formState: { isSubmitting },
  } = useFormContext<CreatePostTypes>();
  const [error, setError] = useState<string | null>(null);
  const { mutateAsync } = useMutation(mediaUploadMutation());
  const [isUploading, setUploading] = useState(false);

  const uploadFiles = async (files: File[]) => {
    if (!images || !files.length || isUploading || isSubmitting) return;

    const oversized = files.find(
      (file) => file.size > uploadLimitMiB * 1024 * 1024,
    );
    if (oversized) {
      setError(
        `Файл «${oversized.name}» превышает ${uploadLimitMiB} МБ. Выберите файлы заново.`,
      );
      return;
    }

    setError(null);
    setUploading(true);
    try {
      // The mutation's isPending only tracks the last file in a batch.
      const results = await Promise.allSettled(
        files.map((content) => mutateAsync({ body: { content } })),
      );
      const urls = new Set(getValues('fileUrl'));
      const failed: string[] = [];
      results.forEach((result, index) => {
        if (
          result.status === 'fulfilled' &&
          result.value?.url &&
          isMediaUrl(result.value.url)
        ) {
          urls.add(result.value.url);
        } else {
          failed.push(files[index].name);
        }
      });
      setValue('fileUrl', [...urls], {
        shouldValidate: true,
        shouldDirty: true,
      });
      if (failed.length)
        setError(
          `Не удалось загрузить ${failed.join(', ')}. Попробуйте ещё раз.`,
        );
    } finally {
      setUploading(false);
    }
  };

  const handleFileChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    void uploadFiles(Array.from(event.target.files ?? []));
    event.target.value = '';
  };

  const handleDragOver = (event: React.DragEvent<HTMLElement>) => {
    event.preventDefault();
    event.stopPropagation();
  };

  const handleDrop = (event: React.DragEvent<HTMLElement>) => {
    handleDragOver(event);
    void uploadFiles(Array.from(event.dataTransfer.files));
  };

  return {
    enabled: images,
    uploadLimitMiB,
    isUploading,
    error,
    clearError: () => setError(null),
    handleFileChange,
    handleDrop,
    handleDragOver,
  };
};
