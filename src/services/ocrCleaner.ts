import { QuestionItem } from '../types/grader';
import type { OmrDetectionResult } from './omrDetector';

/**
 * OCR Noise Cleaner & Scanner Text Normalizer
 * Menangani anomali pemindaian kamera, LJK, coretan ralat, dan deteksi needsReview.
 */

export interface OcrReviewFlag {
  questionNumber: number;
  reason: string;
}

export interface CleanedScanResult {
  studentName: string;
  nisn: string;
  cleanedAnswers: Record<string, string>;
  needsReviewMap?: Record<string, string>;
  cleanedLog: string[];
}

export interface NormalizedOcrExtraction {
  studentName: string;
  nisn: string;
  answers: Record<string, string>;
  needsReviewMap: Record<string, string>;
  notes: string;
}

export function cleanOcrNoiseString(rawText: string): string {
  if (!rawText) return '';

  let cleaned = rawText;

  // 1. Jika ada pola ralat/coretan eksplisit (misal "~~A~~ B", "A -> B", "dicoret A, final B")
  const arrowCorrection = cleaned.match(/(?:->|=>|ralat\s*:?|final\s*:?)\s*([A-E0-9,\sBS]+)$/i);
  if (arrowCorrection && arrowCorrection[1]) {
    cleaned = arrowCorrection[1];
  } else {
    // Hapus teks yang diapit strikethrough markdown (~~...~~) jika masih ada jawaban setelahnya
    const withoutStrike = cleaned.replace(/~~[^~]+~~/g, ' ').trim();
    if (withoutStrike) {
      cleaned = withoutStrike;
    }
  }

  // 2. Bersihkan karakter anomali scanner umum
  cleaned = cleaned.replace(/[\^~|`_\\]/g, ' ');

  // 3. Normalisasi kutip dan backtick
  cleaned = cleaned.replace(/['"“”‘’]/g, '');

  // 4. Rapikan spasi berlebih
  cleaned = cleaned.replace(/\s+/g, ' ').trim();

  return cleaned;
}

/**
 * Normalisasi jawaban pilihan ganda dari OCR:
 * Contoh: '(A)' -> 'A', '1. A' -> 'A', 'Opsi: C' -> 'C'
 */
export function normalizeOcrOption(input: string): string {
  if (!input) return '';
  const trimmed = cleanOcrNoiseString(input).toUpperCase();

  // Pola tunggal A-E
  const singleMatch = trimmed.match(/^[(\[]?([A-E])[)\]\.]?$/);
  if (singleMatch) return singleMatch[1];

  // Pola di dalam kalimat: e.g. "Jawaban: B" -> ambil huruf opsi terakhir (sering merupakan jawaban final setelah ralat)
  const allMatches = trimmed.match(/\b([A-E])\b/g);
  if (allMatches && allMatches.length === 1) return allMatches[0];

  return trimmed;
}

/**
 * Normalisasi hasil ekstraksi OCR Vision + penggabungan flag needsReview dari AI dan pemeriksaan lokal
 */
export function normalizeOcrExtraction(
  rawData: {
    studentName?: string;
    nisn?: string;
    answers?: Record<string, unknown>;
    needsReview?: unknown;
    confidenceNotes?: string;
  },
  questions: QuestionItem[],
  fallbackIndex = 1
): NormalizedOcrExtraction {
  const safeAnswers =
    rawData.answers && typeof rawData.answers === 'object' ? rawData.answers : {};

  // Parse AI-provided needsReview array (supports [{questionNumber, reason}] or [number] or Record)
  const aiReviewByNum: Record<number, string> = {};
  if (Array.isArray(rawData.needsReview)) {
    for (const item of rawData.needsReview) {
      if (typeof item === 'number' && Number.isFinite(item)) {
        aiReviewByNum[item] = 'AI menandai jawaban ini buram atau meragukan.';
      } else if (item && typeof item === 'object') {
        const obj = item as Record<string, unknown>;
        const qNum = Number(obj.questionNumber ?? obj.number ?? obj.no);
        const reason = String(obj.reason ?? obj.note ?? 'Jawaban buram / meragukan').trim();
        if (Number.isFinite(qNum) && qNum > 0) {
          aiReviewByNum[qNum] = reason || 'Jawaban perlu diperiksa guru.';
        }
      }
    }
  } else if (rawData.needsReview && typeof rawData.needsReview === 'object') {
    for (const [k, v] of Object.entries(rawData.needsReview as Record<string, unknown>)) {
      const qNum = Number(k);
      if (Number.isFinite(qNum) && qNum > 0 && v) {
        aiReviewByNum[qNum] = typeof v === 'string' ? v : 'Jawaban perlu diperiksa guru.';
      }
    }
  }

  const normalizedAnswers: Record<string, string> = {};
  const needsReviewMap: Record<string, string> = {};

  if (questions.length > 0) {
    questions.forEach((q, idx) => {
      const qNum = q.number || idx + 1;
      const rawVal =
        safeAnswers[String(qNum)] ??
        safeAnswers[q.id] ??
        safeAnswers[String(idx + 1)] ??
        '';
      let cleanedVal = cleanOcrNoiseString(rawVal === null || rawVal === undefined ? '' : String(rawVal));

      if (q.type === 'pg') {
        const upper = normalizeOcrOption(cleanedVal);
        cleanedVal = upper;
        if (upper.length > 1 && !/^[A-E]$/.test(upper)) {
          needsReviewMap[q.id] =
            aiReviewByNum[qNum] ||
            `Terdeteksi lebih dari satu huruf/coretan ("${upper}") pada PG tunggal.`;
        }
      } else if (q.type === 'pgk') {
        cleanedVal = cleanedVal.toUpperCase();
      } else if (q.type === 'bs') {
        cleanedVal = cleanedVal.toUpperCase();
        const expectedStmts = q.bsStatements?.length || 2;
        const tokens = cleanedVal
          .split(/[,;\s]+/)
          .filter(Boolean);
        const compactTokens =
          tokens.length === 1 && /^[BS]+$/.test(tokens[0]) ? tokens[0].split('') : tokens;
        if (cleanedVal && compactTokens.length < expectedStmts) {
          needsReviewMap[q.id] =
            aiReviewByNum[qNum] ||
            `Jumlah jawaban B/S terbaca ${compactTokens.length} dari ${expectedStmts} pernyataan.`;
        }
      }

      if (!cleanedVal && !needsReviewMap[q.id]) {
        needsReviewMap[q.id] =
          aiReviewByNum[qNum] || 'Jawaban kosong atau tidak terbaca pada lembar pindai.';
      } else if (aiReviewByNum[qNum] && !needsReviewMap[q.id]) {
        needsReviewMap[q.id] = aiReviewByNum[qNum];
      }

      normalizedAnswers[q.id] = cleanedVal;
    });
  } else {
    Object.entries(safeAnswers).forEach(([k, v]) => {
      const cleaned = cleanOcrNoiseString(v === null || v === undefined ? '' : String(v));
      normalizedAnswers[k] = cleaned;
      const numKey = Number(k);
      if (aiReviewByNum[numKey]) {
        needsReviewMap[k] = aiReviewByNum[numKey];
      } else if (!cleaned) {
        needsReviewMap[k] = 'Jawaban kosong / belum terbaca.';
      }
    });
  }

  return {
    studentName: cleanOcrNoiseString(rawData.studentName || '') || `Siswa Scan #${fallbackIndex}`,
    nisn: cleanOcrNoiseString(rawData.nisn || '') || `008123450${fallbackIndex}`,
    answers: normalizedAnswers,
    needsReviewMap,
    notes:
      cleanOcrNoiseString(rawData.confidenceNotes || '') ||
      'Lembar terdeteksi dan dipetakan ke perangkat soal.',
  };
}

/**
 * Parse teks masukan bebas (OCR / Form Scan / Baris Teks)
 */
export function parseRawOcrSubmission(
  rawBatchText: string,
  expectedCount: number = 5
): CleanedScanResult[] {
  if (!rawBatchText.trim()) return [];

  const studentChunks = rawBatchText.split(/(?:---|===|\n(?=(?:Nama|Nama Siswa|SISWA):))/i);
  const results: CleanedScanResult[] = [];

  studentChunks.forEach((chunk, index) => {
    const lines = chunk
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length === 0) return;

    let studentName = `Siswa ${index + 1}`;
    let nisn = `100${index + 1}`;
    const cleanedAnswers: Record<string, string> = {};
    const needsReviewMap: Record<string, string> = {};
    const cleanedLog: string[] = [];

    lines.forEach((line) => {
      const nameMatch = line.match(/^(?:Nama|Nama Siswa|Student Name)[:\s]+(.+)$/i);
      if (nameMatch) {
        studentName = cleanOcrNoiseString(nameMatch[1]);
        return;
      }

      const nisnMatch = line.match(/^(?:NISN|No|Absen)[:\s]+(\d+)/i);
      if (nisnMatch) {
        nisn = nisnMatch[1];
        return;
      }

      const questionMatch = line.match(/^(?:Q|Soal|No\.?)?\s*(\d+)[\.\:=)\s]+(.+)$/i);
      if (questionMatch) {
        const qNum = questionMatch[1];
        const rawSegment = questionMatch[2];
        let ansText = cleanOcrNoiseString(rawSegment);

        if (/(?:~~|->|ralat|ragu|\?)/i.test(rawSegment)) {
          needsReviewMap[qNum] = `Terdeteksi ralat/tanda ragu pada teks OCR ("${rawSegment}").`;
          cleanedLog.push(`Soal #${qNum}: Ralat/coretan dibersihkan ke "${ansText}" (ditandai perlu cek)`);
        }

        if (/^[lI]$/.test(ansText)) {
          ansText = '1';
          cleanedLog.push(`Soal #${qNum}: Mengoreksi karakter noise menjadi angka '1'`);
        }

        if (!ansText || ansText === '-' || ansText === '?') {
          needsReviewMap[qNum] = 'Jawaban kosong atau tidak terbaca.';
        }

        cleanedAnswers[qNum] = ansText;
      }
    });

    if (Object.keys(cleanedAnswers).length === 0) {
      lines.forEach((line, lineIdx) => {
        if (lineIdx < expectedCount) {
          const qNum = String(lineIdx + 1);
          cleanedAnswers[qNum] = cleanOcrNoiseString(line);
        }
      });
    }

    results.push({
      studentName,
      nisn,
      cleanedAnswers,
      needsReviewMap,
      cleanedLog,
    });
  });

  return results;
}

