import React, { useState, useEffect, useRef, useMemo } from 'react';
import { OnlineExamPayload, PublicQuestionItem } from '../types/grader';
import {
  loadGasConfig,
  validateAndFetchOnlineExam,
  submitOnlineExamAnswer,
} from '../services/gasService';
import {
  KeyRound,
  User,
  GraduationCap,
  Hash,
  ShieldAlert,
  ShieldCheck,
  CheckCircle2,
  AlertTriangle,
  Send,
  Lock,
  BookOpen,
  Clock,
  FileCheck2,
  X,
} from 'lucide-react';

interface SubmittedReceipt {
  examId: string;
  examTitle: string;
  subject: string;
  studentName: string;
  studentClass: string;
  attendanceNumber: string;
  submittedAt: string;
  tabSwitchCount: number;
  answeredCount: number;
  totalQuestions: number;
}

const getSubmissionLockKey = (examId: string) =>
  `smartgrader_student_submitted_${examId.trim() || 'default'}`;

function loadLockedReceipt(examId: string): SubmittedReceipt | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(getSubmissionLockKey(examId));
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as SubmittedReceipt) : null;
  } catch {
    return null;
  }
}

function saveLockedReceipt(examId: string, receipt: SubmittedReceipt): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(getSubmissionLockKey(examId), JSON.stringify(receipt));
  } catch (err) {
    console.error('Failed to save submission lock:', err);
  }
}

