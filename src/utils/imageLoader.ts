import type { LoadedImage } from '../types/annotation';

const SUPPORTED_MIME_TYPES = new Set(['image/png', 'image/jpeg', 'image/jpg', 'image/webp']);
const SUPPORTED_EXTENSIONS = /\.(png|jpe?g|webp)$/i;

export function isSupportedImageFile(file: File): boolean {
  if (SUPPORTED_MIME_TYPES.has(file.type.toLowerCase())) {
    return true;
  }
  return SUPPORTED_EXTENSIONS.test(file.name);
}

export function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`图片解码失败（${src.slice(0, 32)}），请确认文件格式有效。`));
    img.src = src;
  });
}

export async function loadImageFromFile(file: File): Promise<LoadedImage> {
  if (!isSupportedImageFile(file)) {
    throw new Error(`「${file.name || '未知文件'}」格式不支持，仅支持 PNG、JPG、WebP。`);
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await loadImageElement(objectUrl);
    if (img.naturalWidth === 0 || img.naturalHeight === 0) {
      throw new Error(`「${file.name || '未知文件'}」无法读取有效的图片尺寸。`);
    }
    return {
      src: objectUrl,
      name: file.name || 'clipboard-image.png',
      width: img.naturalWidth,
      height: img.naturalHeight,
      isDemo: false,
      blob: file,
    };
  } catch (err) {
    URL.revokeObjectURL(objectUrl);
    throw err;
  }
}

export function extractImageFromClipboard(
  items: DataTransferItemList | undefined | null
): File | null {
  if (!items) return null;
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    if (item.kind === 'file' && item.type.startsWith('image/')) {
      const file = item.getAsFile();
      if (file) return file;
    }
  }
  return null;
}

export function extractImagesFromDrop(dataTransfer: DataTransfer | null): File[] {
  if (!dataTransfer) return [];
  if (dataTransfer.files && dataTransfer.files.length > 0) {
    return Array.from(dataTransfer.files);
  }
  const single = extractImageFromClipboard(dataTransfer.items);
  return single ? [single] : [];
}
