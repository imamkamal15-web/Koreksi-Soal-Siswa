import {
  preprocessLjkCanvas,
  type PreprocessOptions,
  type PreprocessedImageResult,
} from './imagePreprocessor';
import { detectMultipleChoiceOMR, type OmrDetectionResult } from './omrDetector';

export interface PdfOmrScanOptions {
  preprocessOptions?: PreprocessOptions;
  enableOmr?: boolean;
  totalPgQuestions?: number;
  optionsCount?: number;
}

export interface PdfPageOmrResult {
  prep: PreprocessedImageResult;
  omrResult: OmrDetectionResult | null;
  omrFallbackReason?: string;
}

export interface PdfDocumentSession {
  numPages: number;
  renderPageToCanvas: (pageNumber: number, preferredScale?: number) => Promise<HTMLCanvasElement>;
  renderAndPreprocessPage: (
    pageNumber: number,
    preprocessOptions?: PreprocessOptions
  ) => Promise<PreprocessedImageResult>;
  renderAndPreprocessWithOmr: (
    pageNumber: number,
    options?: PdfOmrScanOptions
  ) => Promise<PdfPageOmrResult>;
  destroy: () => Promise<void>;
}

export async function openPdfForScanning(file: File): Promise<PdfDocumentSession> {
  const [pdfjsLib, workerMod] = await Promise.all([
    import('pdfjs-dist'),
    import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
  ]);
  pdfjsLib.GlobalWorkerOptions.workerSrc = workerMod.default;

  const arrayBuffer = await file.arrayBuffer();
  const loadingTask = pdfjsLib.getDocument({
    data: new Uint8Array(arrayBuffer),
  });
  const pdfDoc = await loadingTask.promise;

  const renderPageToCanvas = async (
    pageNumber: number,
    preferredScale = 2.8
  ): Promise<HTMLCanvasElement> => {
    const page = await pdfDoc.getPage(pageNumber);
    const baseViewport = page.getViewport({ scale: 1 });
    const longestSide = Math.max(baseViewport.width, baseViewport.height) || 842;

    // Render PDF at high scale (2.5 - 3.0) so small PG option bubbles remain razor-sharp,
    // while capping absolute canvas dimension safely under browser canvas limits (3200px)
    const desiredScale = Math.min(3.0, Math.max(2.5, preferredScale));
    const maxSafeScale = 3200 / longestSide;
    const scale = Math.min(desiredScale, Math.max(1.5, maxSafeScale));
    const viewport = page.getViewport({ scale });

    const canvas = document.createElement('canvas');
    canvas.width = Math.round(viewport.width);
    canvas.height = Math.round(viewport.height);
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Gagal membuat kanvas render PDF.');
    }

    // Solid white background fill for transparent PDF pages
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    await page.render({
      canvas,
      canvasContext: ctx,
      viewport,
    }).promise;

    page.cleanup();
    return canvas;
  };

  const renderAndPreprocessPage = async (
    pageNumber: number,
    preprocessOptions: PreprocessOptions = {}
  ): Promise<PreprocessedImageResult> => {
    const rawCanvas = await renderPageToCanvas(pageNumber, 2.8);
    return preprocessLjkCanvas(rawCanvas, {
      maxDim: 2048,
      autoCropCorners: true,
      enhanceContrast: true,
      jpegQuality: 0.90,
      ...preprocessOptions,
    });
  };

  const renderAndPreprocessWithOmr = async (
    pageNumber: number,
    options: PdfOmrScanOptions = {}
  ): Promise<PdfPageOmrResult> => {
    const rawCanvas = await renderPageToCanvas(pageNumber, 2.8);
    const enableOmr = options.enableOmr ?? true;
    const totalPgQuestions = options.totalPgQuestions ?? 0;
    const optionsCount = options.optionsCount ?? 4;

    let omrResult: OmrDetectionResult | null = null;
    let omrFallbackReason: string | undefined;

    if (enableOmr && totalPgQuestions > 0) {
      try {
        omrResult = detectMultipleChoiceOMR(rawCanvas, totalPgQuestions, optionsCount);
      } catch (err: unknown) {
        omrResult = null;
        omrFallbackReason = err instanceof Error ? err.message : String(err);
        console.warn(
          `[OMR PDF Hal. ${pageNumber}] Deteksi 4 sudut OMR gagal, otomatis fallback ke Gemini Vision:`,
          omrFallbackReason
        );
      }
    }

    const prep = preprocessLjkCanvas(rawCanvas, {
      maxDim: 2048,
      autoCropCorners: true,
      enhanceContrast: true,
      jpegQuality: 0.90,
      ...(options.preprocessOptions || {}),
    });

    return {
      prep,
      omrResult,
      omrFallbackReason,
    };
  };

  return {
    numPages: pdfDoc.numPages,
    renderPageToCanvas,
    renderAndPreprocessPage,
    renderAndPreprocessWithOmr,
    destroy: async () => {
      await pdfDoc.cleanup();
      await loadingTask.destroy();
    },
  };
}