export const StudentDigitalSheet: React.FC = () => {
  const urlParams = useMemo(
    () =>
      typeof window !== 'undefined'
        ? new URLSearchParams(window.location.search)
        : new URLSearchParams(''),
    []
  );
  const urlExamId = (urlParams.get('examId') || '').trim();
  const urlGasUrl = (urlParams.get('gas') || '').trim();

  const resolvedGasUrl = useMemo(() => {
    if (urlGasUrl) return urlGasUrl;
    return loadGasConfig()?.webAppUrl || '';
  }, [urlGasUrl]);

  // Stage: 'gate' | 'exam' | 'submitted'
  const [stage, setStage] = useState<'gate' | 'exam' | 'submitted'>('gate');
  const [lockedReceipt, setLockedReceipt] = useState<SubmittedReceipt | null>(() =>
    urlExamId ? loadLockedReceipt(urlExamId) : null
  );

  // Student Identity & Token Gate Form
  const [studentName, setStudentName] = useState('');
  const [studentClass, setStudentClass] = useState('');
  const [attendanceNumber, setAttendanceNumber] = useState('');
  const [tokenInput, setTokenInput] = useState('');
  const [isVerifying, setIsVerifying] = useState(false);
  const [gateError, setGateError] = useState<string | null>(null);

  // Loaded Sanitized Exam (NO answer keys)
  const [exam, setExam] = useState<OnlineExamPayload | null>(null);
  const [answers, setAnswers] = useState<Record<string, any>>({});

  // Anti-Cheat Tab Switch Tracking
  const [tabSwitchCount, setTabSwitchCount] = useState(0);
  const [showTabWarning, setShowTabWarning] = useState(false);
  const lastTabSwitchRef = useRef<number>(0);

  // Submission State & Modal
  const [showConfirmModal, setShowConfirmModal] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  // Check initial lock
  useEffect(() => {
    if (urlExamId) {
      const existing = loadLockedReceipt(urlExamId);
      if (existing) {
        setLockedReceipt(existing);
        setStage('submitted');
      }
    }
  }, [urlExamId]);

  // Lightweight Anti-Cheat: visibilitychange & window.blur
  useEffect(() => {
    if (stage !== 'exam') return;

    const recordTabSwitch = () => {
      const now = Date.now();
      // Debounce 800ms so simultaneous blur + visibilitychange counts once
      if (now - lastTabSwitchRef.current < 800) return;
      lastTabSwitchRef.current = now;
      setTabSwitchCount((prev) => prev + 1);
      setShowTabWarning(true);
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden' || document.hidden) {
        recordTabSwitch();
      }
    };

    const handleWindowBlur = () => {
      recordTabSwitch();
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('blur', handleWindowBlur);

    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('blur', handleWindowBlur);
    };
  }, [stage]);

  // Verify Identity & Token Gate
  const handleEnterExam = async (e: React.FormEvent) => {
    e.preventDefault();
    setGateError(null);

    const cleanName = studentName.trim();
    const cleanClass = studentClass.trim();
    const cleanAbsen = attendanceNumber.trim();
    const cleanToken = tokenInput.trim().toUpperCase();

    if (!cleanName || !cleanClass || !cleanAbsen) {
      setGateError('Mohon lengkapi Nama Lengkap, Kelas, dan Nomor Absen terlebih dahulu.');
      return;
    }

    if (cleanToken.length < 4) {
      setGateError('Masukkan Token Ujian (6 karakter huruf kapital/angka) dari guru Anda.');
      return;
    }

    setIsVerifying(true);
    const res = await validateAndFetchOnlineExam(resolvedGasUrl, urlExamId, cleanToken);
    setIsVerifying(false);

    if (!res.success || !res.exam) {
      setGateError(
        res.message || 'Token Ujian tidak valid. Akses ke lembar soal ditolak.'
      );
      return;
    }

    // Check localStorage lock by exact examId returned from backend
    const existingLock = loadLockedReceipt(res.exam.examId);
    if (existingLock) {
      setLockedReceipt(existingLock);
      setStage('submitted');
      return;
    }

    setExam(res.exam);
    setStage('exam');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  // Answer updaters
  const handlePgSelect = (qId: string, letter: string) => {
    setAnswers((prev) => ({ ...prev, [qId]: letter }));
  };

  const handlePgkToggle = (qId: string, optionId: string) => {
    setAnswers((prev) => {
      const currentRaw = String(prev[qId] || '');
      const currentList = currentRaw
        ? currentRaw.split(',').map((s) => s.trim()).filter(Boolean)
        : [];
      const exists = currentList.includes(optionId);
      const nextList = exists
        ? currentList.filter((item) => item !== optionId)
        : [...currentList, optionId].sort();
      return { ...prev, [qId]: nextList.join(', ') };
    });
  };

  const handleBsToggle = (qId: string, stmtId: string, val: boolean) => {
    setAnswers((prev) => {
      const currentObj =
        prev[qId] && typeof prev[qId] === 'object' && !Array.isArray(prev[qId])
          ? prev[qId]
          : {};
      return {
        ...prev,
        [qId]: {
          ...currentObj,
          [stmtId]: val,
        },
      };
    });
  };

  const handleTextAnswer = (qId: string, text: string) => {
    setAnswers((prev) => ({ ...prev, [qId]: text }));
  };

  const isQuestionAnswered = (q: PublicQuestionItem): boolean => {
    const val = answers?.[q?.id];
    if (val === undefined || val === null) return false;
    if (q?.type === 'bs') {
      if (typeof val !== 'object') return false;
      const totalStmts = q?.bsStatements?.length || 0;
      const answeredStmts = Object.keys(val).length;
      return totalStmts > 0 ? answeredStmts === totalStmts : answeredStmts > 0;
    }
    return String(val).trim().length > 0;
  };

  const safeExamQuestions = useMemo(
    () => (Array.isArray(exam?.questions) ? exam.questions.filter(Boolean) : []),
    [exam]
  );

  const answeredCount = useMemo(() => {
    if (!exam) return 0;
    return safeExamQuestions.filter((q) => isQuestionAnswered(q)).length;
  }, [exam, safeExamQuestions, answers]);

  // Final Submit
  const handleConfirmSubmit = async () => {
    if (!exam) return;
    setSubmitError(null);
    setIsSubmitting(true);

    const res = await submitOnlineExamAnswer(resolvedGasUrl, {
      examId: exam?.examId || urlExamId || 'UJIAN-AKTIF',
      token: tokenInput.trim().toUpperCase(),
      studentName: studentName.trim(),
      studentClass: studentClass.trim(),
      attendanceNumber: attendanceNumber.trim(),
      answers: answers || {},
      tabSwitchCount,
    });

    setIsSubmitting(false);

    if (!res?.success) {
      setSubmitError(
        res?.message || 'Gagal mengirim jawaban ke server. Mohon coba klik kirim lagi.'
      );
      return;
    }

    const receipt: SubmittedReceipt = {
      examId: exam?.examId || urlExamId || 'UJIAN-AKTIF',
      examTitle: exam?.title || 'Asesmen Digital Siswa',
      subject: exam?.subject || 'Mata Pelajaran',
      studentName: studentName.trim(),
      studentClass: studentClass.trim(),
      attendanceNumber: attendanceNumber.trim(),
      submittedAt: res.timestamp || new Date().toISOString(),
      tabSwitchCount,
      answeredCount,
      totalQuestions: safeExamQuestions.length,
    };

    saveLockedReceipt(receipt.examId, receipt);
    if (urlExamId && urlExamId !== receipt.examId) {
      saveLockedReceipt(urlExamId, receipt);
    }

    setShowConfirmModal(false);
    setLockedReceipt(receipt);
    setStage('submitted');
    if (typeof window !== 'undefined') {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  // =========================================================================
  // VIEW 3: SUBMITTED & SESSION LOCKED
  // =========================================================================
  if (stage === 'submitted' && lockedReceipt) {
    return (
      <div className="min-h-screen bg-slate-100 flex items-center justify-center p-4">
        <div className="w-full max-w-md bg-white rounded-2xl border border-slate-200 shadow-lg overflow-hidden">
          <div className="bg-emerald-700 text-white px-6 py-6 text-center space-y-2">
            <div className="w-14 h-14 mx-auto rounded-full bg-white/15 flex items-center justify-center">
              <CheckCircle2 className="w-8 h-8 text-emerald-200" />
            </div>
            <h1 className="text-lg font-bold">Jawaban Berhasil Dikumpulkan</h1>
            <p className="text-xs text-emerald-100">
              Sesi ujian Anda untuk paket ini telah dikunci di perangkat ini.
            </p>
          </div>

          <div className="p-6 space-y-4 text-xs">
            <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-2">
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">Ujian / Mapel</span>
                <span className="font-bold text-slate-900 text-right">
                  {lockedReceipt.subject} ({lockedReceipt.examId})
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">Nama Siswa</span>
                <span className="font-bold text-slate-900 text-right">
                  {lockedReceipt.studentName}
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">Kelas / No. Absen</span>
                <span className="font-semibold text-slate-800 text-right">
                  {lockedReceipt.studentClass} · Absen {lockedReceipt.attendanceNumber}
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">Soal Terjawab</span>
                <span className="font-mono font-bold text-emerald-700">
                  {lockedReceipt.answeredCount} / {lockedReceipt.totalQuestions} butir
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">Catatan Pindah Tab</span>
                <span
                  className={`font-mono font-bold ${
                    lockedReceipt.tabSwitchCount > 0 ? 'text-amber-700' : 'text-emerald-700'
                  }`}
                >
                  {lockedReceipt.tabSwitchCount}x
                </span>
              </div>
              <div className="flex justify-between gap-2 pt-1 border-t border-slate-200">
                <span className="text-slate-500">Waktu Kumpul</span>
                <span className="font-mono text-slate-700">
                  {new Date(lockedReceipt.submittedAt).toLocaleString('id-ID')}
                </span>
              </div>
            </div>

            <div className="flex items-start gap-2.5 p-3 rounded-xl bg-blue-50 border border-blue-200 text-blue-900 text-[11px]">
              <Lock className="w-4 h-4 text-blue-700 shrink-0 mt-0.5" />
              <span>
                Anda tidak dapat mengirim ulang jawaban untuk ujian yang sama. Silakan tutup halaman ini atau ikuti arahan guru pengawas.
              </span>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // =========================================================================
  // VIEW 1: TOKEN & IDENTITY GATE
  // =========================================================================
  if (stage === 'gate') {
    return (
      <div className="min-h-screen bg-slate-100 flex items-center justify-center p-4">
        <div className="w-full max-w-md bg-white rounded-2xl border border-slate-200 shadow-lg overflow-hidden">
          <div className="bg-slate-900 text-white px-6 py-5 space-y-1.5">
            <div className="inline-flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-blue-300 bg-blue-500/15 border border-blue-400/30 px-2.5 py-0.5 rounded-full">
              <FileCheck2 className="w-3 h-3" />
              <span>Lembar Jawaban Digital Siswa</span>
            </div>
            <h1 className="text-lg font-bold tracking-tight">Masuk Ruang Ujian</h1>
            <p className="text-xs text-slate-300">
              Isi identitas diri dan masukkan <strong>Token Ujian</strong> dari guru untuk membuka soal.
            </p>
            {urlExamId && (
              <div className="pt-1 text-[11px] font-mono text-emerald-300">
                Kode Paket Ujian: {urlExamId}
              </div>
            )}
          </div>

          <form onSubmit={handleEnterExam} className="p-6 space-y-4">
            {gateError && (
              <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-900 text-xs flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                <span>{gateError}</span>
              </div>
            )}

            <div className="space-y-1.5">
              <label className="block text-xs font-bold text-slate-800">
                Nama Lengkap Siswa
              </label>
              <div className="relative">
                <User className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  required
                  value={studentName}
                  onChange={(e) => setStudentName(e.target.value)}
                  placeholder="Contoh: Ahmad Fauzi"
                  className="w-full pl-9 pr-3 py-2.5 text-sm border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <label className="block text-xs font-bold text-slate-800">Kelas</label>
                <div className="relative">
                  <GraduationCap className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    required
                    value={studentClass}
                    onChange={(e) => setStudentClass(e.target.value)}
                    placeholder="Contoh: 5B"
                    className="w-full pl-9 pr-3 py-2.5 text-sm border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-bold text-slate-800">Nomor Absen</label>
                <div className="relative">
                  <Hash className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    required
                    value={attendanceNumber}
                    onChange={(e) => setAttendanceNumber(e.target.value)}
                    placeholder="Contoh: 07"
                    className="w-full pl-9 pr-3 py-2.5 text-sm font-mono border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
                  />
                </div>
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-bold text-slate-800">
                Token Ujian (6 Karakter)
              </label>
              <div className="relative">
                <KeyRound className="w-4 h-4 text-blue-600 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  required
                  maxLength={6}
                  value={tokenInput}
                  onChange={(e) =>
                    setTokenInput(
                      e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '')
                    )
                  }
                  placeholder="Contoh: A7K9M2"
                  className="w-full pl-9 pr-3 py-2.5 text-base font-mono font-bold tracking-[0.25em] uppercase border-2 border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600 bg-slate-50"
                />
              </div>
              <p className="text-[11px] text-slate-500">
                Mintalah Token Ujian 6 karakter kepada guru atau pengawas ujian.
              </p>
            </div>

            <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-[11px] text-amber-950 flex items-start gap-2">
              <ShieldCheck className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
              <span>
                Selama ujian berlangsung, sistem mencatat aktivitas perpindahan tab/aplikasi secara otomatis. Kerjakan dengan jujur dan fokus.
              </span>
            </div>

            <button
              type="submit"
              disabled={isVerifying}
              className="w-full py-3 px-4 bg-blue-700 hover:bg-blue-800 disabled:bg-slate-400 text-white text-sm font-bold rounded-xl shadow-sm transition-colors flex items-center justify-center gap-2"
            >
              {isVerifying ? (
                <span>Memverifikasi Token...</span>
              ) : (
                <>
                  <KeyRound className="w-4 h-4" />
                  <span>Verifikasi Token &amp; Buka Soal</span>
                </>
              )}
            </button>
          </form>
        </div>
      </div>
    );
  }

  // =========================================================================
  // VIEW 2: ACTIVE DIGITAL ANSWER SHEET
  // =========================================================================
  if (!exam) return null;

  return (
    <div className="min-h-screen bg-slate-100 pb-24">
      {/* Sticky Student Exam Header */}
      <header className="sticky top-0 z-30 bg-white/95 backdrop-blur-xs border-b border-slate-200 shadow-xs">
        <div className="max-w-3xl mx-auto px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded bg-blue-100 text-blue-800">
                {exam.subject}
              </span>
              <span className="text-[11px] text-slate-500 font-medium truncate">
                {exam.schoolName}
              </span>
            </div>
            <h1 className="text-sm sm:text-base font-bold text-slate-900 truncate mt-0.5">
              {exam.title}
            </h1>
            <div className="text-[11px] text-slate-600 flex items-center gap-2 flex-wrap">
              <span className="font-semibold text-slate-800">{studentName}</span>
              <span>·</span>
              <span>Kelas {studentClass}</span>
              <span>·</span>
              <span>Absen {attendanceNumber}</span>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <div className="px-2.5 py-1.5 rounded-lg bg-slate-100 border border-slate-200 text-xs font-mono font-bold text-slate-800">
              {answeredCount}/{safeExamQuestions.length} Terjawab
            </div>

            <div
              className={`px-2.5 py-1.5 rounded-lg border text-xs font-bold flex items-center gap-1.5 ${
                tabSwitchCount > 0
                  ? 'bg-amber-50 border-amber-300 text-amber-800'
                  : 'bg-emerald-50 border-emerald-200 text-emerald-800'
              }`}
            >
              {tabSwitchCount > 0 ? (
                <>
                  <ShieldAlert className="w-3.5 h-3.5 text-amber-600" />
                  <span>Pindah Tab: {tabSwitchCount}x</span>
                </>
              ) : (
                <>
                  <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
                  <span>Fokus Aktif</span>
                </>
              )}
            </div>
          </div>
        </div>
      </header>

      <main className="max-w-3xl mx-auto px-4 py-5 space-y-4">
        {/* Soft Tab-Switch Warning Banner */}
        {showTabWarning && (
          <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-300 text-amber-950 text-xs flex items-start justify-between gap-3 shadow-xs">
            <div className="flex items-start gap-2.5">
              <ShieldAlert className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
              <div>
                <div className="font-bold">
                  Peringatan Lembut: Terdeteksi Meninggalkan Halaman Ujian ({tabSwitchCount}x)
                </div>
                <p className="text-[11px] text-amber-900 mt-0.5">
                  Jumlah perpindahan tab tercatat dan akan dikirim bersama lembar jawaban Anda ke guru. Harap tetap fokus pada halaman ini hingga selesai.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setShowTabWarning(false)}
              className="p-1 text-amber-700 hover:text-amber-950 rounded"
              title="Tutup peringatan"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* Exam Metadata Banner */}
        <div className="bg-white rounded-xl border border-slate-200 p-4 text-xs text-slate-600 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <BookOpen className="w-4 h-4 text-blue-600 shrink-0" />
            <span>
              Guru Pengampu: <strong className="text-slate-900">{exam?.teacherName || 'Guru'}</strong>
            </span>
          </div>
          <div className="flex items-center gap-2 font-mono text-[11px]">
            <Clock className="w-3.5 h-3.5 text-slate-400" />
            <span>
              {exam?.semester || '-'} · TA {exam?.academicYear || '-'}
            </span>
          </div>
        </div>

        {/* Questions List */}
        <div className="space-y-4">
          {safeExamQuestions.map((q) => {
            const answered = isQuestionAnswered(q);
            const pgOptions =
              Array.isArray(q?.options) && q.options.length > 0
                ? q.options
                : ['A', 'B', 'C', 'D'];
            const pgkOptions =
              Array.isArray(q?.pgkOptions) && q.pgkOptions.length > 0
                ? q.pgkOptions
                : [
                    { id: 'A', label: 'Pilihan A' },
                    { id: 'B', label: 'Pilihan B' },
                    { id: 'C', label: 'Pilihan C' },
                    { id: 'D', label: 'Pilihan D' },
                  ];

            return (
              <div
                key={q.id}
                className={`bg-white rounded-2xl border p-4 sm:p-5 shadow-xs transition-colors ${
                  answered ? 'border-emerald-300/80' : 'border-slate-200'
                }`}
              >
                <div className="flex items-start justify-between gap-2 mb-3">
                  <div className="flex items-center gap-2">
                    <span className="w-7 h-7 rounded-lg bg-slate-900 text-white font-mono font-bold text-xs flex items-center justify-center shrink-0">
                      {q.number}
                    </span>
                    <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded bg-slate-100 text-slate-700">
                      {q.type === 'pg' && 'Pilihan Ganda'}
                      {q.type === 'pgk' && 'Pilihan Ganda Kompleks'}
                      {q.type === 'bs' && 'Benar / Salah'}
                      {q.type === 'isian' && 'Isian Singkat'}
                      {q.type === 'hitungan' && 'Soal Hitungan'}
                      {q.type === 'esai' && 'Uraian / Esai'}
                    </span>
                  </div>
                  {answered && (
                    <span className="text-[11px] font-semibold text-emerald-700 flex items-center gap-1">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>Terisi</span>
                    </span>
                  )}
                </div>

                {/* Question Prompt */}
                <p className="text-sm text-slate-900 font-medium leading-relaxed whitespace-pre-line mb-4">
                  {q.prompt || `Soal Nomor ${q.number}`}
                </p>

                {/* PG: Radio Buttons */}
                {q.type === 'pg' && (
                  <div className="space-y-2">
                    {pgOptions.map((optText, idx) => {
                      const prefixMatch = optText.trim().match(/^([A-E])[\.\)\s:-]/i);
                      const letter = prefixMatch
                        ? prefixMatch[1].toUpperCase()
                        : String.fromCharCode(65 + idx);
                      const isSelected = answers[q.id] === letter;

                      return (
                        <label
                          key={letter}
                          className={`flex items-center gap-3 p-3 rounded-xl border cursor-pointer transition-all ${
                            isSelected
                              ? 'bg-blue-50 border-blue-600 text-blue-950 font-semibold shadow-2xs'
                              : 'bg-white border-slate-200 hover:bg-slate-50 text-slate-800'
                          }`}
                        >
                          <input
                            type="radio"
                            name={`q_${q.id}`}
                            value={letter}
                            checked={isSelected}
                            onChange={() => handlePgSelect(q.id, letter)}
                            className="w-4 h-4 text-blue-600 accent-blue-600 shrink-0"
                          />
                          <span className="text-xs sm:text-sm">{optText}</span>
                        </label>
                      );
                    })}
                  </div>
                )}

                {/* PGK: Multiple Checkboxes */}
                {q.type === 'pgk' && (
                  <div className="space-y-2">
                    <div className="text-[11px] text-slate-500 mb-1">
                      Boleh memilih lebih dari satu jawaban yang benar:
                    </div>
                    {pgkOptions.map((opt) => {
                      const selectedList = String(answers[q.id] || '')
                        .split(',')
                        .map((s) => s.trim())
                        .filter(Boolean);
                      const isChecked = selectedList.includes(opt.id);

                      return (
                        <label
                          key={opt.id}
                          className={`flex items-center gap-3 p-3 rounded-xl border cursor-pointer transition-all ${
                            isChecked
                              ? 'bg-indigo-50 border-indigo-600 text-indigo-950 font-semibold'
                              : 'bg-white border-slate-200 hover:bg-slate-50 text-slate-800'
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={isChecked}
                            onChange={() => handlePgkToggle(q.id, opt.id)}
                            className="w-4 h-4 rounded accent-indigo-600 shrink-0"
                          />
                          <span className="text-xs sm:text-sm">
                            <strong className="mr-1.5">{opt.id}.</strong>
                            {opt.label}
                          </span>
                        </label>
                      );
                    })}
                  </div>
                )}

                {/* BS: Per-Statement Benar / Salah */}
                {q.type === 'bs' && (
                  <div className="space-y-2.5">
                    {(q.bsStatements || []).map((stmt, sIdx) => {
                      const val = answers[q.id]?.[stmt.id];
                      return (
                        <div
                          key={stmt.id}
                          className="p-3 rounded-xl bg-slate-50 border border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
                        >
                          <span className="text-xs sm:text-sm text-slate-800">
                            <strong className="font-mono mr-1.5">{sIdx + 1}.</strong>
                            {stmt.statement}
                          </span>
                          <div className="flex items-center gap-2 shrink-0">
                            <button
                              type="button"
                              onClick={() => handleBsToggle(q.id, stmt.id, true)}
                              className={`px-3.5 py-1.5 rounded-lg text-xs font-bold border transition-colors ${
                                val === true
                                  ? 'bg-emerald-600 text-white border-emerald-600'
                                  : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                              }`}
                            >
                              Benar
                            </button>
                            <button
                              type="button"
                              onClick={() => handleBsToggle(q.id, stmt.id, false)}
                              className={`px-3.5 py-1.5 rounded-lg text-xs font-bold border transition-colors ${
                                val === false
                                  ? 'bg-rose-600 text-white border-rose-600'
                                  : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                              }`}
                            >
                              Salah
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                {/* ISIAN SINGKAT */}
                {q.type === 'isian' && (
                  <div className="space-y-1.5">
                    <input
                      type="text"
                      value={String(answers[q.id] || '')}
                      onChange={(e) => handleTextAnswer(q.id, e.target.value)}
                      placeholder="Ketik jawaban singkat Anda di sini..."
                      className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
                    />
                    {q.isMathEquivalent && (
                      <p className="text-[11px] text-slate-500">
                        Angka desimal atau pecahan (misal 0,5 atau 1/2) dapat diterima.
                      </p>
                    )}
                  </div>
                )}

                {/* HITUNGAN / ESAI */}
                {(q.type === 'hitungan' || q.type === 'esai') && (
                  <textarea
                    rows={4}
                    value={String(answers[q.id] || '')}
                    onChange={(e) => handleTextAnswer(q.id, e.target.value)}
                    placeholder={
                      q.type === 'hitungan'
                        ? 'Tuliskan langkah penyelesaian dan hasil akhir Anda...'
                        : 'Tuliskan uraian jawaban lengkap Anda di sini...'
                    }
                    className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
                  />
                )}
              </div>
            );
          })}
        </div>
      </main>

      {/* Sticky Bottom Submit Bar */}
      <footer className="fixed bottom-0 inset-x-0 z-30 bg-white/95 backdrop-blur-xs border-t border-slate-200 px-4 py-3 shadow-lg">
        <div className="max-w-3xl mx-auto flex items-center justify-between gap-3">
          <div className="text-xs text-slate-600">
            Terjawab: <strong className="text-slate-900 font-mono">{answeredCount}</strong> /{' '}
            <strong className="font-mono">{safeExamQuestions.length}</strong> soal
          </div>
          <button
            type="button"
            onClick={() => {
              setSubmitError(null);
              setShowConfirmModal(true);
            }}
            className="inline-flex items-center gap-2 px-5 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs sm:text-sm font-bold rounded-xl shadow-sm transition-colors"
          >
            <Send className="w-4 h-4" />
            <span>Kirim / Kumpulkan Jawaban</span>
          </button>
        </div>
      </footer>

      {/* In-DOM Confirmation Modal (Avoids window.confirm & blur triggers) */}
      {showConfirmModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-md overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 bg-slate-50 flex items-center justify-between">
              <h2 className="text-sm font-bold text-slate-900">
                Konfirmasi Pengumpulan Jawaban
              </h2>
              <button
                type="button"
                onClick={() => !isSubmitting && setShowConfirmModal(false)}
                className="p-1 text-slate-400 hover:text-slate-700 rounded"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-3 text-xs text-slate-700">
              <p>
                Pastikan seluruh jawaban sudah diperiksa. Setelah dikirim, sesi ujian untuk{' '}
                <strong>{studentName}</strong> akan terkunci dan tidak bisa dikirim ulang.
              </p>

              <div className="p-3 bg-slate-50 rounded-xl border border-slate-200 space-y-1.5">
                <div className="flex justify-between">
                  <span className="text-slate-500">Nama / Kelas</span>
                  <span className="font-bold text-slate-900">
                    {studentName} ({studentClass} · No. {attendanceNumber})
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Soal Terjawab</span>
                  <span className="font-mono font-bold text-emerald-700">
                    {answeredCount} dari {safeExamQuestions.length} soal
                  </span>
                </div>
                {answeredCount < safeExamQuestions.length && (
                  <div className="text-[11px] text-amber-800 font-semibold pt-1">
                    Masih ada {safeExamQuestions.length - answeredCount} soal yang belum diisi.
                  </div>
                )}
              </div>

              {submitError && (
                <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-[11px] flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                  <span>{submitError}</span>
                </div>
              )}
            </div>

            <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={isSubmitting}
                onClick={() => setShowConfirmModal(false)}
                className="px-4 py-2 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-100 border border-slate-300 rounded-lg"
              >
                Periksa Kembali
              </button>
              <button
                type="button"
                disabled={isSubmitting}
                onClick={handleConfirmSubmit}
                className="px-4 py-2 text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-400 rounded-lg inline-flex items-center gap-1.5"
              >
                <Send className="w-3.5 h-3.5" />
                <span>{isSubmitting ? 'Mengirim...' : 'Ya, Kumpulkan Sekarang'}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