export interface PgOmrLayoutParams {
  /** Total item di blok bubble awal sampai soal PG terakhir (untuk index slot grid 4-kolom) */
  totalBubbleSlotsForPg: number;
  /** Jumlah opsi maksimal (4 untuk A-D, 5 untuk A-E) */
  optionsCount: number;
  /** Peta slotIndex (1-based) -> QuestionItem PG */
  slotToPgQuestion: Record<number, QuestionItem>;
  /** Soal non-PG yang tetap dibaca oleh Gemini Vision */
  nonPgQuestions: QuestionItem[];
}

export function computePgOmrLayoutParams(questions: QuestionItem[]): PgOmrLayoutParams {
  const sorted = [...questions].sort((a, b) => a.number - b.number);
  const leadingBubbleRun: QuestionItem[] = [];
  for (const q of sorted) {
    if (q.type === 'pg' || q.type === 'pgk') {
      leadingBubbleRun.push(q);
    } else {
      break;
    }
  }

  let lastPgIdx = -1;
  for (let i = 0; i < leadingBubbleRun.length; i++) {
    if (leadingBubbleRun[i].type === 'pg') {
      lastPgIdx = i;
    }
  }

  const slotToPgQuestion: Record<number, QuestionItem> = {};
  const handledPgIds = new Set<string>();
  let maxOpts = 4;

  if (lastPgIdx >= 0) {
    for (let i = 0; i <= lastPgIdx; i++) {
      const item = leadingBubbleRun[i];
      if (item.type === 'pg') {
        slotToPgQuestion[i + 1] = item;
        handledPgIds.add(item.id);
        const optLen = item.options?.length || 4;
        if (optLen >= 5) maxOpts = 5;
      }
    }
  }

  const nonPgQuestions = sorted.filter((q) => !handledPgIds.has(q.id));

  return {
    totalBubbleSlotsForPg: lastPgIdx >= 0 ? lastPgIdx + 1 : 0,
    optionsCount: maxOpts,
    slotToPgQuestion,
    nonPgQuestions,
  };
}

