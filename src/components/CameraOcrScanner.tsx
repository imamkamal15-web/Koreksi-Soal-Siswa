import React, { useState, useRef, useEffect, useCallback } from 'react';
import { QuestionItem, StudentSubmission } from '../types/grader';
import {
  Camera,
  RefreshCw,
  Sparkles,
  CheckCircle2,
  AlertCircle,
  Upload,
  Printer,
  FileCheck,
  RotateCcw,
  UserCheck,
  VideoOff,
  ScanText,
  FileText,
  Zap,
  Crop,
  SlidersHorizontal,
  StopCircle,
  AlertTriangle,
  Crosshair,
} from 'lucide-react';
import {
  preprocessLjkCanvas,
  preprocessLjkDataUrl,
  type PreprocessedImageResult,
} from '../services/imagePreprocessor';
import { openPdfForScanning } from '../services/pdfScanner';
import { detectMultipleChoiceOMR, type OmrDetectionResult } from '../services/omrDetector';
import {
  normalizeOcrExtraction,
  computePgOmrLayoutParams,
  mergeOmrIntoExtraction,
  type PgOmrLayoutParams,
} from '../services/ocrCleaner';

function loadDataUrlToCanvas(sourceUrl: string): Promise<HTMLCanvasElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const w = img.naturalWidth || img.width;
        const h = img.naturalHeight || img.height;
        if (!w || !h) {
          resolve(null);
          return;
        }
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(null);
          return;
        }
        ctx.drawImage(img, 0, 0, w, h);
        resolve(canvas);
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = sourceUrl;
  });
}

interface CameraOcrScannerProps {
  questions: QuestionItem[];
  onAddSubmission: (submission: StudentSubmission) => void;
  onOpenTemplateModal: () => void;
  onSendToOcrText?: (text: string) => void;
  existingCount: number;
}

interface PdfBatchState {
  fileName: string;
  currentPage: number;
  totalPages: number;
  savedCount: number;
  failedPages: { page: number; reason: string }[];
  isRunning: boolean;
}

