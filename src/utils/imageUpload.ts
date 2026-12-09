/**
 * Helper unggah gambar dari penyimpanan perangkat dengan kompresi otomatis
 * via HTML5 Canvas agar aman tersimpan pada database maupun ekspor PDF A4/F4.
 */

export interface ImageUploadOptions {
  maxWidth: number;
  maxHeight: number;
  preserveTransparency?: boolean;
  quality?: number;
  maxDataUrlLength?: number;
}

export function processDeviceImageFile(
  file: File,
  options: ImageUploadOptions,
): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      reject(new Error('Format gambar harus PNG, JPG, atau WebP.'));
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      reject(new Error('Ukuran file gambar maksimal 5 MB sebelum kompresi otomatis.'));
      return;
    }

    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Gagal membaca berkas gambar dari perangkat.'));
    reader.onload = () => {
      const src = typeof reader.result === 'string' ? reader.result : '';
      if (!src) {
        reject(new Error('Data gambar tidak valid.'));
        return;
      }

      const img = new Image();
      img.onerror = () => reject(new Error('Berkas gambar tidak dapat diproses.'));
      img.onload = () => {
        try {
          const ratio = Math.min(
            1,
            options.maxWidth / (img.naturalWidth || options.maxWidth),
            options.maxHeight / (img.naturalHeight || options.maxHeight),
          );
          const targetW = Math.max(1, Math.round((img.naturalWidth || options.maxWidth) * ratio));
          const targetH = Math.max(1, Math.round((img.naturalHeight || options.maxHeight) * ratio));

          const canvas = document.createElement('canvas');
          canvas.width = targetW;
          canvas.height = targetH;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            reject(new Error('Canvas browser tidak tersedia untuk memproses gambar.'));
            return;
          }

          const usePng = Boolean(options.preserveTransparency) && file.type === 'image/png';
          if (!usePng) {
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(0, 0, targetW, targetH);
          }
          ctx.drawImage(img, 0, 0, targetW, targetH);

          const maxLen = options.maxDataUrlLength ?? 240_000;
          let dataUrl = usePng
            ? canvas.toDataURL('image/png')
            : canvas.toDataURL('image/jpeg', options.quality ?? 0.84);

          // If PNG is too large, scale down once or fall back to compressed WebP/JPEG
          if (dataUrl.length > maxLen) {
            dataUrl = canvas.toDataURL('image/webp', 0.82);
          }
          if (dataUrl.length > maxLen) {
            dataUrl = canvas.toDataURL('image/jpeg', 0.76);
          }
          if (dataUrl.length > maxLen) {
            reject(new Error('Gambar terlalu besar setelah kompresi. Gunakan gambar beresolusi lebih kecil.'));
            return;
          }

          resolve(dataUrl);
        } catch {
          reject(new Error('Gagal memproses gambar dari perangkat.'));
        }
      };
      img.src = src;
    };
    reader.readAsDataURL(file);
  });
}
