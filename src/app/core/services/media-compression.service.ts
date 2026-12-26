import { Injectable } from '@angular/core';

export interface CompressedImagePair {
  thumb: Blob;
  detail: Blob;
}

@Injectable({ providedIn: 'root' })
export class MediaCompressionService {
  /**
   * Valida que el video dure <= maxSeconds antes de subirlo o enviarlo al worker FFmpeg.
   * Retorna la duración en milisegundos.
   */
  async validateVideoDuration(file: File, maxSeconds = 6): Promise<number> {
    return new Promise((resolve, reject) => {
      const video = document.createElement('video');
      const objectUrl = URL.createObjectURL(file);
      let settled = false;

      const cleanup = () => {
        clearTimeout(timer);
        video.onloadedmetadata = null;
        video.onerror = null;
        URL.revokeObjectURL(objectUrl);
        video.removeAttribute('src');
        video.load();
      };

      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(new Error('Tiempo agotado al inspeccionar el video.'));
      }, 10_000);

      video.preload = 'metadata';
      video.onloadedmetadata = () => {
        if (settled) return;
        settled = true;
        const duration = video.duration;
        cleanup();
        if (!Number.isFinite(duration) || duration <= 0) {
          reject(new Error('No se pudo leer la duración del video.'));
          return;
        }
        if (duration > maxSeconds) {
          reject(new Error(`El video dura ${duration.toFixed(1)}s. Máximo permitido: ${maxSeconds}s.`));
          return;
        }
        resolve(Math.round(duration * 1000));
      };
      video.onerror = () => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(new Error('Archivo de video inválido o formato no soportado.'));
      };
      video.src = objectUrl;
    });
  }

  /**
   * Si existe un worker FFmpeg configurado, intenta comprimir el clip a MP4 720p <= 1.5 MB.
   * Si falla o no responde a tiempo, devuelve null para hacer fallback a subida directa.
   */
  async compressVideoWithWorker(file: File, workerUrl: string, timeoutMs = 25_000): Promise<File | null> {
    const cleanUrl = workerUrl.trim().replace(/\/+$/, '');
    if (!cleanUrl) return null;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(`${cleanUrl}/compress-video`, {
        method: 'POST',
        headers: {
          'Content-Type': file.type || 'video/mp4'
        },
        body: file,
        signal: controller.signal
      });
      if (!response.ok) return null;
      const blob = await response.blob();
      if (!blob.size) return null;
      const baseName = file.name.replace(/\.[^.]+$/, '') || 'clip';
      return new File([blob], `${baseName}.mp4`, { type: 'video/mp4' });
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * Comprime una imagen a WebP en dos resoluciones:
   * - thumb: ~480px de ancho
   * - detail: ~960px de ancho
   */
  async compressProductImage(file: File, quality = 0.82): Promise<CompressedImagePair> {
    const [thumb, detail] = await Promise.all([
      this.compressToWebP(file, 480, quality),
      this.compressToWebP(file, 960, quality)
    ]);
    return { thumb, detail };
  }

  private async compressToWebP(file: File, maxWidth: number, quality: number): Promise<Blob> {
    const bitmap = await createImageBitmap(file);
    try {
      const scale = Math.min(1, maxWidth / bitmap.width);
      const width = Math.max(1, Math.round(bitmap.width * scale));
      const height = Math.max(1, Math.round(bitmap.height * scale));

      if (typeof OffscreenCanvas !== 'undefined') {
        const canvas = new OffscreenCanvas(width, height);
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('No se pudo inicializar el contexto 2D para compresión WebP.');
        ctx.drawImage(bitmap, 0, 0, width, height);
        return await canvas.convertToBlob({ type: 'image/webp', quality });
      }

      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('No se pudo inicializar el canvas 2D para compresión WebP.');
      ctx.drawImage(bitmap, 0, 0, width, height);
      return await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob(
          (blob) => (blob ? resolve(blob) : reject(new Error('No se pudo codificar la imagen en WebP.'))),
          'image/webp',
          quality
        );
      });
    } finally {
      bitmap.close();
    }
  }
}
