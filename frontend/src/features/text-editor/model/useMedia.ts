'use client';

import { ClipboardEvent, DragEvent, useState } from 'react';
import { useMutation } from '@tanstack/react-query';

import { mediaUploadMutation } from '@/shared/api/generated/@tanstack/react-query.gen';
import { useSiteSettings } from '@/shared/config/site-settings';

export const useMedia = (
  onUploadSuccess?: (url: string, alt: string) => void,
) => {
  const [isDragging, setIsDragging] = useState(false);
  const { images, uploadLimitMiB } = useSiteSettings();
  const [uploadError, setUploadError] = useState('');
  const { mutateAsync: uploadMedia, isPending } = useMutation(
    mediaUploadMutation(),
  );

  const uploadFile = async (file: File) => {
    if (!images || isPending) return;
    if (file.size > uploadLimitMiB * 1024 * 1024) {
      setUploadError(`Выберите изображение размером до ${uploadLimitMiB} МБ.`);
      return;
    }
    setUploadError('');
    try {
      const response = await uploadMedia({
        body: { content: file },
      });

      if (response?.url && onUploadSuccess) {
        onUploadSuccess(response.url, response.fileName || 'image');
      }
      return response;
    } catch {
      setUploadError('Не удалось загрузить изображение. Попробуйте ещё раз.');
    }
  };

  // 2. Обработчик вставки
  const handlePaste = async (event: ClipboardEvent<HTMLTextAreaElement>) => {
    const items = Array.from(event.clipboardData.items);
    const imageItem = items.find((item) => item.type.startsWith('image/'));

    if (imageItem) {
      event.preventDefault(); // Останавливаем текст, если это картинка
      const file = imageItem.getAsFile();
      if (file) await uploadFile(file);
    }
  };

  // 3. Обработчики Drag-and-Drop
  const handleDragOver = (event: DragEvent<HTMLTextAreaElement>) => {
    event.preventDefault();
    setIsDragging(images);
  };

  const handleDragLeave = (event: DragEvent<HTMLTextAreaElement>) => {
    event.preventDefault();
    setIsDragging(false);
  };

  const handleDrop = async (event: DragEvent<HTMLTextAreaElement>) => {
    event.preventDefault();
    setIsDragging(false);

    const files = Array.from(event.dataTransfer.files);
    const imageFile = files.find((file) => file.type.startsWith('image/'));

    if (imageFile) {
      await uploadFile(imageFile);
    }
  };

  return {
    handleDrop,
    handleDragLeave,
    handleDragOver,
    handlePaste,
    isDragging,
    uploadError: images
      ? uploadError
      : 'Загрузка изображений временно отключена.',
    isUploading: isPending,
  };
};
