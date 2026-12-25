import { Injectable } from '@angular/core';

export interface CompressedImagePair {
  thumb: Blob;
  detail: Blob;
}

@Injectable({ providedIn: 'root' })
export class MediaCompressionService {
  /**
   * Valida que el video dure <= 6 segundos antes de subirlo al worker FFmpeg.
   * Retorna la duración en milisegundos.
   */
  async validateVideoDuration(file: File, maxSeconds = 6): Promise<number> {
    return new Promise((resolve, reject) => {
      const video = document.createElement('video');
      video.preload = 'metadata';
      video.onloadedmetadata = () => {
        URL.revokeObjectURL(video.src);
        if (!Number.isFinite(video.duration) || video.duration <= 0) {
          reject(new Error('No se pudo leer la duración del video.'));
          return;
        }
        if (video.duration > maxSeconds) {
          reject(new Error(`El video dura ${video.duration.toFixed(1)}s. Máximo permitido: ${maxSeconds}s.`));
          return;
        }
        resolve(Math.round(video.duration * 1000));
      };
      video.onerror = () => {
        URL.revokeObjectURL(video.src);
        reject(new Error('Archivo de video inválido o formato no soportado.'));
      };
      video.src = URL.createObjectURL(file);
    });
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
    const scale = Math.min(1, maxWidth / bitmap.width);
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));

    const canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      bitmap.close();
      throw new Error('No se pudo inicializar el contexto 2D para compresión WebP.');
    }

    ctx.drawImage(bitmap, 0, 0, width, height);
    bitmap.close();
    return canvas.convertToBlob({ type: 'image/webp', quality });
  }
}