export const CameraOcrScanner: React.FC<CameraOcrScannerProps> = ({
  questions,
  onAddSubmission,
  onOpenTemplateModal,
  onSendToOcrText,
  existingCount,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const pdfCancelRef = useRef(false);
  const autoScanCounterRef = useRef(existingCount);
  const onAddSubmissionRef = useRef(onAddSubmission);

  useEffect(() => {
    autoScanCounterRef.current = existingCount;
  }, [existingCount]);

  useEffect(() => {
    onAddSubmissionRef.current = onAddSubmission;
  }, [onAddSubmission]);

  const [isCameraActive, setIsCameraActive] = useState(false);
  const [isStartingCamera, setIsStartingCamera] = useState(false);
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [ocrError, setOcrError] = useState<string | null>(null);
  const [isCapturing, setIsCapturing] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [capturedImage, setCapturedImage] = useState<string | null>(null);
  const [preprocessInfo, setPreprocessInfo] = useState<string | null>(null);

  // Teacher Productivity & Preprocessing Options
  const [autoBatchScan, setAutoBatchScan] = useState(false);
  const [usePrecisionOmr, setUsePrecisionOmr] = useState(true);
  const [autoCropCorners, setAutoCropCorners] = useState(true);
  const [enhanceContrast, setEnhanceContrast] = useState(true);

  // PDF Multi-page batch progress
  const [pdfBatch, setPdfBatch] = useState<PdfBatchState | null>(null);

  // Result from scanning (shown when autoBatchScan is OFF or user wants review)
  const [extractedResult, setExtractedResult] = useState<{
    studentName: string;
    nisn: string;
    answers: Record<string, string>;
    needsReviewMap: Record<string, string>;
    notes: string;
  } | null>(null);

  const [scanSuccessMessage, setScanSuccessMessage] = useState<string | null>(null);

  const stopCameraTracks = useCallback(() => {
    try {
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((track) => {
          try {
            track.stop();
          } catch {
            // ignore track stop errors
          }
        });
        streamRef.current = null;
      }
      if (videoRef.current) {
        videoRef.current.srcObject = null;
      }
    } catch {
      // ignore cleanup errors
    }
    setIsCameraActive(false);
  }, []);

  useEffect(() => {
    return () => {
      pdfCancelRef.current = true;
      stopCameraTracks();
    };
  }, [stopCameraTracks]);

  useEffect(() => {
    if (isCameraActive && streamRef.current && videoRef.current && !capturedImage) {
      const video = videoRef.current;
      if (video.srcObject !== streamRef.current) {
        video.srcObject = streamRef.current;
      }
      video.play().catch((err) => {
        console.warn('Video autoplay warning:', err);
      });
    }
  }, [isCameraActive, capturedImage]);

  const showQuickSuccess = (msg: string) => {
    setScanSuccessMessage(msg);
    window.setTimeout(() => {
      setScanSuccessMessage((prev) => (prev === msg ? null : prev));
    }, 2800);
  };

  // Start Camera ONLY when user clicks button
  const startCamera = async (mode: 'environment' | 'user' = facingMode) => {
    setIsStartingCamera(true);
    setCameraError(null);
    setOcrError(null);
    stopCameraTracks();

    try {
      if (
        typeof navigator === 'undefined' ||
        !navigator.mediaDevices ||
        !navigator.mediaDevices.getUserMedia
      ) {
        setCameraError(
          'Browser atau mode pratinjau ini tidak mengizinkan kamera langsung. Silakan gunakan tombol "Pilih Foto" atau "Unggah PDF".'
        );
        return;
      }

      let newStream: MediaStream | null = null;
      try {
        // Prefer 2K / Full HD 1080p with continuous autofocus
        newStream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: mode },
            width: { ideal: 2048, min: 1280 },
            height: { ideal: 1152, min: 720 },
            advanced: [{ focusMode: 'continuous' } as unknown as MediaTrackConstraintSet],
          },
          audio: false,
        });
      } catch {
        try {
          newStream = await navigator.mediaDevices.getUserMedia({
            video: {
              facingMode: { ideal: mode },
              width: { ideal: 1920, min: 1280 },
              height: { ideal: 1080, min: 720 },
            },
            audio: false,
          });
        } catch {
          newStream = await navigator.mediaDevices.getUserMedia({
            video: true,
            audio: false,
          });
        }
      }

      // Attempt continuous autofocus constraint on active video track if supported
      const videoTrack = newStream.getVideoTracks()[0];
      if (videoTrack && typeof videoTrack.getCapabilities === 'function') {
        try {
          const caps = videoTrack.getCapabilities() as { focusMode?: string[] };
          if (Array.isArray(caps.focusMode) && caps.focusMode.includes('continuous')) {
            await videoTrack.applyConstraints({
              advanced: [{ focusMode: 'continuous' } as unknown as MediaTrackConstraintSet],
            });
          }
        } catch {
          // ignore unsupported continuous focus constraints
        }
      }

      streamRef.current = newStream;
      setIsCameraActive(true);
      if (videoRef.current) {
        videoRef.current.srcObject = newStream;
        await videoRef.current.play().catch(() => {});
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      setCameraError(
        `Kamera tidak dapat diakses (${msg || 'Izin ditolak / diblokir'}). Anda tetap bisa memindai menggunakan tombol "Unggah Foto LJK" atau "Unggah PDF Scanner".`
      );
      setIsCameraActive(false);
    } finally {
      setIsStartingCamera(false);
    }
  };

  const toggleFacingMode = () => {
    const nextMode = facingMode === 'environment' ? 'user' : 'environment';
    setFacingMode(nextMode);
    if (isCameraActive) {
      startCamera(nextMode);
    }
  };

  // Core API call to /api/grader/scan-camera-image
  // Jika omrResult tersedia: Gemini HANYA membaca Identitas Siswa & soal Non-PG (Isian/Esai/dll).
  // Jika omrResult null (fallback / mode OMR dimatikan): Gemini membaca seluruh soal seperti semula.
  const callScanApi = useCallback(
    async (
      base64Image: string,
      seqNumber?: number,
      sourceType: 'camera' | 'image' | 'pdf' = 'camera',
      omrBundle?: {
        omrResult: OmrDetectionResult | null;
        layout: PgOmrLayoutParams;
        fallbackReason?: string;
      }
    ) => {
      const omrResult = omrBundle?.omrResult ?? null;
      const layout = omrBundle?.layout ?? computePgOmrLayoutParams(questions);
      const omrHandledPg = Boolean(omrResult);
      const targetQuestionsForAi = omrHandledPg ? layout.nonPgQuestions : questions;

      const questionSchemaList = targetQuestionsForAi.map((q) => ({
        number: q.number,
        type: q.type,
        bsCount: q.type === 'bs' ? q.bsStatements?.length || 2 : undefined,
        optionCount:
          q.type === 'pg' || q.type === 'pgk'
            ? q.type === 'pgk'
              ? q.pgkOptions?.length || 4
              : q.options?.length || 4
            : undefined,
      }));

      const res = await fetch('/api/grader/scan-camera-image', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          imageBase64: base64Image,
          expectedQuestionCount: questions.length || 30,
          sourceType,
          omrHandledPg,
          questionSchemaList,
        }),
      });

      const data = await res.json().catch(() => null);

      if (!res.ok || !data || !data.success) {
        const errText =
          data?.message ||
          (res.status === 404
            ? 'Endpoint /api/grader/scan-camera-image mengembalikan 404. Pastikan Serverless Function Vercel & GEMINI_API_KEY aktif.'
            : `Server OCR merespons HTTP ${res.status}`);
        throw new Error(errText);
      }

      const fallbackIdx = seqNumber ?? autoScanCounterRef.current + 1;
      const geminiNormalized = normalizeOcrExtraction(
        data,
        targetQuestionsForAi,
        fallbackIdx
      );

      if (omrHandledPg) {
        return mergeOmrIntoExtraction(
          geminiNormalized,
          omrResult,
          layout,
          omrBundle?.fallbackReason
        );
      }

      return omrBundle?.fallbackReason
        ? {
            ...geminiNormalized,
            notes: `${geminiNormalized.notes} (OMR Fallback ke AI Vision: ${omrBundle.fallbackReason})`,
          }
        : geminiNormalized;
    },
    [questions]
  );

  // Process a single preprocessed image (handles both review mode and Auto-Next Batch mode)
  const processSingleImage = useCallback(
    async (
      prep: PreprocessedImageResult,
      sourceType: 'camera' | 'image' | 'pdf' = 'camera',
      omrBundle?: {
        omrResult: OmrDetectionResult | null;
        layout: PgOmrLayoutParams;
        fallbackReason?: string;
      }
    ) => {
      setIsProcessing(true);
      setOcrError(null);
      setExtractedResult(null);
      setPreprocessInfo(
        omrBundle?.omrResult
          ? `${prep.note} · OMR Presisi (${omrBundle.omrResult.totalQuestions} PG)`
          : prep.note
      );

      try {
        const result = await callScanApi(prep.dataUrl, undefined, sourceType, omrBundle);

        if (autoBatchScan) {
          autoScanCounterRef.current += 1;
          const newSubmission: StudentSubmission = {
            id: `cam_std_${Date.now()}_${autoScanCounterRef.current}`,
            name: result.studentName,
            nisn: result.nisn,
            answers: result.answers,
            needsReviewMap: result.needsReviewMap,
          };
          onAddSubmission(newSubmission);
          const flagCount = Object.keys(result.needsReviewMap).length;
          showQuickSuccess(
            flagCount > 0
              ? `Tersimpan otomatis: ${result.studentName} (${flagCount} nomor ditandai Perlu Cek)`
              : `Tersimpan otomatis: ${result.studentName} (${result.nisn})`
          );
          setCapturedImage(null);
          setExtractedResult(null);
        } else {
          setExtractedResult(result);
        }
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        setOcrError(msg);
      } finally {
        setIsProcessing(false);
      }
    },
    [autoBatchScan, callScanApi, onAddSubmission]
  );

  // Capture Frame from Video at native high resolution (up to 2048px)
  const handleCapture = async () => {
    const video = videoRef.current;
    if (!video || !isCameraActive) {
      setCameraError(
        'Kamera belum siap. Silakan aktifkan kamera atau unggah foto/PDF lembar jawaban.'
      );
      return;
    }

    const vWidth = video.videoWidth || 1280;
    const vHeight = video.videoHeight || 720;
    if (vWidth === 0 || vHeight === 0) {
      setCameraError(
        'Gambar kamera masih kosong. Tunggu 1-2 detik hingga gambar kamera tampil lalu potret lagi.'
      );
      return;
    }

    setIsCapturing(true);
    setOcrError(null);
    try {
      const rawCanvas = document.createElement('canvas');
      rawCanvas.width = vWidth;
      rawCanvas.height = vHeight;
      const ctx = rawCanvas.getContext('2d');
      if (!ctx) {
        setIsCapturing(false);
        setCameraError('Peramban gagal memproses kanvas gambar kamera.');
        return;
      }

      ctx.drawImage(video, 0, 0, vWidth, vHeight);

      const layout = computePgOmrLayoutParams(questions);
      let omrResult: OmrDetectionResult | null = null;
      let fallbackReason: string | undefined;

      if (usePrecisionOmr && layout.totalBubbleSlotsForPg > 0) {
        try {
          omrResult = detectMultipleChoiceOMR(
            rawCanvas,
            layout.totalBubbleSlotsForPg,
            layout.optionsCount
          );
        } catch (omrErr: unknown) {
          omrResult = null;
          fallbackReason = omrErr instanceof Error ? omrErr.message : String(omrErr);
          console.warn(
            '[OMR Kamera] Deteksi 4 sudut OMR gagal, fallback ke Gemini Vision:',
            fallbackReason
          );
        }
      }

      const prep = preprocessLjkCanvas(rawCanvas, {
        maxDim: 2048,
        autoCropCorners,
        enhanceContrast,
      });

      setCapturedImage(prep.dataUrl);
      setIsCapturing(false);
      await processSingleImage(prep, 'camera', {
        omrResult,
        layout,
        fallbackReason,
      });
    } catch (err: unknown) {
      setIsCapturing(false);
      const msg = err instanceof Error ? err.message : String(err);
      setCameraError(`Gagal mengambil gambar dari kamera: ${msg}`);
    }
  };

  // Multi-page PDF batch scan handler (Scale 2.5-3.0 + omrDetector.ts + imagePreprocessor.ts + Safe Gemini Fallback)
  const handlePdfFile = async (file: File) => {
    setCameraError(null);
    setOcrError(null);
    setExtractedResult(null);
    setCapturedImage(null);
    pdfCancelRef.current = false;

    let session: Awaited<ReturnType<typeof openPdfForScanning>> | null = null;
    try {
      session = await openPdfForScanning(file);
      const totalPages = session.numPages;

      if (totalPages === 0) {
        setOcrError('File PDF kosong atau tidak memiliki halaman.');
        return;
      }

      const layout = computePgOmrLayoutParams(questions);

      // Single-page PDF when Auto-Next Batch is OFF goes straight to normal preview/review
      if (totalPages === 1 && !autoBatchScan) {
        setIsProcessing(true);
        const { prep, omrResult, omrFallbackReason } =
          await session.renderAndPreprocessWithOmr(1, {
            preprocessOptions: {
              maxDim: 2048,
              autoCropCorners,
              enhanceContrast,
              jpegQuality: 0.90,
            },
            enableOmr: usePrecisionOmr,
            totalPgQuestions: layout.totalBubbleSlotsForPg,
            optionsCount: layout.optionsCount,
          });
        setCapturedImage(prep.dataUrl);
        await processSingleImage(prep, 'pdf', {
          omrResult,
          layout,
          fallbackReason: omrFallbackReason,
        });
        return;
      }

      // Multi-page PDF sequential batch scanning
      setPdfBatch({
        fileName: file.name,
        currentPage: 1,
        totalPages,
        savedCount: 0,
        failedPages: [],
        isRunning: true,
      });

      let saved = 0;
      const failed: { page: number; reason: string }[] = [];

      for (let pageNum = 1; pageNum <= totalPages; pageNum++) {
        if (pdfCancelRef.current) break;

        setPdfBatch({
          fileName: file.name,
          currentPage: pageNum,
          totalPages,
          savedCount: saved,
          failedPages: [...failed],
          isRunning: true,
        });

        try {
          const { prep, omrResult, omrFallbackReason } =
            await session.renderAndPreprocessWithOmr(pageNum, {
              preprocessOptions: {
                maxDim: 2048,
                autoCropCorners,
                enhanceContrast,
                jpegQuality: 0.90,
              },
              enableOmr: usePrecisionOmr,
              totalPgQuestions: layout.totalBubbleSlotsForPg,
              optionsCount: layout.optionsCount,
            });
          setCapturedImage(prep.dataUrl);
          setPreprocessInfo(
            omrResult
              ? `PDF Hal. ${pageNum}/${totalPages} · OMR Presisi + ${prep.note}`
              : `PDF Hal. ${pageNum}/${totalPages} · ${prep.note}`
          );

          autoScanCounterRef.current += 1;
          const result = await callScanApi(
            prep.dataUrl,
            autoScanCounterRef.current,
            'pdf',
            {
              omrResult,
              layout,
              fallbackReason: omrFallbackReason,
            }
          );

          onAddSubmissionRef.current({
            id: `pdf_std_${Date.now()}_p${pageNum}`,
            name: result.studentName,
            nisn: result.nisn,
            answers: result.answers,
            needsReviewMap: result.needsReviewMap,
          });
          saved += 1;
        } catch (pageErr: unknown) {
          const reason = pageErr instanceof Error ? pageErr.message : String(pageErr);
          failed.push({ page: pageNum, reason });
        }
      }

      setPdfBatch({
        fileName: file.name,
        currentPage: totalPages,
        totalPages,
        savedCount: saved,
        failedPages: failed,
        isRunning: false,
      });

      if (saved > 0) {
        showQuickSuccess(
          `Batch PDF selesai: ${saved} dari ${totalPages} halaman berhasil masuk ke tabel.`
        );
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      setOcrError(`Gagal membaca file PDF: ${msg}`);
      setPdfBatch(null);
    } finally {
      if (session) {
        await session.destroy().catch(() => {});
      }
    }
  };

  // Upload Photo or PDF File
  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    const isPdf =
      file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');

    if (isPdf) {
      void handlePdfFile(file);
      return;
    }

    setCameraError(null);
    setOcrError(null);
    setPdfBatch(null);

    const reader = new FileReader();
    reader.onload = async (event) => {
      const rawUrl = event.target?.result;
      if (typeof rawUrl === 'string' && rawUrl.startsWith('data:')) {
        setIsProcessing(true);
        const layout = computePgOmrLayoutParams(questions);
        let omrResult: OmrDetectionResult | null = null;
        let fallbackReason: string | undefined;
        let prep: PreprocessedImageResult;

        const rawCanvas = await loadDataUrlToCanvas(rawUrl);
        if (rawCanvas) {
          if (usePrecisionOmr && layout.totalBubbleSlotsForPg > 0) {
            try {
              omrResult = detectMultipleChoiceOMR(
                rawCanvas,
                layout.totalBubbleSlotsForPg,
                layout.optionsCount
              );
            } catch (omrErr: unknown) {
              omrResult = null;
              fallbackReason = omrErr instanceof Error ? omrErr.message : String(omrErr);
              console.warn(
                '[OMR Foto] Deteksi 4 sudut OMR gagal, fallback ke Gemini Vision:',
                fallbackReason
              );
            }
          }
          prep = preprocessLjkCanvas(rawCanvas, {
            maxDim: 2048,
            autoCropCorners,
            enhanceContrast,
          });
        } else {
          prep = await preprocessLjkDataUrl(rawUrl, {
            maxDim: 2048,
            autoCropCorners,
            enhanceContrast,
          });
        }

        setCapturedImage(prep.dataUrl);
        await processSingleImage(prep, 'image', {
          omrResult,
          layout,
          fallbackReason,
        });
      }
    };
    reader.onerror = () => {
      setCameraError('Gagal membaca berkas foto yang dipilih.');
    };
    reader.readAsDataURL(file);
  };

  const handleRetryScan = () => {
    if (!capturedImage) return;
    void processSingleImage({
      dataUrl: capturedImage,
      width: 0,
      height: 0,
      cornerCropApplied: autoCropCorners,
      contrastApplied: enhanceContrast,
      note: preprocessInfo || 'Pindai ulang gambar',
    });
  };

  const handleConfirmSubmission = () => {
    if (!extractedResult) return;

    const newSubmission: StudentSubmission = {
      id: `cam_std_${Date.now()}`,
      name: extractedResult.studentName,
      nisn: extractedResult.nisn,
      answers: extractedResult.answers,
      needsReviewMap: extractedResult.needsReviewMap,
    };

    onAddSubmission(newSubmission);
    showQuickSuccess(`Siswa "${extractedResult.studentName}" berhasil masuk ke tabel.`);
    setExtractedResult(null);
    setCapturedImage(null);
    setPreprocessInfo(null);
  };

  const handleSendToOcrTextTab = () => {
    if (!extractedResult || !onSendToOcrText) return;
    const lines = [
      `Nama: ${extractedResult.studentName}`,
      `NISN: ${extractedResult.nisn}`,
      ...questions.map((q, idx) => {
        const val = extractedResult.answers[q.id] || '';
        return `${q.number || idx + 1}. ${val}`;
      }),
    ];
    onSendToOcrText(lines.join('\n'));
  };

  const handleResetScan = () => {
    setCapturedImage(null);
    setExtractedResult(null);
    setOcrError(null);
    setPreprocessInfo(null);
  };

  return (
    <div className="space-y-4">
      {/* Top Banner Guide */}
      <div className="bg-gradient-to-r from-blue-900 to-indigo-900 text-white rounded-xl p-3 sm:p-4 shadow-2xs flex flex-col md:flex-row md:items-center justify-between gap-2.5">
        <div className="space-y-0.5">
          <div className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-blue-500/20 text-blue-200 text-[10px] font-bold border border-blue-400/30">
            <Camera className="w-3 h-3 text-blue-300" />
            <span>Pindai Foto, Kamera &amp; PDF Scanner (HD + Auto-Crop)</span>
          </div>
          <h3 className="text-xs sm:text-base font-bold">
            Pindai Lembar Jawaban (Foto / Kamera / PDF Multi-Halaman)
          </h3>
          <p className="text-[10px] sm:text-xs text-blue-100/80 max-w-2xl">
            Mendukung pelurusan otomatis 4 kotak sudut LJK, peningkatan kontras pensil 2B, serta pemindaian PDF hasil mesin fotokopi/scanner sekolah.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={onOpenTemplateModal}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] sm:text-xs font-bold text-white bg-blue-600/80 hover:bg-blue-600 rounded-lg transition-colors border border-blue-400/40 shadow-2xs"
          >
            <Printer className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Cetak Format LJK A4</span>
            <span className="sm:hidden">Format LJK</span>
          </button>
        </div>
      </div>

      {/* Mode & Enhancement Controls Bar */}
      <div className="bg-white border border-slate-200 rounded-xl p-2.5 sm:p-3 flex flex-wrap items-center justify-between gap-2.5 shadow-2xs">
        <div className="flex flex-wrap items-center gap-2">
          {/* Auto-Next Batch Mode Switch */}
          <button
            type="button"
            onClick={() => setAutoBatchScan((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-bold border transition-colors ${
              autoBatchScan
                ? 'bg-emerald-600 text-white border-emerald-700 shadow-xs'
                : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
            }`}
          >
            <Zap className={`w-3.5 h-3.5 ${autoBatchScan ? 'text-amber-300' : 'text-slate-400'}`} />
            <span>Simpan Otomatis &amp; Lanjut Siswa Berikutnya:</span>
            <span className="uppercase">{autoBatchScan ? 'AKTIF' : 'MATI'}</span>
          </button>

          {/* Mode OMR Presisi (Beta) Toggle */}
          <button
            type="button"
            onClick={() => setUsePrecisionOmr((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-bold border transition-colors ${
              usePrecisionOmr
                ? 'bg-indigo-600 text-white border-indigo-700 shadow-xs'
                : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
            }`}
            title="Membaca Pilihan Ganda dengan deteksi piksel OMR lokal + 4 sudut kertas (otomatis fallback ke AI Vision bila sudut tidak ditemukan)"
          >
            <Crosshair className={`w-3.5 h-3.5 ${usePrecisionOmr ? 'text-amber-200' : 'text-slate-400'}`} />
            <span>Mode OMR Presisi (Beta): {usePrecisionOmr ? 'AKTIF' : 'MATI'}</span>
          </button>

          {/* 4-Corner Auto-Crop Toggle */}
          <button
            type="button"
            onClick={() => setAutoCropCorners((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold border transition-colors ${
              autoCropCorners
                ? 'bg-blue-50 text-blue-800 border-blue-200'
                : 'bg-slate-50 text-slate-500 border-slate-200'
            }`}
            title="Deteksi otomatis 4 kotak hitam sudut LJK & luruskan perspektif"
          >
            <Crop className="w-3.5 h-3.5" />
            <span>Auto-Crop 4 Sudut: {autoCropCorners ? 'ON' : 'OFF'}</span>
          </button>

          {/* Grayscale High Contrast Toggle */}
          <button
            type="button"
            onClick={() => setEnhanceContrast((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold border transition-colors ${
              enhanceContrast
                ? 'bg-purple-50 text-purple-800 border-purple-200'
                : 'bg-slate-50 text-slate-500 border-slate-200'
            }`}
            title="Konversi grayscale + kontras tinggi agar arsiran pensil 2B terlihat pekat"
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            <span>Kontras Pensil 2B: {enhanceContrast ? 'ON' : 'OFF'}</span>
          </button>
        </div>

        <div className="text-[11px] text-slate-500 font-medium">
          Peta Soal Terkirim: <strong className="text-slate-800">{questions.length} butir</strong>
        </div>
      </div>

      {/* Main Viewfinder Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left Column: Viewfinder / Photo & PDF Uploader (7 Cols) */}
        <div className="lg:col-span-7 bg-slate-900 rounded-2xl overflow-hidden border border-slate-800 shadow-lg relative flex flex-col items-center justify-between min-h-[360px] sm:min-h-[420px]">
          {capturedImage ? (
            /* PREVIEW OF CAPTURED / UPLOADED / CROPPED IMAGE */
            <div className="w-full flex-1 relative flex flex-col items-center justify-center bg-black min-h-[300px]">
              <img
                src={capturedImage}
                alt="Lembar Jawaban Tertangkap"
                className="max-h-[400px] w-full object-contain"
              />
              {preprocessInfo && !isProcessing && (
                <div className="absolute top-2 left-2 px-2.5 py-1 rounded-full bg-black/70 text-[10px] text-emerald-300 font-medium border border-white/15 backdrop-blur-xs">
                  {preprocessInfo}
                </div>
              )}
              {(isProcessing || pdfBatch?.isRunning) && (
                <div className="absolute inset-0 bg-slate-950/80 backdrop-blur-xs flex flex-col items-center justify-center text-white p-4 text-center">
                  <Sparkles className="w-8 h-8 text-blue-400 animate-spin mb-3" />
                  <div className="font-bold text-sm">
                    {pdfBatch?.isRunning
                      ? `Memindai PDF Halaman ${pdfBatch.currentPage} dari ${pdfBatch.totalPages}...`
                      : 'Membaca Lembar Jawaban (HD OCR)...'}
                  </div>
                  <div className="text-xs text-slate-300 mt-1 max-w-sm">
                    {pdfBatch?.isRunning
                      ? `Tersimpan otomatis: ${pdfBatch.savedCount} siswa · Setiap halaman diluruskan dan dikirim ke AI Vision.`
                      : 'AI Vision sedang memeriksa identitas dan bulatan pilihan sesuai urutan nomor soal Anda'}
                  </div>
                  {pdfBatch?.isRunning && (
                    <button
                      type="button"
                      onClick={() => {
                        pdfCancelRef.current = true;
                      }}
                      className="mt-4 inline-flex items-center gap-1.5 px-3 py-1.5 bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold rounded-lg"
                    >
                      <StopCircle className="w-3.5 h-3.5" />
                      <span>Hentikan Batch PDF</span>
                    </button>
                  )}
                </div>
              )}
            </div>
          ) : isCameraActive ? (
            /* LIVE CAMERA STREAM */
            <div className="relative w-full flex-1 flex items-center justify-center bg-black overflow-hidden min-h-[300px]">
              <video
                ref={videoRef}
                autoPlay
                playsInline
                muted
                className={`w-full max-h-[400px] object-cover ${
                  isCapturing ? 'opacity-30' : 'opacity-100'
                } transition-opacity`}
              />

              {/* 4-Corner Fiducial Target Guides */}
              <div className="absolute inset-3 sm:inset-6 border border-dashed border-white/50 rounded-xl pointer-events-none flex flex-col justify-between p-2.5">
                <div className="flex justify-between">
                  <div className="w-8 h-8 border-t-4 border-l-4 border-emerald-400 rounded-tl-sm relative">
                    <span className="absolute top-1 left-1 w-2.5 h-2.5 border border-emerald-300 bg-emerald-400/30" />
                  </div>
                  <div className="w-8 h-8 border-t-4 border-r-4 border-emerald-400 rounded-tr-sm relative">
                    <span className="absolute top-1 right-1 w-2.5 h-2.5 border border-emerald-300 bg-emerald-400/30" />
                  </div>
                </div>

                <div className="text-center">
                  <span className="px-3 py-1 bg-black/65 text-white text-[11px] font-semibold rounded-full backdrop-blur-xs border border-white/15">
                    {autoBatchScan
                      ? 'Mode Beruntun · Sejajarkan 4 Kotak Hitam LJK ke Target Sudut'
                      : 'Sejajarkan 4 Kotak Hitam Sudut LJK dengan Panduan Hijau'}
                  </span>
                </div>

                <div className="flex justify-between">
                  <div className="w-8 h-8 border-b-4 border-l-4 border-emerald-400 rounded-bl-sm relative">
                    <span className="absolute bottom-1 left-1 w-2.5 h-2.5 border border-emerald-300 bg-emerald-400/30" />
                  </div>
                  <div className="w-8 h-8 border-b-4 border-r-4 border-emerald-400 rounded-br-sm relative">
                    <span className="absolute bottom-1 right-1 w-2.5 h-2.5 border border-emerald-300 bg-emerald-400/30" />
                  </div>
                </div>
              </div>
            </div>
          ) : (
            /* SAFE STANDBY STATE */
            <div className="w-full flex-1 flex flex-col items-center justify-center p-6 text-center text-white space-y-4 min-h-[300px]">
              <div className="w-14 h-14 rounded-2xl bg-slate-800 border border-slate-700 flex items-center justify-center text-blue-400">
                <Camera className="w-7 h-7" />
              </div>

              <div className="space-y-1 max-w-md">
                <h4 className="text-sm font-bold text-white">
                  Pilih Sumber Lembar Jawaban (Foto, PDF, atau Kamera)
                </h4>
                <p className="text-[11px] text-slate-400 leading-relaxed">
                  Unggah foto LJK satuan, unggah 1 file <strong>PDF hasil scan mesin fotokopi</strong> (otomatis dipecah per halaman), atau nyalakan kamera langsung.
                </p>
              </div>

              {cameraError && (
                <div className="bg-amber-950/60 border border-amber-500/40 rounded-xl p-3 max-w-md text-left flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                  <p className="text-[11px] text-amber-200 leading-snug">{cameraError}</p>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                <label className="inline-flex items-center gap-2 px-3.5 py-2.5 bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold rounded-xl cursor-pointer shadow-md transition-colors">
                  <Upload className="w-4 h-4" />
                  <span>Unggah Foto LJK</span>
                  <input
                    type="file"
                    accept="image/*"
                    onChange={handleFileUpload}
                    className="hidden"
                  />
                </label>

                <label className="inline-flex items-center gap-2 px-3.5 py-2.5 bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold rounded-xl cursor-pointer shadow-md transition-colors">
                  <FileText className="w-4 h-4" />
                  <span>Unggah PDF Scanner</span>
                  <input
                    type="file"
                    accept="application/pdf,.pdf"
                    onChange={handleFileUpload}
                    className="hidden"
                  />
                </label>

                <button
                  type="button"
                  onClick={() => startCamera(facingMode)}
                  disabled={isStartingCamera}
                  className="inline-flex items-center gap-2 px-3.5 py-2.5 bg-slate-800 hover:bg-slate-700 text-slate-100 text-xs font-bold rounded-xl border border-slate-700 transition-colors disabled:opacity-50"
                >
                  <Camera className="w-4 h-4 text-emerald-400" />
                  <span>{isStartingCamera ? 'Menghubungkan...' : 'Kamera Langsung'}</span>
                </button>
              </div>
            </div>
          )}

          {/* Bottom Viewfinder Control Toolbar */}
          <div className="w-full bg-slate-950/90 backdrop-blur-md px-4 py-3 border-t border-slate-800 flex items-center justify-between text-white z-10 gap-2">
            <div className="flex items-center gap-1.5">
              {isCameraActive && !capturedImage && (
                <>
                  <button
                    type="button"
                    onClick={toggleFacingMode}
                    title="Putar Kamera (Depan / Belakang)"
                    className="p-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 transition-colors"
                  >
                    <RefreshCw className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={stopCameraTracks}
                    title="Matikan Kamera"
                    className="p-2 rounded-xl bg-rose-950/70 hover:bg-rose-900 text-rose-300 transition-colors border border-rose-800/60"
                  >
                    <VideoOff className="w-4 h-4" />
                  </button>
                </>
              )}

              <label
                className="p-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 transition-colors cursor-pointer flex items-center gap-1.5 text-xs font-medium"
                title="Pilih Foto atau PDF dari Perangkat"
              >
                <Upload className="w-4 h-4" />
                <span className="hidden sm:inline">Foto / PDF</span>
                <input
                  type="file"
                  accept="image/*,application/pdf,.pdf"
                  onChange={handleFileUpload}
                  className="hidden"
                />
              </label>
            </div>

            {capturedImage ? (
              <button
                type="button"
                onClick={handleResetScan}
                className="inline-flex items-center gap-1.5 px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold rounded-xl"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>{isCameraActive ? 'Lanjut Kamera' : 'Pindai Lainnya'}</span>
              </button>
            ) : isCameraActive ? (
              <button
                type="button"
                onClick={handleCapture}
                disabled={isCapturing}
                className="inline-flex items-center gap-2 px-5 py-2 bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 text-white font-bold text-xs rounded-full shadow-lg shadow-blue-500/30 transition-transform active:scale-95 disabled:opacity-50"
              >
                <Camera className="w-4 h-4" />
                <span>Potret &amp; Pindai</span>
              </button>
            ) : (
              <span className="text-[10px] text-slate-400">Kamera Nonaktif</span>
            )}

            <div className="text-[11px] text-slate-400 font-mono">
              Terdata: <strong className="text-white">{existingCount}</strong>
            </div>
          </div>
        </div>

        {/* Right Column: Scan Result Card & Batch Progress (5 Cols) */}
        <div className="lg:col-span-5 bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 shadow-xs space-y-4">
          <div className="flex items-center justify-between pb-3 border-b border-slate-100">
            <div>
              <h4 className="text-xs sm:text-sm font-bold text-slate-900 flex items-center gap-2">
                <FileCheck className="w-4 h-4 text-blue-600" />
                <span>Hasil Ekstraksi OCR LJK</span>
              </h4>
              <p className="text-[10px] sm:text-[11px] text-slate-500">
                {autoBatchScan
                  ? 'Mode beruntun aktif: hasil valid langsung disimpan ke tabel.'
                  : 'Periksa nama, NISN, dan jawaban sebelum disimpan ke tabel.'}
              </p>
            </div>

            {extractedResult && (
              <span className="px-2 py-0.5 text-[10px] font-bold text-emerald-700 bg-emerald-50 rounded-full border border-emerald-200">
                Terbaca
              </span>
            )}
          </div>

          {scanSuccessMessage && (
            <div className="p-3 bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-xl text-xs font-bold flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              <span>{scanSuccessMessage}</span>
            </div>
          )}

          {ocrError && (
            <div className="p-3.5 bg-rose-50 border border-rose-200 rounded-xl space-y-2.5">
              <div className="flex items-start gap-2 text-rose-800 text-xs font-semibold">
                <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                <span>{ocrError}</span>
              </div>
              {capturedImage && (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleRetryScan}
                    disabled={isProcessing}
                    className="px-3 py-1.5 bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-bold rounded-lg transition-colors"
                  >
                    Coba Pindai Ulang
                  </button>
                  <button
                    type="button"
                    onClick={handleResetScan}
                    className="px-3 py-1.5 bg-white border border-rose-200 text-rose-700 text-[11px] font-semibold rounded-lg"
                  >
                    Batal
                  </button>
                </div>
              )}
            </div>
          )}

          {/* PDF Multi-Page Batch Summary */}
          {pdfBatch && (
            <div className="p-3.5 bg-indigo-50/70 border border-indigo-200 rounded-xl space-y-2">
              <div className="flex items-center justify-between text-xs font-bold text-indigo-950">
                <span className="truncate pr-2">PDF: {pdfBatch.fileName}</span>
                <span className="font-mono shrink-0">
                  {pdfBatch.currentPage}/{pdfBatch.totalPages} Hal
                </span>
              </div>
              <div className="w-full h-2 bg-indigo-100 rounded-full overflow-hidden">
                <div
                  className="h-full bg-indigo-600 transition-all duration-300"
                  style={{
                    width: `${Math.round(
                      (pdfBatch.currentPage / Math.max(1, pdfBatch.totalPages)) * 100
                    )}%`,
                  }}
                />
              </div>
              <div className="flex items-center justify-between text-[11px] text-indigo-900">
                <span>
                  Tersimpan: <strong>{pdfBatch.savedCount} siswa</strong>
                </span>
                {pdfBatch.failedPages.length > 0 && (
                  <span className="text-rose-700 font-semibold">
                    Gagal: {pdfBatch.failedPages.length} hal
                  </span>
                )}
              </div>
              {!pdfBatch.isRunning && pdfBatch.failedPages.length > 0 && (
                <div className="text-[10px] text-rose-700 bg-white/80 p-2 rounded-lg border border-rose-200 space-y-0.5 max-h-24 overflow-y-auto">
                  {pdfBatch.failedPages.map((fp) => (
                    <div key={fp.page}>
                      Hal. {fp.page}: {fp.reason}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {extractedResult ? (
            <div className="space-y-3.5">
              {/* Student Identity Form Input */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 bg-slate-50 p-3 rounded-xl border border-slate-200">
                <div>
                  <label className="text-[10px] font-bold text-slate-600 block mb-1">
                    Nama Siswa
                  </label>
                  <input
                    type="text"
                    value={extractedResult.studentName}
                    onChange={(e) =>
                      setExtractedResult({
                        ...extractedResult,
                        studentName: e.target.value,
                      })
                    }
                    className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-xs font-semibold text-slate-900 focus:ring-1 focus:ring-blue-600 outline-none"
                  />
                </div>
                <div>
                  <label className="text-[10px] font-bold text-slate-600 block mb-1">
                    NISN / No. Induk
                  </label>
                  <input
                    type="text"
                    value={extractedResult.nisn}
                    onChange={(e) =>
                      setExtractedResult({
                        ...extractedResult,
                        nisn: e.target.value,
                      })
                    }
                    className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-xs font-mono text-slate-900 focus:ring-1 focus:ring-blue-600 outline-none"
                  />
                </div>
              </div>

              {/* Answers Grid Preview */}
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <span className="text-xs font-bold text-slate-700">
                    Daftar Jawaban ({Object.keys(extractedResult.answers).length} Butir)
                  </span>
                  <span className="text-[10px] text-slate-500">Klik sel untuk edit</span>
                </div>

                {questions.length > 0 ? (
                  <div className="space-y-2">
                    {Object.keys(extractedResult.needsReviewMap).length > 0 && (
                      <div className="p-2 bg-amber-50 border border-amber-200 rounded-lg text-[11px] text-amber-900 flex items-start gap-1.5">
                        <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0 mt-0.5" />
                        <span>
                          <strong>{Object.keys(extractedResult.needsReviewMap).length} nomor</strong> ditandai <strong>Perlu Cek</strong> (buram/kosong/ralat). Guru juga dapat meninjaunya nanti di hasil koreksi.
                        </span>
                      </div>
                    )}
                    <div className="grid grid-cols-5 sm:grid-cols-6 gap-1.5 max-h-52 overflow-y-auto p-1.5 border border-slate-100 rounded-xl bg-slate-50/50">
                      {questions.map((q, idx) => {
                        const ansVal = extractedResult.answers[q.id] || '';
                        const reviewReason =
                          extractedResult.needsReviewMap[q.id] ||
                          extractedResult.needsReviewMap[String(q.number)];
                        return (
                          <div
                            key={q.id}
                            title={reviewReason || undefined}
                            className={`p-1.5 rounded-lg border text-center shadow-2xs ${
                              reviewReason
                                ? 'bg-amber-50 border-amber-400'
                                : 'bg-white border-slate-200'
                            }`}
                          >
                            <div className="text-[9px] font-bold flex items-center justify-center gap-0.5 text-slate-400">
                              <span>#{q.number || idx + 1}</span>
                              {reviewReason && (
                                <span className="text-amber-600 font-black">!</span>
                              )}
                            </div>
                            <input
                              type="text"
                              value={ansVal}
                              onChange={(e) => {
                                const newAnswers = {
                                  ...extractedResult.answers,
                                  [q.id]: e.target.value.toUpperCase(),
                                };
                                const nextReview = { ...extractedResult.needsReviewMap };
                                delete nextReview[q.id];
                                delete nextReview[String(q.number)];
                                setExtractedResult({
                                  ...extractedResult,
                                  answers: newAnswers,
                                  needsReviewMap: nextReview,
                                });
                              }}
                              placeholder="-"
                              className={`w-full text-center font-bold text-xs bg-transparent outline-none uppercase ${
                                reviewReason ? 'text-amber-800' : 'text-blue-700'
                              }`}
                            />
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ) : (
                  <div className="p-3 text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-xl">
                    Perangkat soal masih kosong. Tambahkan butir soal di menu Perangkat Soal agar jawaban terpetakan per nomor.
                  </div>
                )}
              </div>

              {/* Confidence / Notes */}
              <div className="text-[11px] text-slate-600 bg-blue-50/70 p-2.5 rounded-xl border border-blue-100 flex items-start gap-2">
                <Sparkles className="w-3.5 h-3.5 text-blue-600 shrink-0 mt-0.5" />
                <span>{extractedResult.notes}</span>
              </div>

              {/* Confirmation Action Buttons */}
              <div className="pt-1 flex flex-col gap-2">
                <div className="flex flex-col sm:flex-row items-center gap-2">
                  <button
                    type="button"
                    onClick={handleConfirmSubmission}
                    className="w-full sm:flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-xl shadow-xs transition-colors"
                  >
                    <UserCheck className="w-4 h-4" />
                    <span>Masukkan ke Tabel</span>
                  </button>

                  {onSendToOcrText && (
                    <button
                      type="button"
                      onClick={handleSendToOcrTextTab}
                      className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-3 py-2.5 bg-purple-50 hover:bg-purple-100 text-purple-800 text-xs font-bold rounded-xl border border-purple-200 transition-colors"
                    >
                      <ScanText className="w-3.5 h-3.5" />
                      <span>Kirim ke OCR Teks</span>
                    </button>
                  )}
                </div>

                <button
                  type="button"
                  onClick={handleResetScan}
                  className="w-full px-3.5 py-2 text-xs font-semibold text-slate-600 hover:text-slate-900 bg-slate-100 rounded-xl transition-colors"
                >
                  Batal / Pindai Ulang
                </button>
              </div>
            </div>
          ) : (
            !ocrError &&
            !pdfBatch && (
              <div className="py-6 px-4 text-center space-y-3">
                <div className="w-12 h-12 rounded-full bg-blue-50 text-blue-600 flex items-center justify-center mx-auto">
                  <Camera className="w-6 h-6" />
                </div>
                <div className="space-y-1">
                  <div className="text-xs font-bold text-slate-800">
                    Siap Memindai Foto, Kamera, atau PDF
                  </div>
                  <p className="text-[11px] text-slate-500 max-w-xs mx-auto">
                    Aktifkan <strong>Simpan Otomatis &amp; Lanjut Siswa Berikutnya</strong> di atas jika ingin memotret tumpukan LJK siswa secara beruntun tanpa jeda.
                  </p>
                </div>

                <div className="pt-1">
                  <button
                    type="button"
                    onClick={onOpenTemplateModal}
                    className="inline-flex items-center gap-1.5 text-xs text-blue-700 hover:text-blue-800 font-semibold"
                  >
                    <Printer className="w-3.5 h-3.5" />
                    <span>Lihat Format LJK yang Direkomendasikan</span>
                  </button>
                </div>
              </div>
            )
          )}
        </div>
      </div>
    </div>
  );
};
