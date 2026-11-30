import { getDownloadURL, ref, uploadBytes } from 'firebase/storage';
import { auth, isBootstrappedAdminUser, storage } from './firebase';
import { readStoredAdminSessionToken } from '../services/firestoreStore';

export const STORAGE_RULES_STALE_EVENT = 'bt-storage-rules-stale';

export const ACCEPTED_IMAGE_TYPES = [
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/avif',
];

export const ACCEPTED_VIDEO_TYPES = [
  'video/mp4',
  'video/webm',
  'video/quicktime',
  'video/ogg',
];

export const MAX_IMAGE_INPUT_BYTES = 20 * 1024 * 1024; // 20 MB raw before resize
export const MAX_VIDEO_INPUT_BYTES = 50 * 1024 * 1024; // 50 MB

export interface UploadedMediaResult {
  mediaType: 'image' | 'video';
  mediaUrl: string;
  thumbnailUrl: string;
  storagePath: string;
  thumbnailStoragePath: string;
  width?: number;
  height?: number;
  originalSizeBytes: number;
  optimizedSizeBytes: number;
}

export function detectMediaKind(file: File): 'image' | 'video' | null {
  const mime = (file.type || '').toLowerCase();
  if (mime.startsWith('image/') || /\.(jpe?g|png|webp|avif)$/i.test(file.name)) {
    return 'image';
  }
  if (mime.startsWith('video/') || /\.(mp4|webm|mov|m4v|ogv)$/i.test(file.name)) {
    return 'video';
  }
  return null;
}

export async function optimizeImageFile(
  file: File,
  maxDimension = 1440,
  quality = 0.84
): Promise<{ blob: Blob; ext: string; mime: string; width: number; height: number }> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Não foi possível decodificar a imagem selecionada.'));
      el.src = objectUrl;
    });

    const srcW = img.naturalWidth || 1200;
    const srcH = img.naturalHeight || 900;
    const scale = Math.min(1, maxDimension / Math.max(srcW, srcH));
    const targetW = Math.max(1, Math.round(srcW * scale));
    const targetH = Math.max(1, Math.round(srcH * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      return {
        blob: file,
        ext: 'jpg',
        mime: file.type || 'image/jpeg',
        width: srcW,
        height: srcH,
      };
    }

    ctx.drawImage(img, 0, 0, targetW, targetH);

    const webpBlob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), 'image/webp', quality)
    );
    if (webpBlob && webpBlob.size > 0) {
      return { blob: webpBlob, ext: 'webp', mime: 'image/webp', width: targetW, height: targetH };
    }

    const jpegBlob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), 'image/jpeg', quality)
    );
    if (jpegBlob && jpegBlob.size > 0) {
      return { blob: jpegBlob, ext: 'jpg', mime: 'image/jpeg', width: targetW, height: targetH };
    }

    return {
      blob: file,
      ext: 'jpg',
      mime: file.type || 'image/jpeg',
      width: targetW,
      height: targetH,
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export async function generateVideoThumbnailBlob(file: File): Promise<Blob | null> {
  if (typeof document === 'undefined') return null;
  const objectUrl = URL.createObjectURL(file);
  try {
    return await new Promise<Blob | null>((resolve) => {
      const video = document.createElement('video');
      video.preload = 'metadata';
      video.muted = true;
      video.playsInline = true;
      let settled = false;

      const finish = (blob: Blob | null) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        video.removeAttribute('src');
        resolve(blob);
      };

      const timer = window.setTimeout(() => finish(null), 4500);

      video.onerror = () => finish(null);

      video.onloadeddata = () => {
        const duration = Number.isFinite(video.duration) ? video.duration : 0;
        const seekTarget = duration > 0.6 ? Math.min(0.8, duration * 0.25) : 0;
        if (seekTarget > 0) {
          video.currentTime = seekTarget;
        } else {
          captureFrame();
        }
      };

      const captureFrame = () => {
        try {
          const vw = video.videoWidth || 640;
          const vh = video.videoHeight || 360;
          const maxSide = 720;
          const scale = Math.min(1, maxSide / Math.max(vw, vh));
          const canvas = document.createElement('canvas');
          canvas.width = Math.max(1, Math.round(vw * scale));
          canvas.height = Math.max(1, Math.round(vh * scale));
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            finish(null);
            return;
          }
          ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
          canvas.toBlob(
            (b) => finish(b && b.size > 0 ? b : null),
            'image/jpeg',
            0.8
          );
        } catch {
          finish(null);
        }
      };

      video.onseeked = captureFrame;
      video.src = objectUrl;
    });
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

async function uploadBlobToExpressApi(
  blob: Blob,
  filename: string
): Promise<{ url: string; path: string } | null> {
  const token = readStoredAdminSessionToken();
  const idToken = await auth.currentUser?.getIdToken().catch(() => null);
  const headers: Record<string, string> = {
    'Content-Type': blob.type || 'application/octet-stream',
    'x-upload-filename': filename,
  };
  if (token) headers['x-admin-session'] = token;
  if (idToken) headers.Authorization = `Bearer ${idToken}`;

  try {
    const res = await fetch('/api/meus-clientes/upload', {
      method: 'POST',
      headers,
      body: blob,
    });
    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) return null;
    const data = (await res.json()) as { url?: string; storagePath?: string; error?: string };
    if (!res.ok || !data.url) {
      throw new Error(data.error || 'Falha no envio da mídia para o servidor.');
    }
    return { url: data.url, path: data.storagePath || '' };
  } catch {
    return null;
  }
}

