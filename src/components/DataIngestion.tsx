import React, { useState, useRef, useEffect } from 'react';
import { StudentSubmission, QuestionItem, SchoolAssessmentMeta, GasConfig } from '../types/grader';
import {
  parseRawOcrSubmission,
  normalizeOcrExtraction,
  computePgOmrLayoutParams,
  mergeOmrIntoExtraction,
} from '../services/ocrCleaner';
import { openPdfForScanning } from '../services/pdfScanner';
import { SAMPLE_STUDENTS, DEFAULT_SCHOOL_META } from '../data/sampleAssessment';
import { AnswerSheetTemplateModal } from './AnswerSheetTemplateModal';
import {
  Upload,
  FileSpreadsheet,
  ScanText,
  CheckCircle2,
  Trash2,
  Sparkles,
  Download,
  Plus,
  ClipboardPaste,
  HelpCircle,
  Table,
  Copy,
  Check,
  CheckSquare,
  Printer,
  Camera,
  Cloud,
  FileText,
  StopCircle,
  AlertCircle,
  Crosshair,
  Globe,
  KeyRound,
  RefreshCw,
  ExternalLink,
  ShieldAlert,
  Link2,
} from 'lucide-react';
import {
  generateExamToken,
  loadOnlineExamConfig,
  saveOnlineExamConfig,
  buildOnlineExamPayload,
  publishOnlineExamToGas,
  pullOnlineAnswersFromGas,
} from '../services/gasService';
import { CameraOcrScanner } from './CameraOcrScanner';
import { ErrorBoundary } from './ErrorBoundary';

interface DataIngestionProps {
  meta?: SchoolAssessmentMeta;
  questions: QuestionItem[];
  submissions: StudentSubmission[];
  onChange: React.Dispatch<React.SetStateAction<StudentSubmission[]>>;
  gasConfig?: GasConfig;
  onOpenGasModal?: () => void;
  onPullFromGas?: () => void;
  isPullingGas?: boolean;
  onImportAndGradeOnline?: (students: StudentSubmission[]) => Promise<void> | void;
}