export function mergeOmrIntoExtraction(
  geminiExtraction: NormalizedOcrExtraction,
  omrResult: OmrDetectionResult | null,
  layoutParams: PgOmrLayoutParams,
  fallbackReason?: string
): NormalizedOcrExtraction {
  if (!omrResult) {
    return fallbackReason
      ? {
          ...geminiExtraction,
          notes: `${geminiExtraction.notes} (Fallback AI Vision: ${fallbackReason})`,
        }
      : geminiExtraction;
  }

  const mergedAnswers = { ...geminiExtraction.answers };
  const mergedNeedsReview = { ...geminiExtraction.needsReviewMap };
  let pgCount = 0;

  for (const [slotStr, q] of Object.entries(layoutParams.slotToPgQuestion)) {
    const slotNum = Number(slotStr);
    const omrAnswer = omrResult.answersByNumber[slotNum];
    const omrReview = omrResult.needsReviewByNumber[slotNum];

    mergedAnswers[q.id] = omrAnswer ?? '';
    pgCount += 1;

    if (omrReview) {
      mergedNeedsReview[q.id] = omrReview;
    } else {
      delete mergedNeedsReview[q.id];
      delete mergedNeedsReview[String(q.number)];
    }
  }

  return {
    ...geminiExtraction,
    answers: mergedAnswers,
    needsReviewMap: mergedNeedsReview,
    notes: `${omrResult.diagnosticsNote} · ${pgCount} PG via OMR Piksel, Identitas & Non-PG via AI Vision.`,
  };
}
