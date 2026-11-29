import { jsPDF } from 'jspdf';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorker from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

// Use the bundled worker instead of a CDN
pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorker;

const yieldToMainThread = () => new Promise((resolve) => setTimeout(resolve, 0));

const isPdfFile = (file) =>
  file?.type === 'application/pdf' || /\.pdf$/i.test(file?.name || '');

const isImageFile = (file) =>
  Boolean(file?.type?.startsWith('image/') || /\.(png|jpe?g|webp|gif)$/i.test(file?.name || ''));

const fileToImage = (file) => {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (e) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = reject;
      img.src = e.target.result;
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
};

const findOptimalQuality = (canvas, targetSizeKb) => {
  if (!targetSizeKb) return canvas.toDataURL('image/jpeg', 0.65);

  const initialData = canvas.toDataURL('image/jpeg', 0.68);
  const initialKb = (initialData.length * 0.75) / 1024;
  if (initialKb * 1.05 <= targetSizeKb) {
    return initialData;
  }

  let minQ = 0.08;
  let maxQ = 0.68;
  let bestDiff = Math.abs(initialKb - targetSizeKb);
  let bestData = initialData;

  for (let i = 0; i < 4; i++) {
    const q = (minQ + maxQ) / 2;
    const data = canvas.toDataURL('image/jpeg', q);
    const sizeKb = (data.length * 0.75) / 1024;

    const diff = Math.abs(sizeKb - targetSizeKb);
    if (diff < bestDiff) {
      bestDiff = diff;
      bestData = data;
    }

    if (sizeKb * 1.05 > targetSizeKb) {
      maxQ = q;
    } else {
      minQ = q;
    }
  }
  return bestData;
};

const loadPdfDocumentWithFallback = async (file) => {
  const bytes = new Uint8Array(await file.arrayBuffer());
  try {
    return await pdfjsLib.getDocument({ data: bytes }).promise;
  } catch (workerErr) {
    console.warn('PDF worker compression init failed, retrying without worker:', workerErr?.message);
    const fallbackBytes = new Uint8Array(await file.arrayBuffer());
    return await pdfjsLib.getDocument({ data: fallbackBytes, disableWorker: true }).promise;
  }
};

const compressImage = async (file, targetSizeKb, originalName, onProgress) => {
  onProgress?.({ stage: 'compressing', detail: `Compressing image ${originalName}...` });
  const img = await fileToImage(file);
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');

  canvas.width = img.width;
  canvas.height = img.height;
  ctx.drawImage(img, 0, 0, img.width, img.height);

  const imgData = findOptimalQuality(canvas, targetSizeKb);
  canvas.width = 0;
  canvas.height = 0;

  const res = await fetch(imgData);
  const blob = await res.blob();

  return new File([blob], originalName, { type: 'image/jpeg' });
};

const compressExistingPdf = async (file, targetSizeKb, originalName, onProgress) => {
  onProgress?.({ stage: 'compressing', detail: `Loading ${originalName} for compression...` });
  const pdfDocument = await loadPdfDocumentWithFallback(file);

  let pdf = null;
  const numPages = pdfDocument.numPages || 1;
  // Distribute target size across all pages, leaving ~8% headroom for PDF container overhead
  const targetPageSizeKb = targetSizeKb ? (targetSizeKb * 0.92) / numPages : null;

  try {
    for (let pageNum = 1; pageNum <= numPages; pageNum++) {
      onProgress?.({
        stage: 'compressing',
        pageNum,
        numPages,
        detail: `Compressing ${originalName} (page ${pageNum} of ${numPages})...`,
      });

      const page = await pdfDocument.getPage(pageNum);
      const viewport = page.getViewport({ scale: 1.35 });

      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d');
      canvas.width = viewport.width;
      canvas.height = viewport.height;

      await page.render({ canvasContext: ctx, viewport }).promise;
      const imgData = findOptimalQuality(canvas, targetPageSizeKb);

      // Free canvas memory immediately to avoid browser tab OOM on long notes
      canvas.width = 0;
      canvas.height = 0;
      page.cleanup?.();

      const orientation = viewport.width > viewport.height ? 'l' : 'p';
      if (!pdf) {
        pdf = new jsPDF({
          orientation,
          unit: 'px',
          format: [viewport.width, viewport.height],
        });
        pdf.addImage(imgData, 'JPEG', 0, 0, viewport.width, viewport.height);
      } else {
        pdf.addPage([viewport.width, viewport.height], orientation);
        pdf.addImage(imgData, 'JPEG', 0, 0, viewport.width, viewport.height);
      }

      // Yield to browser UI thread so spinner & progress text update smoothly
      await yieldToMainThread();
    }

    const pdfBlob = pdf.output('blob');
    // Keep original file if flattening actually increased size while original already fits under 24 MB
    if (pdfBlob.size > file.size && file.size <= 24 * 1024 * 1024) {
      return file;
    }

    return new File([pdfBlob], originalName, { type: 'application/pdf' });
  } finally {
    await pdfDocument.destroy?.().catch?.(() => {});
  }
};

export const compressAndConvertToPdf = async (file, targetSizeKb = null, onProgress = null) => {
  if (isImageFile(file)) {
    return await compressImage(file, targetSizeKb, file.name, onProgress);
  }

  if (isPdfFile(file)) {
    return await compressExistingPdf(file, targetSizeKb, file.name, onProgress);
  }

  return file;
};