function notifyStorageRulesStale(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(STORAGE_RULES_STALE_EVENT));
  }
}

export async function uploadClientMediaFile(
  file: File,
  mediaId: string
): Promise<UploadedMediaResult> {
  const kind = detectMediaKind(file);
  if (!kind) {
    throw new Error('Formato não suportado. Envie fotos (JPG, PNG, WebP) ou vídeos (MP4, WebM, MOV).');
  }

  if (kind === 'image' && file.size > MAX_IMAGE_INPUT_BYTES) {
    throw new Error('A foto excede o limite de 20 MB.');
  }
  if (kind === 'video' && file.size > MAX_VIDEO_INPUT_BYTES) {
    throw new Error('O vídeo excede o limite de 50 MB.');
  }

  const isFirebaseAdmin = isBootstrappedAdminUser(
    auth.currentUser?.email,
    auth.currentUser?.emailVerified
  );

  if (kind === 'image') {
    const optimized = await optimizeImageFile(file);
    const filename = `${mediaId}.${optimized.ext}`;
    const storagePath = `meus-clientes/media/${filename}`;

    if (isFirebaseAdmin) {
      try {
        const storageRef = ref(storage, storagePath);
        await uploadBytes(storageRef, optimized.blob, {
          contentType: optimized.mime,
          cacheControl: 'public, max-age=31536000',
        });
        const downloadUrl = await getDownloadURL(storageRef);
        return {
          mediaType: 'image',
          mediaUrl: downloadUrl,
          thumbnailUrl: downloadUrl,
          storagePath,
          thumbnailStoragePath: storagePath,
          width: optimized.width,
          height: optimized.height,
          originalSizeBytes: file.size,
          optimizedSizeBytes: optimized.blob.size,
        };
      } catch (err) {
        notifyStorageRulesStale();
        const apiFallback = await uploadBlobToExpressApi(optimized.blob, filename);
        if (apiFallback) {
          return {
            mediaType: 'image',
            mediaUrl: apiFallback.url,
            thumbnailUrl: apiFallback.url,
            storagePath: apiFallback.path,
            thumbnailStoragePath: apiFallback.path,
            width: optimized.width,
            height: optimized.height,
            originalSizeBytes: file.size,
            optimizedSizeBytes: optimized.blob.size,
          };
        }
        const msg = err instanceof Error ? err.message : String(err);
        throw new Error(
          `Não foi possível enviar a foto para o Firebase Storage (${msg}). Ative o Storage e publique o arquivo storage.rules no Firebase Console.`
        );
      }
    }

    const apiUpload = await uploadBlobToExpressApi(optimized.blob, filename);
    if (apiUpload) {
      return {
        mediaType: 'image',
        mediaUrl: apiUpload.url,
        thumbnailUrl: apiUpload.url,
        storagePath: apiUpload.path,
        thumbnailStoragePath: apiUpload.path,
        width: optimized.width,
        height: optimized.height,
        originalSizeBytes: file.size,
        optimizedSizeBytes: optimized.blob.size,
      };
    }

    throw new Error(
      'Hospedagem estática detectada: conecte sua conta Google Admin para enviar fotos para o Firebase Storage.'
    );
  }

  // Video path
  const extMatch = file.name.match(/\.([a-z0-9]+)$/i);
  const ext = extMatch ? extMatch[1].toLowerCase() : 'mp4';
  const filename = `${mediaId}.${ext}`;
  const storagePath = `meus-clientes/videos/${filename}`;
  const thumbFilename = `${mediaId}_thumb.jpg`;
  const thumbPath = `meus-clientes/thumbs/${thumbFilename}`;
  const thumbBlob = await generateVideoThumbnailBlob(file);

  if (isFirebaseAdmin) {
    try {
      const videoRef = ref(storage, storagePath);
      await uploadBytes(videoRef, file, {
        contentType: file.type || 'video/mp4',
        cacheControl: 'public, max-age=31536000',
      });
      const videoUrl = await getDownloadURL(videoRef);

      let thumbnailUrl = '';
      if (thumbBlob) {
        const thumbRef = ref(storage, thumbPath);
        await uploadBytes(thumbRef, thumbBlob, {
          contentType: 'image/jpeg',
          cacheControl: 'public, max-age=31536000',
        });
        thumbnailUrl = await getDownloadURL(thumbRef);
      }

      return {
        mediaType: 'video',
        mediaUrl: videoUrl,
        thumbnailUrl,
        storagePath,
        thumbnailStoragePath: thumbnailUrl ? thumbPath : '',
        originalSizeBytes: file.size,
        optimizedSizeBytes: file.size,
      };
    } catch (err) {
      notifyStorageRulesStale();
      const apiVideo = await uploadBlobToExpressApi(file, filename);
      if (apiVideo) {
        const apiThumb = thumbBlob
          ? await uploadBlobToExpressApi(thumbBlob, thumbFilename)
          : null;
        return {
          mediaType: 'video',
          mediaUrl: apiVideo.url,
          thumbnailUrl: apiThumb?.url || '',
          storagePath: apiVideo.path,
          thumbnailStoragePath: apiThumb?.path || '',
          originalSizeBytes: file.size,
          optimizedSizeBytes: file.size,
        };
      }
      const msg = err instanceof Error ? err.message : String(err);
      throw new Error(
        `Não foi possível enviar o vídeo para o Firebase Storage (${msg}). Ative o Storage e publique o arquivo storage.rules no Firebase Console.`
      );
    }
  }

  const apiVideo = await uploadBlobToExpressApi(file, filename);
  if (apiVideo) {
    const apiThumb = thumbBlob
      ? await uploadBlobToExpressApi(thumbBlob, thumbFilename)
      : null;
    return {
      mediaType: 'video',
      mediaUrl: apiVideo.url,
      thumbnailUrl: apiThumb?.url || '',
      storagePath: apiVideo.path,
      thumbnailStoragePath: apiThumb?.path || '',
      originalSizeBytes: file.size,
      optimizedSizeBytes: file.size,
    };
  }

  throw new Error(
    'Hospedagem estática detectada: conecte sua conta Google Admin para enviar vídeos para o Firebase Storage.'
  );
}