export const DataIngestion: React.FC<DataIngestionProps> = ({
  meta,
  questions,
  submissions,
  onChange,
  gasConfig,
  onOpenGasModal,
  onPullFromGas,
  isPullingGas,
  onImportAndGradeOnline,
}) => {
  const [activeImportMode, setActiveImportMode] = useState<
    'table' | 'paste' | 'csv' | 'ocr' | 'camera' | 'online'
  >('table');
  const [showGuideModal, setShowGuideModal] = useState(false);
  const [showAnswerSheetModal, setShowAnswerSheetModal] = useState(false);
  const [copiedClipboard, setCopiedClipboard] = useState(false);

  const safeQuestions = Array.isArray(questions) ? questions.filter(Boolean) : [];
  const safeSubmissions = Array.isArray(submissions) ? submissions.filter(Boolean) : [];

  // Online Exam (Via Link) State (lazy initialized safely)
  const [onlineConfigInit] = useState(() => loadOnlineExamConfig(meta?.subject));
  const [onlineExamId, setOnlineExamId] = useState<string>(onlineConfigInit?.examId || 'UJIAN-AKTIF');
  const [onlineToken, setOnlineToken] = useState<string>(onlineConfigInit?.token || 'ABC123');
  const [lastPublishedAt, setLastPublishedAt] = useState<string | undefined>(
    onlineConfigInit?.lastPublishedAt
  );
  const [isPublishingOnline, setIsPublishingOnline] = useState(false);
  const [isPullingOnline, setIsPullingOnline] = useState(false);
  const [copiedStudentLink, setCopiedStudentLink] = useState(false);
  const [onlineNotice, setOnlineNotice] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);

  // Paste direct from Excel State
  const [excelPasteText, setExcelPasteText] = useState('');

  // OCR Scan State
  const [ocrRawText, setOcrRawText] = useState(
    `Nama: Rahmawati Putri
NISN: 0081234510
1. B
2. A, C, D
3. B, S, B
4. 0,5
5. fotosintesis
6. a = 25/5 = 5 m/s²
7. Peredaran darah besar mengalir dari bilik kiri jantung ke seluruh organ tubuh, peredaran darah kecil dari bilik kanan ke paru-paru.

---
Nama: Gilang Ramadhan
NISN: 0081234511
1. B
2. A, C
3. B, B, B
4. 1/2
5. fotosintesa
6. a = F/m = 25/5 = 4
7. Sirkulasi darah dari bilik kiri ke tubuh manusia dan dari bilik kanan ke paru.`
  );
  const [ocrCleanedNotes, setOcrCleanedNotes] = useState<string[]>([]);

  // CSV file raw text state
  const [csvText, setCsvText] = useState('');

  // Direct PDF Batch Scan State (in Tab 4 OCR)
  const [usePrecisionOmrPdf, setUsePrecisionOmrPdf] = useState(true);
  const pdfCancelRef = useRef(false);
  const submissionsCountRef = useRef(safeSubmissions.length);
  useEffect(() => {
    submissionsCountRef.current = safeSubmissions.length;
  }, [safeSubmissions.length]);

  const [pdfScanState, setPdfScanState] = useState<{
    fileName: string;
    currentPage: number;
    totalPages: number;
    savedCount: number;
    failedPages: { page: number; reason: string }[];
    isRunning: boolean;
    error: string | null;
  } | null>(null);

  useEffect(() => {
    return () => {
      pdfCancelRef.current = true;
    };
  }, []);

  // 1. Process Direct Paste from Excel / Google Sheets
  const handleProcessExcelPaste = () => {
    if (!excelPasteText.trim()) return;

    const lines = excelPasteText.split('\n').map(l => l.trim()).filter(Boolean);
    const newStudents: StudentSubmission[] = [];

    lines.forEach((line, rowIdx) => {
      // Split by tab (standard Excel copy-paste) or semicolon or comma
      const delimiter = line.includes('\t') ? '\t' : line.includes(';') ? ';' : ',';
      const cols = line.split(delimiter).map(c => c.trim().replace(/^["']|["']$/g, ''));
      if (cols.length === 0) return;

      // Skip header if teacher copied the header row
      if (
        cols[0]?.toLowerCase().includes('nama') ||
        cols[1]?.toLowerCase().includes('nama') ||
        cols[0]?.toLowerCase().includes('no') ||
        cols[0]?.toLowerCase().startsWith('sep=')
      ) {
        return;
      }

      // Check whether col 0 is number/absen or name
      let name = `Siswa ${safeSubmissions.length + rowIdx + 1}`;
      let nisn = `0081234${safeSubmissions.length + rowIdx + 1}`;
      let answerStartIndex = 0;

      if (/^\d+$/.test(cols[0]) && cols[1] && !/^\d+$/.test(cols[1])) {
        // [1, "Ahmad Faiz", "008123...", "A", "B", ...]
        name = cols[1];
        nisn = cols[2] && /^\d+$/.test(cols[2]) ? cols[2] : `0081234${safeSubmissions.length + rowIdx + 1}`;
        answerStartIndex = cols[2] && /^\d+$/.test(cols[2]) ? 3 : 2;
      } else if (cols[0] && !/^\d+$/.test(cols[0])) {
        // ["Ahmad Faiz", "008123...", "A", "B", ...]
        name = cols[0];
        nisn = cols[1] && /^\d+$/.test(cols[1]) ? cols[1] : `0081234${safeSubmissions.length + rowIdx + 1}`;
        answerStartIndex = cols[1] && /^\d+$/.test(cols[1]) ? 2 : 1;
      }

      const answers: Record<string, any> = {};
      safeQuestions.forEach((q, qIdx) => {
        const val = cols[answerStartIndex + qIdx] !== undefined ? cols[answerStartIndex + qIdx] : '';
        if (q?.id) answers[q.id] = val;
      });

      newStudents.push({
        id: `paste_std_${Date.now()}_${rowIdx}`,
        nisn,
        name,
        answers,
      });
    });

    if (newStudents.length > 0) {
      onChange([...safeSubmissions, ...newStudents]);
      setExcelPasteText('');
      setActiveImportMode('table');
    }
  };

  // 2. Process CSV File Upload / Paste (Smart delimiter: ;, \t, or ,)
  const handleProcessCsv = (content: string) => {
    const rawLines = content.split('\n').map(l => l.trim()).filter(Boolean);
    if (rawLines.length === 0) return;

    // Filter comment lines & sep= directives
    const validLines = rawLines.filter(
      line => !line.startsWith('#') && !line.startsWith('//') && !line.toLowerCase().startsWith('sep=')
    );
    if (validLines.length === 0) return;

    // Detect delimiter from first non-comment line
    const firstLine = validLines[0];
    const delimiter = firstLine.includes(';') ? ';' : firstLine.includes('\t') ? '\t' : ',';

    // Detect header
    let headerIdx = 0;
    for (let i = 0; i < Math.min(validLines.length, 5); i++) {
      const lower = validLines[i].toLowerCase();
      if (lower.includes('nama') || lower.includes('nisn') || lower.includes('soal')) {
        headerIdx = i;
        break;
      }
    }

    // Quote-aware CSV row splitter so "A, C" doesn't split when comma delimiter is used
    const splitCsvLine = (line: string): string[] => {
      const result: string[] = [];
      let current = '';
      let inQuotes = false;
      for (let i = 0; i < line.length; i++) {
        const ch = line[i];
        if (ch === '"') {
          inQuotes = !inQuotes;
        } else if (ch === delimiter && !inQuotes) {
          result.push(current.trim().replace(/^["']|["']$/g, ''));
          current = '';
        } else {
          current += ch;
        }
      }
      result.push(current.trim().replace(/^["']|["']$/g, ''));
      return result;
    };

    const headerCols = splitCsvLine(validLines[headerIdx]);
    let nameColIdx = headerCols.findIndex(c => c.toLowerCase().includes('nama'));
    const explicitNisnIdx = headerCols.findIndex(c => c.toLowerCase().includes('nisn'));
    const firstSoalIdx = headerCols.findIndex(c => /^(soal|q\s*\d+)/i.test(c.trim()));

    if (nameColIdx === -1) nameColIdx = 0;
    const nisnColIdx =
      explicitNisnIdx !== -1
        ? explicitNisnIdx
        : firstSoalIdx === -1 || firstSoalIdx > 1
        ? 1
        : -1;

    const dataLines = validLines.slice(headerIdx + 1);
    const newStudents: StudentSubmission[] = [];

    dataLines.forEach((line, rowIdx) => {
      if (line.toLowerCase().includes('contoh') || line.toLowerCase().includes('petunjuk')) return;

      const cols = splitCsvLine(line);
      if (cols.length < 2) return;

      const name = cols[nameColIdx] || `Siswa ${rowIdx + 1}`;
      const nisn = nisnColIdx !== -1 && cols[nisnColIdx] ? cols[nisnColIdx] : `008123450${rowIdx + 1}`;

      const answers: Record<string, any> = {};
      const answerStart = firstSoalIdx !== -1 ? firstSoalIdx : Math.max(nameColIdx, nisnColIdx) + 1;

      safeQuestions.forEach((q, qIdx) => {
        const val = cols[answerStart + qIdx] !== undefined ? cols[answerStart + qIdx] : '';
        if (q?.id) answers[q.id] = val;
      });

      newStudents.push({
        id: `csv_std_${Date.now()}_${rowIdx}`,
        nisn,
        name,
        answers,
      });
    });

    onChange([...safeSubmissions, ...newStudents]);
    setActiveImportMode('table');
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (event) => {
      const content = event.target?.result as string;
      if (content) {
        setCsvText(content);
        handleProcessCsv(content);
      }
    };
    reader.readAsText(file);
  };

  // 3. Process OCR Scan
  const handleProcessOcr = () => {
    if (!ocrRawText.trim()) return;
    const parsed = parseRawOcrSubmission(ocrRawText, safeQuestions.length);
    const notes: string[] = [];

    const newSubmissions: StudentSubmission[] = parsed.map((p, idx) => {
      notes.push(...(p.cleanedLog || []));
      return {
        id: `ocr_std_${Date.now()}_${idx}`,
        nisn: p.nisn,
        name: p.studentName,
        answers: p.cleanedAnswers || {},
        needsReviewMap: p.needsReviewMap,
      };
    });

    setOcrCleanedNotes(notes.length > 0 ? notes : ['Normalisasi OCR berhasil tanpa kendala.']);
    onChange([...safeSubmissions, ...newSubmissions]);
    setActiveImportMode('table');
  };

  // 3.5 Direct Sequential Multi-Page PDF Scanner (Scale 2.5-3.0 + omrDetector.ts + Safe Gemini Fallback)
  const handleDirectPdfUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    pdfCancelRef.current = false;
    let session: Awaited<ReturnType<typeof openPdfForScanning>> | null = null;

    try {
      session = await openPdfForScanning(file);
      const totalPages = session.numPages;

      if (totalPages === 0) {
        setPdfScanState({
          fileName: file.name,
          currentPage: 0,
          totalPages: 0,
          savedCount: 0,
          failedPages: [],
          isRunning: false,
          error: 'File PDF kosong atau tidak memiliki halaman.',
        });
        return;
      }

      const omrLayout = computePgOmrLayoutParams(questions);
      const buildSchema = (items: QuestionItem[]) =>
        items.map((q) => ({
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

      setPdfScanState({
        fileName: file.name,
        currentPage: 1,
        totalPages,
        savedCount: 0,
        failedPages: [],
        isRunning: true,
        error: null,
      });

      let saved = 0;
      const failed: { page: number; reason: string }[] = [];

      for (let pageNum = 1; pageNum <= totalPages; pageNum++) {
        if (pdfCancelRef.current) break;

        setPdfScanState({
          fileName: file.name,
          currentPage: pageNum,
          totalPages,
          savedCount: saved,
          failedPages: [...failed],
          isRunning: true,
          error: null,
        });

        try {
          const { prep, omrResult, omrFallbackReason } =
            await session.renderAndPreprocessWithOmr(pageNum, {
              preprocessOptions: {
                maxDim: 2048,
                autoCropCorners: true,
                enhanceContrast: true,
                jpegQuality: 0.90,
              },
              enableOmr: usePrecisionOmrPdf,
              totalPgQuestions: omrLayout.totalBubbleSlotsForPg,
              optionsCount: omrLayout.optionsCount,
            });

          const omrHandledPg = Boolean(omrResult);
          const targetQuestionsForAi = omrHandledPg ? omrLayout.nonPgQuestions : questions;

          const res = await fetch('/api/grader/scan-camera-image', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              imageBase64: prep.dataUrl,
              expectedQuestionCount: questions.length || 30,
              sourceType: 'pdf',
              omrHandledPg,
              questionSchemaList: buildSchema(targetQuestionsForAi),
            }),
          });

          const data = await res.json().catch(() => null);
          if (!res.ok || !data || !data.success) {
            throw new Error(
              data?.message || `Server OCR merespons HTTP ${res.status}`
            );
          }

          submissionsCountRef.current += 1;
          const geminiNormalized = normalizeOcrExtraction(
            data,
            targetQuestionsForAi,
            submissionsCountRef.current
          );

          const finalExtraction = omrHandledPg
            ? mergeOmrIntoExtraction(
                geminiNormalized,
                omrResult,
                omrLayout,
                omrFallbackReason
              )
            : geminiNormalized;

          const newSub: StudentSubmission = {
            id: `pdf_std_${Date.now()}_p${pageNum}`,
            nisn: finalExtraction.nisn,
            name: finalExtraction.studentName,
            answers: finalExtraction.answers,
            needsReviewMap: finalExtraction.needsReviewMap,
          };

          onChange((prev) => [...prev, newSub]);
          saved += 1;
        } catch (pageErr: unknown) {
          const reason = pageErr instanceof Error ? pageErr.message : String(pageErr);
          failed.push({ page: pageNum, reason });
        }
      }

      setPdfScanState({
        fileName: file.name,
        currentPage: totalPages,
        totalPages,
        savedCount: saved,
        failedPages: failed,
        isRunning: false,
        error: null,
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      setPdfScanState({
        fileName: file.name,
        currentPage: 0,
        totalPages: 0,
        savedCount: 0,
        failedPages: [],
        isRunning: false,
        error: `Gagal memproses PDF: ${msg}`,
      });
    } finally {
      if (session) {
        await session.destroy().catch(() => {});
      }
    }
  };

  // Download Template with Semicolon (;) - Indonesian Excel Format so each item gets its OWN column A, B, C, D...
  const handleDownloadExcelTemplate = (delimiter: ';' | ',') => {
    const sep = delimiter;
    const headers = [
      'No',
      'Nama_Siswa',
      'NISN',
      ...safeQuestions.map(q => `Soal_${q?.number ?? ''}_${(q?.type || 'pg').toUpperCase()}`),
    ];

    const sampleRow1 = [
      '1',
      'Ahmad Faiz Fadhlullah',
      '0081234501',
      ...safeQuestions.map(q => {
        if (q?.type === 'pg') return q.correctOption || 'B';
        if (q?.type === 'pgk') return 'A, C, D';
        if (q?.type === 'bs') return 'B, S, B';
        if (q?.type === 'isian') return q.isMathEquivalent ? '0.5' : 'fotosintesis';
        if (q?.type === 'hitungan') return 'a=F/m=5';
        return 'Penjelasan jawaban siswa...';
      }),
    ];

    const sampleRow2 = [
      '2',
      'Bernadetta Larasati',
      '0081234502',
      ...safeQuestions.map(q => {
        if (q?.type === 'pg') return q.correctOption || 'B';
        if (q?.type === 'pgk') return 'A, C';
        if (q?.type === 'bs') return 'B, B, B';
        if (q?.type === 'isian') return q.isMathEquivalent ? '1/2' : 'fotosintesa';
        if (q?.type === 'hitungan') return 'a=4';
        return 'Jawaban peredaran darah...';
      }),
    ];

    // Put sep=; directive on the first line so Microsoft Excel automatically breaks each into its OWN separate column!
    const csvLines = [
      `sep=${sep}`,
      headers.join(sep),
      sampleRow1.join(sep),
      sampleRow2.join(sep),
    ];

    const csvContent = '\uFEFF' + csvLines.join('\r\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.setAttribute('href', url);
    link.setAttribute('download', `Template_Nilai_${safeQuestions.length}_Soal_Kolom_Terpisah.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  // Copy Clean Tab-Separated Headers to Clipboard so Teacher can paste directly into Excel
  const handleCopyExcelHeaders = () => {
    const headers = [
      'No',
      'Nama_Siswa',
      'NISN',
      ...safeQuestions.map(q => `Soal_${q?.number ?? ''}_${(q?.type || 'pg').toUpperCase()}`),
    ];
    const sampleRow = [
      '1',
      'Nama Siswa Contoh',
      '0081234501',
      ...safeQuestions.map(q => (q?.type === 'pg' ? q.correctOption || 'A' : q?.type === 'pgk' ? 'A, C' : 'Jawaban')),
    ];

    const clipboardText = headers.join('\t') + '\n' + sampleRow.join('\t');
    const onCopied = () => {
      setCopiedClipboard(true);
      setTimeout(() => setCopiedClipboard(false), 3000);
    };

    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(clipboardText).then(onCopied).catch(() => {
        try {
          const ta = document.createElement('textarea');
          ta.value = clipboardText;
          ta.style.position = 'fixed';
          ta.style.opacity = '0';
          document.body.appendChild(ta);
          ta.select();
          document.execCommand('copy');
          document.body.removeChild(ta);
          onCopied();
        } catch {
          // ignore
        }
      });
    } else {
      try {
        const ta = document.createElement('textarea');
        ta.value = clipboardText;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
        onCopied();
      } catch {
        // ignore
      }
    }
  };

  // Add a blank row to the table
  const handleAddBlankRow = () => {
    const newIdx = safeSubmissions.length + 1;
    const newStudent: StudentSubmission = {
      id: `row_${Date.now()}`,
      nisn: `00812345${newIdx < 10 ? '0' + newIdx : newIdx}`,
      name: `Siswa ${newIdx}`,
      answers: {},
    };
    onChange([...safeSubmissions, newStudent]);
  };

  // Update cell in table
  const handleUpdateStudentCell = (studentId: string, field: 'name' | 'nisn' | string, val: string) => {
    const updated = safeSubmissions.map(sub => {
      if (sub.id !== studentId) return sub;
      if (field === 'name') return { ...sub, name: val };
      if (field === 'nisn') return { ...sub, nisn: val };
      return {
        ...sub,
        answers: {
          ...(sub.answers || {}),
          [field]: val,
        },
      };
    });
    onChange(updated);
  };

  const handleRemoveStudent = (id: string) => {
    onChange(safeSubmissions.filter(s => s?.id !== id));
  };

  // Online Exam Helpers
  const buildStudentShareLink = (targetExamId: string): string => {
    const base =
      typeof window !== 'undefined'
        ? `${window.location.origin}${window.location.pathname}`
        : '';
    const params = new URLSearchParams({
      mode: 'student',
      examId: (targetExamId || '').trim() || 'UJIAN-AKTIF',
    });
    if (gasConfig?.webAppUrl?.trim()) {
      params.set('gas', gasConfig.webAppUrl.trim());
    }
    return base ? `${base}?${params.toString()}` : `?${params.toString()}`;
  };

  const formatPublishedTime = (iso?: string): string => {
    if (!iso) return '';
    try {
      const dt = new Date(iso);
      return isNaN(dt.getTime()) ? '' : dt.toLocaleTimeString('id-ID');
    } catch {
      return '';
    }
  };

  const copyTextSafe = async (text: string): Promise<boolean> => {
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
        return true;
      }
      if (typeof document !== 'undefined') {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
        return true;
      }
      return false;
    } catch {
      return false;
    }
  };

  const handleRegenerateToken = () => {
    const newToken = generateExamToken();
    setOnlineToken(newToken);
    saveOnlineExamConfig({
      examId: (onlineExamId || '').trim() || 'UJIAN-AKTIF',
      token: newToken,
      lastPublishedAt,
    });
    setOnlineNotice({
      type: 'success',
      message: `Token baru "${newToken}" dibuat. Klik "Publikasikan Soal & Salin Link Siswa" agar token terbaru aktif untuk siswa.`,
    });
  };

  const handlePublishAndCopyLink = async () => {
    setOnlineNotice(null);
    if (safeQuestions.length === 0) {
      setOnlineNotice({
        type: 'error',
        message: 'Belum ada butir soal. Tambahkan soal di tab Perangkat Soal terlebih dahulu.',
      });
      return;
    }

    const cleanExamId = (onlineExamId || '').trim() || 'UJIAN-AKTIF';
    const cleanToken = (onlineToken || '').trim().toUpperCase() || generateExamToken();
    setOnlineExamId(cleanExamId);
    setOnlineToken(cleanToken);

    setIsPublishingOnline(true);
    try {
      const payload = buildOnlineExamPayload(
        meta || DEFAULT_SCHOOL_META,
        safeQuestions,
        cleanExamId,
        cleanToken
      );
      const res = await publishOnlineExamToGas(gasConfig?.webAppUrl, payload);

      if (!res?.success) {
        setOnlineNotice({
          type: 'error',
          message: res?.message || 'Gagal mempublikasikan soal ke Google Sheets.',
        });
        return;
      }

      const nowIso = new Date().toISOString();
      setLastPublishedAt(nowIso);
      saveOnlineExamConfig({
        examId: cleanExamId,
        token: cleanToken,
        lastPublishedAt: nowIso,
      });

      const shareUrl = buildStudentShareLink(cleanExamId);
      const copied = await copyTextSafe(shareUrl);
      if (copied) {
        setCopiedStudentLink(true);
        setTimeout(() => setCopiedStudentLink(false), 3500);
      }

      setOnlineNotice({
        type: 'success',
        message: `${res.message} ${copied ? 'Link ujian siswa telah disalin ke clipboard!' : 'Silakan salin link siswa di bawah.'}`,
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      setOnlineNotice({
        type: 'error',
        message: `Terjadi kendala saat mempublikasikan soal: ${msg}`,
      });
    } finally {
      setIsPublishingOnline(false);
    }
  };

  const handlePullOnlineAnswers = async () => {
    setOnlineNotice(null);
    setIsPullingOnline(true);
    try {
      const res = await pullOnlineAnswersFromGas(
        gasConfig?.webAppUrl,
        (onlineExamId || '').trim() || undefined,
        safeQuestions
      );

      if (!res?.success || !Array.isArray(res?.students)) {
        setOnlineNotice({
          type: 'error',
          message: res?.message || 'Gagal menarik jawaban ujian online.',
        });
        return;
      }

      if (res.students.length === 0) {
        setOnlineNotice({
          type: 'error',
          message: `Belum ada jawaban masuk untuk ID Ujian "${onlineExamId}".`,
        });
        return;
      }

      if (onImportAndGradeOnline) {
        await onImportAndGradeOnline(res.students);
      } else {
        onChange((prev) => [...(Array.isArray(prev) ? prev : []), ...(res.students || [])]);
        setActiveImportMode('table');
      }
      setOnlineNotice({
        type: 'success',
        message: res.message,
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      setOnlineNotice({
        type: 'error',
        message: `Terjadi kendala saat menarik jawaban online: ${msg}`,
      });
    } finally {
      setIsPullingOnline(false);
    }
  };

  return (
    <div className="space-y-4 sm:space-y-6">
      {/* Top Header Card */}
      <div className="bg-white rounded-xl border border-slate-200 p-3 sm:p-5 shadow-xs flex flex-col md:flex-row items-start md:items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-xs sm:text-base font-bold text-slate-900">
              Impor Respon Jawaban Siswa
            </h2>
            <button
              onClick={() => setShowGuideModal(true)}
              className="inline-flex items-center gap-1 text-[10px] sm:text-xs text-blue-700 hover:text-blue-900 font-semibold"
            >
              <HelpCircle className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Petunjuk Kolom</span>
            </button>
          </div>
          <div className="flex items-center gap-2 text-[10px] sm:text-xs text-slate-500 mt-1 flex-wrap">
            <span>Siswa: <strong className="text-slate-900 font-mono">{safeSubmissions.length}</strong></span>
            <span>·</span>
            <span>Kolom Soal: <strong className="text-slate-900 font-mono">{safeQuestions.length} butir</strong></span>
            <span>·</span>
            <span className="text-emerald-700 font-medium">1 Kolom per Soal</span>
          </div>
        </div>

        {/* Action Buttons for Template & Copy */}
        <div className="flex flex-wrap items-center gap-1.5">
          {/* Google Apps Script (GAS) Sync Button */}
          <button
            type="button"
            onClick={onPullFromGas ? onPullFromGas : onOpenGasModal}
            disabled={isPullingGas}
            className={`inline-flex items-center gap-1 px-2.5 py-1 text-[11px] sm:text-xs font-bold rounded-lg transition-colors border shadow-2xs ${
              gasConfig?.isConnected
                ? 'bg-emerald-50 text-emerald-800 hover:bg-emerald-100 border-emerald-300'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200 border-slate-200'
            }`}
            title="Tarik data respon siswa langsung dari Google Spreadsheet via GAS"
          >
            <Cloud className={`w-3.5 h-3.5 ${gasConfig?.isConnected ? 'text-emerald-600' : 'text-slate-500'}`} />
            <span>
              {isPullingGas
                ? 'Menarik...'
                : gasConfig?.isConnected
                ? 'Tarik dari Sheet (GAS)'
                : 'Hubungkan GAS'}
            </span>
          </button>

          {/* Copy Table Format Button */}
          <button
            type="button"
            onClick={handleCopyExcelHeaders}
            className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] sm:text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors border border-slate-200 shadow-2xs"
            title="Salin Kolom ke Clipboard lalu Ctrl+V di Excel / Spreadsheet"
          >
            {copiedClipboard ? (
              <span key="clip-copied" className="inline-flex items-center gap-1">
                <Check className="w-3.5 h-3.5 text-emerald-600" />
                <span className="text-emerald-700 font-bold">Tersalin!</span>
              </span>
            ) : (
              <span key="clip-idle" className="inline-flex items-center gap-1">
                <Copy className="w-3.5 h-3.5 text-slate-600" />
                <span className="hidden sm:inline">Salin Format</span>
                <span className="sm:hidden">Salin</span>
              </span>
            )}
          </button>

          {/* Download Excel Template */}
          <button
            type="button"
            onClick={() => handleDownloadExcelTemplate(';')}
            className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] sm:text-xs font-bold text-emerald-800 bg-emerald-50 hover:bg-emerald-100 rounded-lg transition-colors border border-emerald-300 shadow-2xs"
            title="Unduh File CSV yang Otomatis Terpisah Kolom A, B, C, D di Excel"
          >
            <Download className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Unduh Excel</span>
            <span className="sm:hidden">Unduh</span>
          </button>

          {safeSubmissions.length === 0 ? (
            <button
              key="btn-load-sample"
              type="button"
              onClick={() => onChange(SAMPLE_STUDENTS)}
              className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] sm:text-xs font-semibold text-blue-800 bg-blue-50 hover:bg-blue-100 rounded-lg transition-colors border border-blue-200 shadow-2xs"
              title="Muat 5 respon sampel"
            >
              <Sparkles className="w-3.5 h-3.5 text-blue-600" />
              <span className="hidden sm:inline">Respon Sampel</span>
              <span className="sm:hidden">Sampel</span>
            </button>
          ) : (
            <button
              key="btn-clear-all"
              type="button"
              onClick={() => onChange([])}
              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] sm:text-xs font-medium text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors"
              title="Kosongkan Semua Siswa"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Kosongkan</span>
            </button>
          )}
        </div>
      </div>

      {/* Info Banner: Penjelasan Kolom Terpisah */}
      <div className="p-2.5 sm:p-3 bg-blue-50/80 border border-blue-200 rounded-xl text-[10px] sm:text-xs text-blue-950 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <CheckCircle2 className="w-3.5 h-3.5 text-blue-700 shrink-0" />
          <span>
            <strong>Format Mandiri:</strong> Kolom terpisah untuk <strong>No</strong>, <strong>Nama Siswa</strong>, <strong>NISN</strong>, dan tiap butir soal.
          </span>
        </div>
        <div className="text-[9px] sm:text-[10px] text-blue-800 font-mono shrink-0">
          Otomatis Kolom A, B, C, D... di Excel
        </div>
      </div>

      {/* Mode Navigation Tabs */}
      <div className="bg-white rounded-xl border border-slate-200 p-3 sm:p-5 shadow-xs">
        <div className="flex items-center gap-1.5 p-1 bg-slate-100 rounded-lg mb-4 w-full overflow-x-auto scrollbar-none">
          <button
            type="button"
            onClick={() => setActiveImportMode('table')}
            className={`flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 text-[11px] sm:text-xs rounded-md transition-colors whitespace-nowrap shrink-0 ${
              activeImportMode === 'table'
                ? 'bg-white text-slate-900 shadow-xs font-bold'
                : 'text-slate-600 hover:text-slate-900 font-medium'
            }`}
            title="Tabel Matriks Grid Kolom Mandiri"
          >
            <Table className="w-3.5 h-3.5 text-blue-600 shrink-0" />
            <span>Tabel</span>
            <span className="text-[9px] font-mono text-slate-400">({safeSubmissions.length})</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveImportMode('paste')}
            className={`flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 text-[11px] sm:text-xs rounded-md transition-colors whitespace-nowrap shrink-0 ${
              activeImportMode === 'paste'
                ? 'bg-white text-slate-900 shadow-xs font-bold'
                : 'text-slate-600 hover:text-slate-900 font-medium'
            }`}
            title="Salin dan Tempel Baris dari Excel (Ctrl+V)"
          >
            <ClipboardPaste className="w-3.5 h-3.5 text-indigo-600 shrink-0" />
            <span>Excel</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveImportMode('csv')}
            className={`flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 text-[11px] sm:text-xs rounded-md transition-colors whitespace-nowrap shrink-0 ${
              activeImportMode === 'csv'
                ? 'bg-white text-slate-900 shadow-xs font-bold'
                : 'text-slate-600 hover:text-slate-900 font-medium'
            }`}
            title="Unggah File Berkas .CSV"
          >
            <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
            <span>CSV</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveImportMode('ocr')}
            className={`flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 text-[11px] sm:text-xs rounded-md transition-colors whitespace-nowrap shrink-0 ${
              activeImportMode === 'ocr'
                ? 'bg-white text-slate-900 shadow-xs font-bold'
                : 'text-slate-600 hover:text-slate-900 font-medium'
            }`}
            title="Tempel Teks Hasil OCR atau Pindai Gambar"
          >
            <ScanText className="w-3.5 h-3.5 text-purple-600 shrink-0" />
            <span>OCR Teks</span>
          </button>

          {/* OPSI KAMERA / FOTO OCR */}
          <button
            type="button"
            onClick={() => setActiveImportMode('camera')}
            className={`flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 text-[11px] sm:text-xs rounded-md transition-colors whitespace-nowrap shrink-0 ${
              activeImportMode === 'camera'
                ? 'bg-blue-600 text-white shadow-xs font-bold'
                : 'text-slate-600 hover:text-slate-900 font-medium'
            }`}
            title="Pindai Foto / Kamera Lembar Jawaban (Opsional)"
          >
            <Camera className={`w-3.5 h-3.5 shrink-0 ${activeImportMode === 'camera' ? 'text-white' : 'text-blue-600'}`} />
            <span>Kamera OCR</span>
          </button>

          {/* OPSI UJIAN ONLINE (VIA LINK) */}
          <button
            type="button"
            onClick={() => setActiveImportMode('online')}
            className={`flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 text-[11px] sm:text-xs rounded-md transition-colors whitespace-nowrap shrink-0 ${
              activeImportMode === 'online'
                ? 'bg-emerald-600 text-white shadow-xs font-bold'
                : 'text-slate-600 hover:text-slate-900 font-medium'
            }`}
            title="Bagikan Link Lembar Jawaban Digital Siswa dengan Token & Deteksi Pindah Tab"
          >
            <Globe className={`w-3.5 h-3.5 shrink-0 ${activeImportMode === 'online' ? 'text-white' : 'text-emerald-600'}`} />
            <span>Ujian Online (Via Link)</span>
          </button>
        </div>

        {/* TAB UJIAN ONLINE (VIA LINK) */}
        {activeImportMode === 'online' && (
          <ErrorBoundary
            key="tab-online-link"
            fallbackTitle="Panel Ujian Online Mengalami Kendala"
            onReset={() => setActiveImportMode('table')}
          >
            <div key="tab-online-link-body" className="space-y-4">
              <div className="p-4 rounded-xl bg-gradient-to-r from-emerald-50 via-teal-50 to-blue-50 border border-emerald-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <Globe className="w-4 h-4 text-emerald-700 shrink-0" />
                    <h3 className="text-xs sm:text-sm font-bold text-emerald-950">
                      Mode Lembar Jawaban Digital Siswa (Via Link &amp; Token)
                    </h3>
                  </div>
                  <p className="text-[11px] text-emerald-900 leading-relaxed">
                    Siswa mengerjakan langsung dari HP/laptop lewat link khusus, wajib memasukkan <strong>Token Ujian</strong>, tanpa melihat kunci jawaban, serta dilengkapi deteksi perpindahan tab browser.
                  </p>
                </div>
                <div className="shrink-0">
                  <span
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10px] font-bold border ${
                      gasConfig?.isConnected
                        ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
                        : 'bg-amber-100 text-amber-800 border-amber-300'
                    }`}
                  >
                    <Cloud className="w-3 h-3" />
                    <span>
                      {gasConfig?.isConnected ? 'GAS Google Sheets Aktif' : 'Mode Lokal (Belum Hubung GAS)'}
                    </span>
                  </span>
                </div>
              </div>

              {!gasConfig?.isConnected && (
                <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-950 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div className="flex items-start gap-2">
                    <ShieldAlert className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                    <span className="text-[11px]">
                      Agar siswa dapat membuka link dari HP masing-masing dan jawaban tersimpan ke Google Sheets <code>Jawaban_Online</code>, hubungkan Google Apps Script (GAS) terlebih dahulu. Tanpa GAS, link hanya dapat diuji di browser yang sama.
                    </span>
                  </div>
                  {onOpenGasModal && (
                    <button
                      type="button"
                      onClick={onOpenGasModal}
                      className="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-[11px] font-bold shrink-0"
                    >
                      Hubungkan GAS
                    </button>
                  )}
                </div>
              )}

              {/* Pengaturan ID Ujian & Token Ujian */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="p-4 rounded-xl border border-slate-200 bg-slate-50 space-y-2">
                  <label className="block text-xs font-bold text-slate-800">
                    Kode / ID Paket Ujian (ExamID)
                  </label>
                  <input
                    type="text"
                    value={onlineExamId || ''}
                    onChange={(e) => {
                      const val = e.target.value.toUpperCase().replace(/[^A-Z0-9_-]/g, '');
                      setOnlineExamId(val);
                      saveOnlineExamConfig({
                        examId: val || 'UJIAN-AKTIF',
                        token: onlineToken || 'ABC123',
                        lastPublishedAt,
                      });
                    }}
                    placeholder="Contoh: IPAS-5B"
                    className="w-full px-3 py-2 text-xs font-mono font-bold bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-1 focus:ring-emerald-600"
                  />
                  <p className="text-[10px] text-slate-500">
                    Digunakan untuk memisahkan sesi ujian di sheet <code>Ujian_Aktif</code> dan <code>Jawaban_Online</code>.
                  </p>
                </div>

                <div className="p-4 rounded-xl border border-slate-200 bg-slate-50 space-y-2">
                  <div className="flex items-center justify-between">
                    <label className="block text-xs font-bold text-slate-800">
                      Token Ujian Aktif (6 Karakter)
                    </label>
                    <button
                      type="button"
                      onClick={handleRegenerateToken}
                      className="inline-flex items-center gap-1 text-[11px] font-bold text-blue-700 hover:text-blue-900"
                    >
                      <RefreshCw className="w-3 h-3" />
                      <span>Acak Token</span>
                    </button>
                  </div>
                  <div className="flex items-center gap-2">
                    <div className="relative flex-1">
                      <KeyRound className="w-4 h-4 text-emerald-700 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        maxLength={6}
                        value={onlineToken || ''}
                        onChange={(e) => {
                          const clean = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '');
                          setOnlineToken(clean);
                          saveOnlineExamConfig({
                            examId: onlineExamId || 'UJIAN-AKTIF',
                            token: clean,
                            lastPublishedAt,
                          });
                        }}
                        className="w-full pl-9 pr-3 py-2 text-sm font-mono font-black tracking-[0.25em] uppercase bg-white border border-emerald-300 rounded-lg text-emerald-950 focus:outline-none focus:ring-1 focus:ring-emerald-600"
                      />
                    </div>
                  </div>
                  <p className="text-[10px] text-slate-500">
                    Bagikan token ini ke siswa sesaat sebelum ujian dimulai.
                  </p>
                </div>
              </div>

              {/* Tombol Aksi Publikasi & Tarik Jawaban */}
              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  onClick={handlePublishAndCopyLink}
                  disabled={isPublishingOnline || safeQuestions.length === 0}
                  className="inline-flex items-center gap-2 px-4 py-2.5 bg-emerald-700 hover:bg-emerald-800 disabled:bg-slate-300 text-white text-xs font-bold rounded-xl shadow-xs transition-colors"
                >
                  {copiedStudentLink ? (
                    <Check key="ico-link-copied" className="w-4 h-4" />
                  ) : (
                    <Link2 key="ico-link-idle" className="w-4 h-4" />
                  )}
                  <span>
                    {isPublishingOnline
                      ? 'Mempublikasikan Soal...'
                      : copiedStudentLink
                      ? 'Soal Aktif & Link Tersalin!'
                      : 'Publikasikan Soal & Salin Link Siswa'}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={handlePullOnlineAnswers}
                  disabled={isPullingOnline}
                  className="inline-flex items-center gap-2 px-4 py-2.5 bg-blue-700 hover:bg-blue-800 disabled:bg-slate-300 text-white text-xs font-bold rounded-xl shadow-xs transition-colors"
                >
                  <Download className="w-4 h-4" />
                  <span>
                    {isPullingOnline
                      ? 'Menarik Jawaban...'
                      : 'Tarik Jawaban Online & Koreksi'}
                  </span>
                </button>

                <a
                  href={buildStudentShareLink(onlineExamId)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-3.5 py-2.5 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold border border-slate-300 rounded-xl transition-colors"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span>Pratinjau Halaman Siswa</span>
                </a>
              </div>

              {onlineNotice && (
                <div
                  key="online-notice-box"
                  className={`p-3 rounded-xl border text-xs flex items-start gap-2 ${
                    onlineNotice.type === 'success'
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-950'
                      : 'bg-rose-50 border-rose-200 text-rose-900'
                  }`}
                >
                  {onlineNotice.type === 'success' ? (
                    <CheckCircle2 key="notice-ok" className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                  ) : (
                    <AlertCircle key="notice-err" className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                  )}
                  <span>{onlineNotice.message}</span>
                </div>
              )}

              {/* Kotak Link Siswa Siap Share */}
              <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="font-bold text-slate-800">Link Akses Siswa:</span>
                  {formatPublishedTime(lastPublishedAt) ? (
                    <span key="published-timestamp" className="font-mono text-slate-500">
                      <span>Terakhir publikasi: </span>
                      <span>{formatPublishedTime(lastPublishedAt)}</span>
                    </span>
                  ) : null}
                </div>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    readOnly
                    value={buildStudentShareLink(onlineExamId)}
                    className="flex-1 px-3 py-1.5 text-[11px] font-mono text-slate-700 bg-white border border-slate-300 rounded-lg"
                  />
                  <button
                    type="button"
                    onClick={async () => {
                      const ok = await copyTextSafe(buildStudentShareLink(onlineExamId));
                      if (ok) {
                        setCopiedStudentLink(true);
                        setTimeout(() => setCopiedStudentLink(false), 3000);
                      }
                    }}
                    className="px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-100 border border-slate-300 rounded-lg inline-flex items-center gap-1 shrink-0"
                  >
                    {copiedStudentLink ? (
                      <span key="link-copied" className="inline-flex items-center gap-1">
                        <Check className="w-3.5 h-3.5 text-emerald-600" />
                        <span>Tersalin</span>
                      </span>
                    ) : (
                      <span key="link-copy" className="inline-flex items-center gap-1">
                        <Copy className="w-3.5 h-3.5" />
                        <span>Salin</span>
                      </span>
                    )}
                  </button>
                </div>
              </div>
            </div>
          </ErrorBoundary>
        )}

        {/* TAB 0: CAMERA / FOTO SCAN OCR (Hanya Aktif Saat Dipilih Guru) */}
        {activeImportMode === 'camera' && (
          <ErrorBoundary
            key="tab-camera"
            fallbackTitle="Pemindai Kamera / Foto Mengalami Kendala"
            onReset={() => setActiveImportMode('ocr')}
          >
            <CameraOcrScanner
              questions={safeQuestions}
              onAddSubmission={(newSub) => onChange((prev) => [...(Array.isArray(prev) ? prev : []), newSub])}
              onOpenTemplateModal={() => setShowAnswerSheetModal(true)}
              onSendToOcrText={(ocrTxt) => {
                setOcrRawText((prev) => (prev.trim() ? `${prev}\n\n---\n${ocrTxt}` : ocrTxt));
                setActiveImportMode('ocr');
              }}
              existingCount={safeSubmissions.length}
            />
          </ErrorBoundary>
        )}

        {/* TAB 1: SPREADSHEET MATRIX (Masing-Masing Nomor Soal Punya Kolom Sendiri-Sendiri) */}
        {activeImportMode === 'table' && (
          <div key="tab-table" className="space-y-4">
            <div className="flex items-center justify-between gap-3">
              <span className="text-xs text-slate-600 font-medium">
                Klik langsung pada sel mana pun untuk mengetik / mengedit jawaban siswa:
              </span>
              <button
                type="button"
                onClick={handleAddBlankRow}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-white bg-blue-700 hover:bg-blue-800 rounded-md shrink-0 shadow-xs"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>+ Tambah Baris Siswa</span>
              </button>
            </div>

            {/* Matrix Table with Explicit Separated Columns */}
            <div className="border border-slate-200 rounded-xl overflow-x-auto bg-white shadow-xs max-h-[580px]">
              <table className="w-full text-left text-xs border-collapse min-w-[700px]">
                <thead className="bg-slate-100 text-slate-800 border-b border-slate-300 sticky top-0 z-10 font-mono">
                  <tr>
                    {/* Kolom 1: No */}
                    <th className="py-2.5 px-3 w-12 text-center border-r border-slate-300 bg-slate-100">
                      No
                    </th>

                    {/* Kolom 2: Nama Siswa */}
                    <th className="py-2.5 px-3 w-44 font-bold border-r border-slate-300 bg-slate-100 font-sans">
                      Nama Siswa
                    </th>

                    {/* Kolom 3: NISN */}
                    <th className="py-2.5 px-3 w-32 font-bold border-r border-slate-300 bg-slate-100">
                      NISN
                    </th>

                    {/* Kolom 4 s/d Seterusnya: Kolom Soal Sendiri-Sendiri */}
                    {safeQuestions.map((q) => (
                      <th
                        key={q?.id ? `th-${q.id}` : `th-no-${q?.number ?? 'x'}`}
                        className="py-2 px-3 min-w-[130px] max-w-[190px] border-r border-slate-300 align-top bg-slate-50 hover:bg-blue-50/50 transition-colors text-center"
                      >
                        <div className="space-y-0.5">
                          <div className="font-bold text-slate-900 text-xs">
                            <span>Soal </span>
                            <span>{q?.number ?? '-'}</span>
                          </div>
                          <div className="text-[10px] text-blue-700 bg-blue-100/80 px-1 rounded uppercase font-semibold">
                            <span>{q?.type || 'pg'}</span>
                          </div>
                          <div className="text-[9px] text-slate-400 font-sans truncate">
                            {q?.type === 'pg' && <span key="hint-pg">Isi: A/B/C/D</span>}
                            {q?.type === 'pgk' && <span key="hint-pgk">Isi: A, C, D</span>}
                            {q?.type === 'bs' && <span key="hint-bs">Isi: B, S, B</span>}
                            {q?.type === 'isian' && <span key="hint-isian">Isi: Jawaban</span>}
                            {q?.type === 'hitungan' && <span key="hint-hitungan">Isi: Hasil/Rumus</span>}
                            {q?.type === 'esai' && <span key="hint-esai">Isi: Kalimat</span>}
                          </div>
                        </div>
                      </th>
                    ))}

                    <th className="py-2.5 px-3 w-12 text-center bg-slate-100">
                      Aksi
                    </th>
                  </tr>
                </thead>

                <tbody className="divide-y divide-slate-200">
                  {safeSubmissions.map((sub, idx) => (
                    <tr
                      key={sub?.id ? `row-${sub.id}` : `row-nisn-${sub?.nisn || 'empty'}-${sub?.name || 'anon'}`}
                      className="hover:bg-blue-50/30 transition-colors"
                    >
                      {/* Sel Kolom No */}
                      <td className="py-1.5 px-3 text-center font-mono text-slate-400 border-r border-slate-200 bg-slate-50/50">
                        {idx + 1}
                      </td>

                      {/* Sel Kolom Nama Siswa */}
                      <td className="py-1 px-2 border-r border-slate-200">
                        <input
                          type="text"
                          value={sub?.name ?? ''}
                          onChange={(e) => handleUpdateStudentCell(sub?.id, 'name', e.target.value)}
                          className="w-full text-xs font-semibold px-2 py-1 text-slate-900 bg-transparent hover:bg-white focus:bg-white border border-transparent hover:border-slate-300 focus:border-blue-600 rounded"
                          placeholder="Nama Siswa..."
                        />
                      </td>

                      {/* Sel Kolom NISN */}
                      <td className="py-1 px-2 border-r border-slate-200">
                        <input
                          type="text"
                          value={sub?.nisn ?? ''}
                          onChange={(e) => handleUpdateStudentCell(sub?.id, 'nisn', e.target.value)}
                          className="w-full text-xs font-mono px-2 py-1 text-slate-600 bg-transparent hover:bg-white focus:bg-white border border-transparent hover:border-slate-300 focus:border-blue-600 rounded"
                          placeholder="NISN..."
                        />
                      </td>

                      {/* Sel Masing-Masing Nomor Soal (Kolom Sendiri) */}
                      {safeQuestions.map((q) => {
                        const ansObj = sub?.answers && typeof sub.answers === 'object' ? sub.answers : {};
                        const rawVal =
                          ansObj?.[q?.id] ??
                          ansObj?.[String(q?.number ?? '')] ??
                          ansObj?.[`q_${q?.number ?? ''}`] ??
                          ansObj?.[`q${q?.number ?? ''}`] ??
                          '';
                        const displayVal = Array.isArray(rawVal)
                          ? rawVal.join(', ')
                          : typeof rawVal === 'object' && rawVal !== null
                          ? Object.entries(rawVal)
                              .map(([k, v]) => `${k}:${v ? 'B' : 'S'}`)
                              .join(', ')
                          : String(rawVal ?? '');

                        return (
                          <td
                            key={q?.id ? `cell-${sub?.id}-${q.id}` : `cell-${sub?.id}-no-${q?.number ?? 'x'}`}
                            className="py-1 px-2 border-r border-slate-200"
                          >
                            <input
                              type="text"
                              value={displayVal}
                              onChange={(e) => handleUpdateStudentCell(sub?.id, q?.id, e.target.value)}
                              className="w-full text-xs font-mono text-center px-2 py-1 text-slate-800 bg-transparent hover:bg-white focus:bg-white border border-transparent hover:border-slate-300 focus:border-blue-600 rounded"
                              placeholder={
                                q?.type === 'pg' ? 'A/B/C/D' : q?.type === 'pgk' ? 'A, C' : 'Ketik...'
                              }
                            />
                          </td>
                        );
                      })}

                      {/* Sel Aksi Hapus */}
                      <td className="py-1.5 px-3 text-center">
                        <button
                          onClick={() => handleRemoveStudent(sub?.id)}
                          className="p-1 text-slate-400 hover:text-red-700 rounded transition-colors"
                          title="Hapus Baris Siswa Ini"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  ))}

                  {safeSubmissions.length === 0 && (
                    <tr>
                      <td colSpan={4 + safeQuestions.length} className="py-12 text-center text-xs text-slate-500">
                        <div className="max-w-md mx-auto space-y-3">
                          <p className="font-semibold text-slate-700">Tabel jawaban siswa masih kosong.</p>
                          <p className="text-[11px] text-slate-500">
                            Bapak/Ibu dapat menambah baris baru, paste dari Excel, atau mengunduh template kolom.
                          </p>
                          <div className="flex items-center justify-center gap-2">
                            <button
                              type="button"
                              onClick={handleAddBlankRow}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-blue-700 bg-blue-50 border border-blue-200 rounded-md hover:bg-blue-100"
                            >
                              <Plus className="w-3.5 h-3.5" />
                              <span>Tambah Baris Siswa</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => onChange(SAMPLE_STUDENTS)}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-md hover:bg-emerald-100"
                            >
                              <Sparkles className="w-3.5 h-3.5" />
                              <span>Muat 5 Respon Sampel</span>
                            </button>
                          </div>
                        </div>
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* TAB 2: PASTE BARIS DARI EXCEL */}
        {activeImportMode === 'paste' && (
          <div key="tab-paste" className="space-y-4">
            <div className="p-4 bg-indigo-50/70 rounded-xl border border-indigo-200 text-xs text-indigo-950 space-y-2">
              <strong className="text-indigo-900 block font-bold text-sm">
                📋 Paste Cepat dari Microsoft Excel / Google Sheets
              </strong>
              <p className="text-[11px] text-indigo-900 leading-relaxed">
                <span>Di file Excel Anda, cukup </span>
                <strong>blok kolom</strong>
                <span>: </span>
                <code>Nama Siswa, NISN, Soal 1, Soal 2, Soal 3...</code>
                <span> lalu tekan </span>
                <strong>Ctrl+C</strong>
                <span>. Kemudian klik kotak di bawah dan tekan </span>
                <strong>Ctrl+V</strong>
                <span> lalu klik tombol </span>
                <em>Masukkan ke Tabel</em>
                <span>.</span>
              </p>
            </div>

            <textarea
              rows={6}
              value={excelPasteText}
              onChange={(e) => setExcelPasteText(e.target.value)}
              className="w-full text-xs font-mono px-3 py-2 border border-slate-200 rounded-lg focus:outline-none focus:ring-1 focus:ring-indigo-600"
              placeholder={`Contoh baris yang di-copy dari Excel:\nAhmad Faiz\t0081234501\tB\tA, C, D\tB, S, B\t0.5\tfotosintesis\nBernadetta\t0081234502\tB\tA, C\tB, B, B\t1/2\tfotosintesa`}
            />

            <button
              type="button"
              onClick={handleProcessExcelPaste}
              disabled={!excelPasteText.trim()}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-bold text-white bg-indigo-700 hover:bg-indigo-800 disabled:bg-slate-300 rounded-lg shadow-xs transition-colors"
            >
              <ClipboardPaste className="w-4 h-4" />
              <span>Masukkan ke Tabel Kolom</span>
            </button>
          </div>
        )}

        {/* TAB 3: UNGGAH BERKAS CSV */}
        {activeImportMode === 'csv' && (
          <div key="tab-upload" className="space-y-4">
            <div className="p-4 bg-emerald-50/60 rounded-xl border border-emerald-200 text-xs text-emerald-950 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <strong className="block text-sm font-bold text-emerald-900">
                  Unggah Berkas File Nilai:
                </strong>
                <p className="text-[11px] text-emerald-800 mt-0.5">
                  Mendukung file CSV berpemisah titik koma (;) standar Excel Indonesia maupun koma (,).
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleDownloadExcelTemplate(';')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-white border border-emerald-300 text-emerald-900 rounded-md hover:bg-emerald-50 font-bold text-xs shadow-xs"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Unduh Template Excel (;)</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleDownloadExcelTemplate(',')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-white border border-slate-300 text-slate-700 rounded-md hover:bg-slate-50 font-medium text-xs shadow-xs"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>CSV (,)</span>
                </button>
              </div>
            </div>

            <div className="border-2 border-dashed border-slate-200 hover:border-slate-300 rounded-xl p-8 text-center bg-slate-50/50">
              <Upload className="w-8 h-8 text-slate-400 mx-auto mb-2" />
              <label className="cursor-pointer">
                <span className="text-xs font-semibold text-blue-700 hover:underline">
                  Klik untuk pilih file .CSV
                </span>
                <span className="text-xs text-slate-500"> atau seret ke area ini</span>
                <input
                  type="file"
                  accept=".csv,text/csv,text/plain"
                  onChange={handleFileUpload}
                  className="hidden"
                />
              </label>
            </div>
          </div>
        )}

        {/* TAB 4: SCAN OCR */}
        {activeImportMode === 'ocr' && (
          <div key="tab-ocr" className="space-y-4">
            {/* BANNER TEMPLATE LJK SIAP CETAK / UNDUH */}
            <div className="bg-gradient-to-r from-blue-50 via-indigo-50 to-purple-50 border border-blue-200 rounded-xl p-4 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 shadow-xs">
              <div className="flex items-center gap-3">
                <div className="p-2.5 bg-blue-700 text-white rounded-xl shadow-xs shrink-0">
                  <CheckSquare className="w-5 h-5" />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-bold text-slate-900">
                      Template Lembar Jawaban Siswa (LJK Standar Cetak A4)
                    </span>
                    <span className="text-[10px] bg-blue-100 text-blue-800 font-semibold px-2 py-0.5 rounded-full">
                      Direkomendasikan
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-600 mt-0.5">
                    Gunakan LJK OMR standar A4 (menghitamkan bulatan pilihan) dengan marker sudut bidik kamera agar hasil foto ujian dapat dipindai OCR dengan akurasi tinggi.
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setShowAnswerSheetModal(true)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold text-white bg-blue-700 hover:bg-blue-800 rounded-lg shadow-xs transition-colors shrink-0"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>Cetak / Unduh Template LJK A4</span>
              </button>
            </div>

            <div className="p-4 bg-purple-50/50 rounded-lg border border-purple-100 text-xs text-purple-950">
              <strong className="text-purple-900 block font-semibold mb-1">
                Filter Pembersih Noise OCR Otomatis:
              </strong>
              <p className="text-[11px] text-purple-800 leading-relaxed">
                Menghapus noise scanner (seperti simbol anomali ^, ~, |, perbaikan huruf 'l' dan angka '1') lalu memetakan ke kolom masing-masing nomor soal.
              </p>
            </div>

            <textarea
              rows={6}
              value={ocrRawText}
              onChange={(e) => setOcrRawText(e.target.value)}
              className="w-full text-xs font-mono px-3 py-2 border border-slate-200 rounded-lg focus:outline-none focus:ring-1 focus:ring-purple-600"
              placeholder="Tempelkan hasil teks scan kamera..."
            />

            {ocrCleanedNotes.length > 0 && (
              <div key="ocr-notes-box" className="p-3 bg-slate-50 border border-slate-200 rounded-lg text-xs font-mono text-slate-600 space-y-1">
                <span className="font-bold text-slate-800 block">Log Pembersihan OCR:</span>
                {ocrCleanedNotes.map((note, notePos) => {
                  const occurrence = ocrCleanedNotes
                    .slice(0, notePos)
                    .filter((prevNote) => prevNote === note).length;
                  const safeKey = `ocr-note-${occurrence}-${note.slice(0, 40)}`;
                  return (
                    <div key={safeKey} className="flex items-center gap-1.5 text-emerald-700">
                      <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                      <span>{note}</span>
                    </div>
                  );
                })}
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleProcessOcr}
                disabled={!ocrRawText.trim()}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-purple-700 hover:bg-purple-800 disabled:bg-slate-300 rounded-lg transition-colors"
              >
                <ScanText className="w-3.5 h-3.5" />
                <span>Bersihkan &amp; Masukkan ke Kolom Tabel</span>
              </button>

              <label className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg cursor-pointer transition-colors shadow-2xs">
                <FileText className="w-3.5 h-3.5" />
                <span>Unggah PDF Hasil Scan (HD)</span>
                <input
                  type="file"
                  accept="application/pdf,.pdf"
                  onChange={handleDirectPdfUpload}
                  disabled={Boolean(pdfScanState?.isRunning)}
                  className="hidden"
                />
              </label>

              <button
                type="button"
                onClick={() => setUsePrecisionOmrPdf((v) => !v)}
                className={`inline-flex items-center gap-1.5 px-2.5 py-2 text-[11px] font-bold rounded-lg border transition-colors ${
                  usePrecisionOmrPdf
                    ? 'bg-indigo-50 text-indigo-900 border-indigo-300'
                    : 'bg-slate-50 text-slate-600 border-slate-200'
                }`}
                title="Deteksi piksel OMR lokal khusus Pilihan Ganda saat memindai PDF (otomatis fallback ke AI Vision bila 4 sudut gagal terdeteksi)"
              >
                <Crosshair className={`w-3.5 h-3.5 ${usePrecisionOmrPdf ? 'text-indigo-700' : 'text-slate-400'}`} />
                <span className="inline-flex items-center gap-1">
                  <span>Mode OMR Presisi (Beta):</span>
                  <span>{usePrecisionOmrPdf ? 'AKTIF' : 'MATI'}</span>
                </span>
              </button>

              <button
                type="button"
                onClick={() => setActiveImportMode('camera')}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-blue-800 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-lg transition-colors"
              >
                <Camera className="w-3.5 h-3.5" />
                <span>Pindai via Kamera / Unggah Foto</span>
              </button>
            </div>

            {/* Progress & Status Pemindaian PDF Per-Halaman */}
            {pdfScanState && (
              <div key="pdf-scan-status" className="p-3.5 bg-indigo-50/80 border border-indigo-200 rounded-xl space-y-2">
                <div className="flex items-center justify-between gap-2 text-xs font-bold text-indigo-950">
                  <span className="truncate">
                    {pdfScanState.isRunning ? (
                      <span key="pdf-running">
                        {`Memindai PDF Halaman ${pdfScanState.currentPage} dari ${pdfScanState.totalPages}: ${pdfScanState.fileName}`}
                      </span>
                    ) : (
                      <span key="pdf-done">
                        {`PDF Selesai: ${pdfScanState.fileName}`}
                      </span>
                    )}
                  </span>
                  <div className="flex items-center gap-2 shrink-0">
                    {pdfScanState.isRunning ? (
                      <button
                        key="btn-pdf-stop"
                        type="button"
                        onClick={() => {
                          pdfCancelRef.current = true;
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1 bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-bold rounded-md"
                      >
                        <StopCircle className="w-3 h-3" />
                        <span>Hentikan</span>
                      </button>
                    ) : (
                      <button
                        key="btn-pdf-table"
                        type="button"
                        onClick={() => setActiveImportMode('table')}
                        className="px-2.5 py-1 bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold rounded-md"
                      >
                        <span>{`Lihat Tabel (${safeSubmissions.length})`}</span>
                      </button>
                    )}
                  </div>
                </div>

                {pdfScanState.totalPages > 0 && (
                  <div key="pdf-progress-bar" className="w-full h-2 bg-indigo-100 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-indigo-600 transition-all duration-300"
                      style={{
                        width: `${Math.round(
                          (pdfScanState.currentPage / Math.max(1, pdfScanState.totalPages)) * 100
                        )}%`,
                      }}
                    />
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-indigo-900">
                  <span>
                    <span>Tersimpan otomatis per halaman: </span>
                    <strong>{`${pdfScanState.savedCount} siswa`}</strong>
                    <span> (Resolusi HD + Penajaman Kontras LJK)</span>
                  </span>
                  {(pdfScanState?.failedPages?.length || 0) > 0 && (
                    <span key="pdf-fail-count" className="text-rose-700 font-semibold">
                      <span>{`Gagal: ${pdfScanState.failedPages.length} halaman`}</span>
                    </span>
                  )}
                </div>

                {pdfScanState.error && (
                  <div key="pdf-error-box" className="flex items-start gap-1.5 text-xs text-rose-700 font-medium bg-white p-2 rounded-lg border border-rose-200">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>{pdfScanState.error}</span>
                  </div>
                )}

                {!pdfScanState.isRunning && (pdfScanState?.failedPages?.length || 0) > 0 && (
                  <div key="pdf-failed-list" className="text-[10px] text-rose-700 bg-white p-2 rounded-lg border border-rose-200 space-y-0.5 max-h-24 overflow-y-auto">
                    {(pdfScanState.failedPages || []).map((fp) => (
                      <div key={`pdf-fail-p${fp.page}`}>
                        <span>{`Hal. ${fp.page}: ${fp.reason}`}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {/* MODAL PANDUAN FORMAT */}
      {showGuideModal && (
        <div key="modal-guide" className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-xs">
          <div className="bg-white rounded-2xl shadow-xl border border-slate-200 w-full max-w-xl max-h-[90vh] flex flex-col overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between bg-slate-50">
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <HelpCircle className="w-4 h-4 text-blue-700" />
                <span>Petunjuk Format Kolom Soal Sendiri-Sendiri</span>
              </h3>
              <button
                onClick={() => setShowGuideModal(false)}
                className="text-xs text-slate-400 hover:text-slate-700 font-semibold"
              >
                Tutup
              </button>
            </div>

            <div className="p-6 overflow-y-auto space-y-3 text-xs text-slate-700">
              <p className="text-slate-600 leading-relaxed">
                Di file Excel maupun pada tabel di aplikasi, setiap butir soal menempati satu kolom tersendiri:
              </p>
              <div className="p-3 bg-slate-50 rounded-lg border border-slate-200 font-mono text-[11px] space-y-1">
                <div>Kolom A: <strong>No</strong> (Nomor Urut / Absen)</div>
                <div>Kolom B: <strong>Nama_Siswa</strong> (Nama Lengkap)</div>
                <div>Kolom C: <strong>NISN</strong> (Nomor Induk Siswa)</div>
                <div>Kolom D dst: <strong>Soal 1</strong>, <strong>Soal 2</strong>, <strong>Soal 3</strong> ... (Satu kolom per butir soal)</div>
              </div>

              <div className="space-y-2 pt-2">
                <div className="font-bold text-slate-900">Format Isi Sel Jawaban:</div>
                <ul className="list-disc pl-4 space-y-1 text-slate-600">
                  <li><strong>PG:</strong> Tulis 1 huruf (contoh: <code>A</code>, <code>B</code>, <code>C</code>, <code>D</code>)</li>
                  <li><strong>PGK:</strong> Tulis huruf dipisah koma (contoh: <code>A, C, D</code>)</li>
                  <li><strong>Benar/Salah:</strong> Tulis B atau S (contoh: <code>B, S, B</code>)</li>
                  <li><strong>Isian:</strong> Tulis kata kunci atau angka desimal/pecahan (contoh: <code>0.5</code> atau <code>fotosintesis</code>)</li>
                  <li><strong>Hitungan/Esai:</strong> Tuliskan langkah atau kalimat penjelasan</li>
                </ul>
              </div>
            </div>

            <div className="px-6 py-3 border-t border-slate-200 bg-slate-50 flex justify-end">
              <button
                type="button"
                onClick={() => setShowGuideModal(false)}
                className="px-4 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg"
              >
                Tutup Panduan
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL TEMPLATE LEMBAR JAWABAN SISWA (LJK CETAK A4) */}
      {showAnswerSheetModal && (
        <ErrorBoundary
          key="modal-answer-sheet"
          fallbackTitle="Template LJK A4 Mengalami Kendala"
          onReset={() => setShowAnswerSheetModal(false)}
        >
          <AnswerSheetTemplateModal
            isOpen={showAnswerSheetModal}
            onClose={() => setShowAnswerSheetModal(false)}
            meta={meta || DEFAULT_SCHOOL_META}
            questions={safeQuestions}
          />
        </ErrorBoundary>
      )}
    </div>
  );
};
