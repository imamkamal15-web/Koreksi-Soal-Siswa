import React, { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { SchoolAssessmentMeta, QuestionItem } from '../types/grader';
import { Printer, X, CheckSquare, Sparkles } from 'lucide-react';

interface AnswerSheetTemplateModalProps {
  isOpen: boolean;
  onClose: () => void;
  meta: SchoolAssessmentMeta;
  questions: QuestionItem[];
}

type QuestionRun =
  | { kind: 'bubble'; items: QuestionItem[] }
  | { kind: 'bs'; items: QuestionItem[] }
  | { kind: 'written'; items: QuestionItem[] };

const FALLBACK_SAMPLE_QUESTIONS: QuestionItem[] = Array.from({ length: 25 }, (_, idx) => {
  const num = idx + 1;
  if (num <= 20) {
    return {
      id: `q_sample_${num}`,
      number: num,
      type: 'pg',
      prompt: '',
      weight: 4,
    };
  }
  if (num <= 22) {
    return {
      id: `q_sample_${num}`,
      number: num,
      type: 'pgk',
      prompt: '',
      weight: 4,
    };
  }
  if (num <= 24) {
    return {
      id: `q_sample_${num}`,
      number: num,
      type: 'bs',
      prompt: '',
      weight: 4,
      bsStatements: [
        { id: `s1_${num}`, statement: 'Pernyataan 1', correctAnswer: true },
        { id: `s2_${num}`, statement: 'Pernyataan 2', correctAnswer: false },
        { id: `s3_${num}`, statement: 'Pernyataan 3', correctAnswer: true },
      ],
    };
  }
  return {
    id: `q_sample_${num}`,
    number: num,
    type: 'isian',
    prompt: '',
    weight: 4,
  };
});

function groupQuestionsIntoRuns(items: QuestionItem[]): QuestionRun[] {
  const runs: QuestionRun[] = [];
  for (const q of items) {
    const kind: QuestionRun['kind'] =
      q.type === 'pg' || q.type === 'pgk'
        ? 'bubble'
        : q.type === 'bs'
        ? 'bs'
        : 'written';
    const last = runs[runs.length - 1];
    if (last && last.kind === kind) {
      last.items.push(q);
    } else {
      runs.push({ kind, items: [q] } as QuestionRun);
    }
  }
  return runs;
}

function chunkArray<T>(arr: T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < arr.length; i += size) {
    chunks.push(arr.slice(i, i + size));
  }
  return chunks;
}

function getBubbleOptionLetters(q: QuestionItem): string[] {
  if (q.type === 'pgk' && q.pgkOptions && q.pgkOptions.length > 0) {
    return q.pgkOptions.map((o, idx) =>
      (o.id || String.fromCharCode(65 + idx)).trim().charAt(0).toUpperCase()
    );
  }
  const count = q.options && q.options.length > 0 ? q.options.length : 4;
  return Array.from({ length: count }, (_, idx) => String.fromCharCode(65 + idx));
}

export const AnswerSheetTemplateModal: React.FC<AnswerSheetTemplateModalProps> = ({
  isOpen,
  onClose,
  meta,
  questions,
}) => {
  useEffect(() => {
    const handleAfterPrint = () => {
      document.body.classList.remove('printing-ljk');
    };
    window.addEventListener('afterprint', handleAfterPrint);
    return () => {
      window.removeEventListener('afterprint', handleAfterPrint);
      document.body.classList.remove('printing-ljk');
    };
  }, []);

  if (!isOpen || typeof document === 'undefined') return null;

  const handlePrint = () => {
    document.body.classList.add('printing-ljk');
    window.print();
    window.setTimeout(() => {
      document.body.classList.remove('printing-ljk');
    }, 1000);
  };

  const activeQuestions = (questions.length > 0 ? questions : FALLBACK_SAMPLE_QUESTIONS)
    .slice()
    .sort((a, b) => a.number - b.number);

  const runs = groupQuestionsIntoRuns(activeQuestions);
  const hasPgk = activeQuestions.some((q) => q.type === 'pgk');
  const isDenseSheet = activeQuestions.length > 35;

  const modalContent = (
    <div
      id="ljk-print-portal"
      className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4 bg-slate-900/60 backdrop-blur-xs overflow-y-auto print:static print:inset-auto print:block print:p-0 print:bg-transparent print:overflow-visible"
    >
      <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-4xl max-h-[96vh] flex flex-col overflow-hidden my-auto print:static print:w-full print:max-w-none print:max-h-none print:h-auto print:overflow-visible print:rounded-none print:shadow-none print:border-none print:block">
        {/* Top Control Bar (Hidden when printing) */}
        <div className="no-print px-4 sm:px-6 py-3.5 bg-slate-900 text-white flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="p-2 bg-blue-600/30 text-blue-400 rounded-lg shrink-0">
              <CheckSquare className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-bold text-white truncate">
                Template Lembar Jawaban Komputer (LJK Menghitamkan Pilihan)
              </h3>
              <p className="text-xs text-slate-400 truncate">
                Format standar OMR A4 pas 1 halaman dengan bulatan pilihan, NISN, dan marker sudut kamera OCR.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handlePrint}
              className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg shadow-sm transition-colors"
            >
              <Printer className="w-4 h-4" />
              <span>Cetak / Simpan PDF (A4)</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-2 text-slate-400 hover:text-white rounded-lg transition-colors"
              aria-label="Tutup preview LJK"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Tip Box for Teachers */}
        <div className="no-print bg-blue-50 border-b border-blue-100 px-4 sm:px-6 py-2.5 text-xs text-blue-900 flex items-center gap-2 shrink-0">
          <Sparkles className="w-4 h-4 text-blue-600 shrink-0" />
          <span>
            <strong>Petunjuk Cetak:</strong> Gunakan ukuran kertas <strong>A4 (Portrait)</strong> dan skala <strong>100% / Default</strong>. Minta siswa menghitamkan bulatan penuh dengan pensil 2B atau pulpen hitam agar pemindaian OCR akurat.
          </span>
        </div>

        {/* PRINTABLE A4 ANSWER SHEET CONTAINER */}
        <div className="p-3 sm:p-6 overflow-auto flex-1 bg-slate-200/80 print:p-0 print:bg-transparent print:overflow-visible">
          <div
            id="ljk-sheet-paper"
            className="bg-white text-slate-950 mx-auto w-[720px] max-w-full min-w-[660px] sm:min-w-0 print:w-full print:max-w-[196mm] p-2.5 sm:p-3.5 shadow-lg border border-slate-300 print:border-none print:shadow-none print:p-1 text-[10px] leading-tight"
          >
            {/* OUTER OMR BORDER WITH 4 FIDUCIAL CORNER MARKERS */}
            <div className="relative border-[1.5px] border-blue-950 px-3 pt-4 pb-2.5 bg-white">
              {/* 4 Corner Black Fiducial Markers (Inside outer border with clean quiet zone) */}
              <svg viewBox="0 0 16 16" className="w-3.5 h-3.5 absolute top-1.5 left-1.5" aria-hidden="true">
                <rect width="16" height="16" fill="#000000" />
              </svg>
              <svg viewBox="0 0 16 16" className="w-3.5 h-3.5 absolute top-1.5 right-1.5" aria-hidden="true">
                <rect width="16" height="16" fill="#000000" />
              </svg>
              <svg viewBox="0 0 16 16" className="w-3.5 h-3.5 absolute bottom-1.5 left-1.5" aria-hidden="true">
                <rect width="16" height="16" fill="#000000" />
              </svg>
              <svg viewBox="0 0 16 16" className="w-3.5 h-3.5 absolute bottom-1.5 right-1.5" aria-hidden="true">
                <rect width="16" height="16" fill="#000000" />
              </svg>

              {/* TOP SECTION: KOP + CONTOH CARA MENGHITAMKAN + PETUNJUK PENGISIAN */}
              <div className="grid grid-cols-12 gap-2 pt-0.5">
                {/* LEFT PANEL (7 cols): KOP + JUDUL BAR + CONTOH */}
                <div className="col-span-7 flex flex-col border border-blue-900">
                  {/* Kop Sekolah */}
                  <div className="flex items-center gap-2.5 px-2.5 py-1.5 border-b border-blue-900 bg-white">
                    {meta.schoolLogoUrl && (
                      <div className="shrink-0 w-10 h-10 flex items-center justify-center">
                        <img
                          src={meta.schoolLogoUrl}
                          alt="Logo Sekolah"
                          className="max-h-10 max-w-10 object-contain"
                        />
                      </div>
                    )}
                    <div className="flex-1 text-center">
                      <div className="text-[11px] font-black uppercase tracking-wide text-blue-950">
                        {meta.schoolName || 'SD NEGERI GENTAN'}
                      </div>
                      <div className="text-[8.5px] text-slate-700 leading-snug">
                        {meta.schoolAddress || 'Alamat Sekolah'} · NPSN: {meta.npsn || '-'}
                      </div>
                    </div>
                  </div>

                  {/* Banner Judul */}
                  <div className="bg-slate-900 text-white text-center py-1 px-2 font-black uppercase tracking-widest text-[10.5px]">
                    LEMBAR JAWABAN KOMPUTER (LJK)
                  </div>

                  {/* Contoh Cara Menghitamkan Pilihan */}
                  <div className="px-2 py-1.5 flex-1 flex flex-col justify-center bg-blue-50/20">
                    <div className="text-center font-bold text-blue-950 text-[9px] uppercase tracking-wide mb-1">
                      Contoh Cara Menghitamkan Pilihan
                    </div>
                    <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-[8.5px]">
                      {/* BENAR */}
                      <div className="flex items-center justify-center gap-1.5">
                        <div className="flex items-center gap-0.5">
                          {['A', 'B', 'C'].map((l) => (
                            <span
                              key={l}
                              className="w-3.5 h-3.5 rounded-full border border-blue-900 flex items-center justify-center text-[7px] font-bold text-blue-900"
                            >
                              {l}
                            </span>
                          ))}
                          <svg viewBox="0 0 16 16" className="w-3.5 h-3.5" aria-hidden="true">
                            <circle cx="8" cy="8" r="7" fill="#000000" stroke="#000000" strokeWidth="1" />
                          </svg>
                        </div>
                        <span className="font-black text-blue-950 w-10">BENAR</span>
                      </div>

                      {/* SALAH - Silang */}
                      <div className="flex items-center justify-center gap-1.5">
                        <div className="flex items-center gap-0.5">
                          {['A', 'B', 'C'].map((l) => (
                            <span
                              key={l}
                              className="w-3.5 h-3.5 rounded-full border border-blue-900 flex items-center justify-center text-[7px] font-bold text-blue-900"
                            >
                              {l}
                            </span>
                          ))}
                          <span className="w-3.5 h-3.5 rounded-full border border-blue-900 flex items-center justify-center text-[9px] font-black text-slate-900">
                            ✕
                          </span>
                        </div>
                        <span className="font-bold text-slate-700 w-10">SALAH</span>
                      </div>

                      {/* SALAH - Setengah / Titik */}
                      <div className="flex items-center justify-center gap-1.5">
                        <div className="flex items-center gap-0.5">
                          <span className="w-3.5 h-3.5 rounded-full border border-blue-900 flex items-center justify-center text-[7px] font-bold text-blue-900">
                            A
                          </span>
                          <svg viewBox="0 0 16 16" className="w-3.5 h-3.5" aria-hidden="true">
                            <circle cx="8" cy="8" r="7" fill="none" stroke="#1e3a8a" strokeWidth="1.2" />
                            <circle cx="8" cy="8" r="3" fill="#000000" />
                          </svg>
                          {['C', 'D'].map((l) => (
                            <span
                              key={l}
                              className="w-3.5 h-3.5 rounded-full border border-blue-900 flex items-center justify-center text-[7px] font-bold text-blue-900"
                            >
                              {l}
                            </span>
                          ))}
                        </div>
                        <span className="font-bold text-slate-700 w-10">SALAH</span>
                      </div>

                      {/* SALAH - Centang */}
                      <div className="flex items-center justify-center gap-1.5">
                        <div className="flex items-center gap-0.5">
                          <span className="w-3.5 h-3.5 rounded-full border border-blue-900 flex items-center justify-center text-[7px] font-bold text-blue-900">
                            A
                          </span>
                          <span className="w-3.5 h-3.5 rounded-full border border-blue-900 flex items-center justify-center text-[9px] font-black text-slate-900">
                            ✓
                          </span>
                          {['C', 'D'].map((l) => (
                            <span
                              key={l}
                              className="w-3.5 h-3.5 rounded-full border border-blue-900 flex items-center justify-center text-[7px] font-bold text-blue-900"
                            >
                              {l}
                            </span>
                          ))}
                        </div>
                        <span className="font-bold text-slate-700 w-10">SALAH</span>
                      </div>
                    </div>
                  </div>
                </div>

                {/* RIGHT PANEL (5 cols): PETUNJUK PENGISIAN */}
                <div className="col-span-5 border border-blue-900 p-1.5 bg-white">
                  <div className="font-black text-blue-950 text-[8.5px] uppercase border-b border-blue-900/40 pb-0.5 mb-1">
                    Petunjuk Pengisian:
                  </div>
                  <ol className="list-decimal pl-3.5 space-y-0.5 text-[7.8px] text-slate-800 leading-[1.22]">
                    <li>Isilah dengan <strong>pensil 2B</strong> atau pulpen hitam pekat.</li>
                    <li>Lembar jawaban tidak boleh kotor, basah, robek, atau terlipat.</li>
                    <li>
                      <strong>Hitamkan penuh bulatan</strong> pilihan jawaban hingga merata (tidak disilang/dicentang).
                    </li>
                    <li>
                      Tuliskan Nama Peserta &amp; NISN pada kotak, lalu hitamkan bulatan angka di bawah Nomor Peserta.
                    </li>
                    <li>
                      Untuk soal <strong>PGK</strong>, hitamkan lebih dari satu bulatan jawaban benar.
                    </li>
                    <li>Jika salah, hapus sebersih mungkin sebelum menghitamkan pilihan baru.</li>
                  </ol>
                </div>
              </div>

              {/* MIDDLE SECTION: IDENTITAS SISWA + MATRIKS NOMOR PESERTA (0-9) */}
              <div className="grid grid-cols-12 gap-2 mt-2">
                {/* LEFT (7 cols): NAMA PESERTA + INFO MAPEL + TTD & NILAI */}
                <div className="col-span-7 flex flex-col gap-1.5">
                  {/* Nama Peserta (20 Kotak Huruf Kapital - tanpa titik) */}
                  <div className="border border-blue-900">
                    <div className="bg-blue-950/5 border-b border-blue-900 px-2 py-0.5 flex items-center justify-between">
                      <span className="font-bold text-blue-950 text-[8.5px] uppercase">
                        Nama Peserta
                      </span>
                      <span className="text-[7.5px] text-slate-600">
                        (Tulis Huruf Kapital, 1 Huruf Per Kotak)
                      </span>
                    </div>
                    <div className="grid grid-cols-20">
                      {Array.from({ length: 20 }).map((_, idx) => (
                        <div
                          key={idx}
                          className={`h-6 border-blue-900/70 ${idx < 19 ? 'border-r' : ''}`}
                        >
                          &nbsp;
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Mata Pelajaran & Kelas */}
                  <div className="border border-blue-900 px-2 py-1 text-[8.5px] space-y-0.5 bg-white">
                    <div className="flex items-center justify-between gap-2">
                      <span>
                        Mata Pelajaran:{' '}
                        <strong className="text-blue-950 uppercase">{meta.subject || '-'}</strong>
                      </span>
                      <span>
                        Kelas: <strong className="text-blue-950">{meta.gradeClass || '-'}</strong>
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2 text-[8px] text-slate-700">
                      <span>
                        Semester: <strong>{meta.semester}</strong> · TA {meta.academicYear}
                      </span>
                      <span>Guru: {meta.teacherName || '-'}</span>
                    </div>
                  </div>

                  {/* Tanggal Ujian, Tanda Tangan & Kotak Nilai */}
                  <div className="grid grid-cols-12 gap-1.5 flex-1">
                    <div className="col-span-8 border border-blue-900 p-1.5 flex flex-col justify-between">
                      <div className="text-[8px] text-slate-700 flex items-center justify-between border-b border-blue-900/30 pb-0.5">
                        <span>Tanggal Ujian:</span>
                        <span className="font-mono font-semibold text-slate-900">
                          {meta.date || '.... / .... / 2026'}
                        </span>
                      </div>
                      <div className="pt-4 text-center">
                        <div className="w-36 mx-auto border-b border-dotted border-slate-700 mb-0.5" />
                        <span className="text-[7.5px] font-bold text-blue-950 uppercase">
                          Tanda Tangan Peserta
                        </span>
                      </div>
                    </div>

                    <div className="col-span-4 border border-blue-900 p-1 flex flex-col items-center justify-between bg-blue-50/20">
                      <span className="text-[8px] font-black text-blue-950 uppercase tracking-wider">
                        Nilai / Skor
                      </span>
                      <div className="flex-1 w-full flex items-center justify-center text-[11px] font-mono font-bold text-slate-300">
                        &nbsp;
                      </div>
                    </div>
                  </div>
                </div>

                {/* RIGHT (5 cols): NOMOR PESERTA / NISN DENGAN BULATAN 0-9 */}
                <div className="col-span-5 border border-blue-900 flex flex-col">
                  <div className="bg-blue-950/5 border-b border-blue-900 px-2 py-0.5 text-center">
                    <span className="font-bold text-blue-950 text-[8.5px] uppercase">
                      Nomor Peserta / NISN
                    </span>
                  </div>

                  {/* 10 Kotak Tulis Angka NISN */}
                  <div className="grid grid-cols-10 border-b border-blue-900 bg-white">
                    {Array.from({ length: 10 }).map((_, colIdx) => (
                      <div
                        key={colIdx}
                        className={`h-4.5 border-blue-900/60 ${colIdx < 9 ? 'border-r' : ''}`}
                      >
                        &nbsp;
                      </div>
                    ))}
                  </div>

                  {/* 10 Baris Bulatan Angka 0-9 */}
                  <div className="p-1 flex-1 flex flex-col justify-between gap-[1.5px]">
                    {Array.from({ length: 10 }).map((_, digit) => (
                      <div key={digit} className="grid grid-cols-10 gap-0.5 place-items-center">
                        {Array.from({ length: 10 }).map((__, colIdx) => (
                          <span
                            key={colIdx}
                            className="w-[13px] h-[13px] rounded-full border border-blue-900 flex items-center justify-center text-[6.5px] font-bold leading-none text-blue-900/75"
                          >
                            {digit}
                          </span>
                        ))}
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              {/* BOTTOM SECTION: GRID JAWABAN MENGHITAMKAN PILIHAN */}
              <div className="border border-blue-950 p-2 mt-2">
                <div className="text-center border-b border-blue-900 pb-1 mb-1.5">
                  <div className="font-black text-blue-950 text-[10.5px] tracking-widest uppercase">
                    JAWABAN
                  </div>
                  <div className="text-[7.5px] text-slate-700 italic">
                    Hitamkan penuh bulatan pada pilihan jawaban yang benar.
                    {hasPgk && ' (Soal bertanda K = PG Kompleks, boleh menghitamkan lebih dari 1 pilihan)'}
                  </div>
                </div>

                <div className="space-y-2">
                  {runs.map((run, runIdx) => {
                    if (run.kind === 'bubble') {
                      const blocksOfFive = chunkArray(run.items, 5);
                      return (
                        <div
                          key={`run_bubble_${runIdx}`}
                          className="grid grid-cols-4 gap-2 print:grid-cols-4"
                        >
                          {blocksOfFive.map((block, blockIdx) => (
                            <div
                              key={`blk_${runIdx}_${blockIdx}`}
                              className="avoid-break-inside border border-blue-900/35 rounded-xs px-1.5 py-1 bg-white space-y-0.5"
                            >
                              {block.map((q) => {
                                const optionLabels = getBubbleOptionLetters(q);
                                const isFiveOpt = optionLabels.length >= 5;
                                return (
                                  <div
                                    key={q.id}
                                    className={`flex items-center justify-between ${
                                      isDenseSheet ? 'py-[0.5px]' : 'py-[1px]'
                                    }`}
                                  >
                                    <div className="flex items-center gap-0.5 w-7 shrink-0">
                                      <span className="font-mono font-bold text-[8.5px] text-blue-950 w-4 text-right">
                                        {q.number}
                                      </span>
                                      {q.type === 'pgk' && (
                                        <span
                                          className="text-[6.5px] font-black px-0.5 rounded-2xs bg-amber-100 text-amber-900 border border-amber-400 leading-tight"
                                          title="PG Kompleks (>1 pilihan)"
                                        >
                                          K
                                        </span>
                                      )}
                                    </div>

                                    <div
                                      className={`flex items-center ${
                                        isFiveOpt ? 'gap-[2px]' : 'gap-1'
                                      }`}
                                    >
                                      {optionLabels.map((opt) => (
                                        <span
                                          key={opt}
                                          className={`${
                                            isFiveOpt
                                              ? 'w-[13px] h-[13px] text-[6.5px]'
                                              : 'w-[15px] h-[15px] text-[7.5px]'
                                          } rounded-full border border-blue-900 flex items-center justify-center font-bold leading-none text-blue-900/80`}
                                        >
                                          {opt}
                                        </span>
                                      ))}
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          ))}
                        </div>
                      );
                    }

                    if (run.kind === 'bs') {
                      const useThreeCols = run.items.every(
                        (q) => (q.bsStatements?.length || 2) <= 2
                      );
                      return (
                        <div
                          key={`run_bs_${runIdx}`}
                          className={`grid gap-1.5 ${
                            useThreeCols
                              ? 'grid-cols-3 print:grid-cols-3'
                              : 'grid-cols-2 print:grid-cols-2'
                          }`}
                        >
                          {run.items.map((q) => {
                            const stmtCount = q.bsStatements?.length || 2;
                            return (
                              <div
                                key={q.id}
                                className="avoid-break-inside border border-blue-900/50 rounded-xs px-2 py-1 bg-white"
                              >
                                <div className="flex items-center justify-between border-b border-blue-900/20 pb-0.5 mb-1">
                                  <span className="font-mono font-black text-[8.5px] text-blue-950">
                                    No. {q.number} · B/S
                                  </span>
                                  <span className="text-[7px] text-slate-500">
                                    {stmtCount} Pernyataan
                                  </span>
                                </div>
                                <div className="grid grid-cols-2 gap-x-2 gap-y-0.5">
                                  {Array.from({ length: stmtCount }).map((_, sIdx) => (
                                    <div
                                      key={sIdx}
                                      className="flex items-center justify-between text-[7.5px]"
                                    >
                                      <span className="font-mono font-semibold text-slate-700">
                                        P{sIdx + 1}:
                                      </span>
                                      <div className="flex items-center gap-1">
                                        <span className="w-[14px] h-[14px] rounded-full border border-blue-900 flex items-center justify-center text-[7px] font-bold leading-none text-blue-900/80">
                                          B
                                        </span>
                                        <span className="w-[14px] h-[14px] rounded-full border border-blue-900 flex items-center justify-center text-[7px] font-bold leading-none text-blue-900/80">
                                          S
                                        </span>
                                      </div>
                                    </div>
                                  ))}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      );
                    }

                    // Written types: isian, hitungan, esai
                    return (
                      <div
                        key={`run_written_${runIdx}`}
                        className="grid grid-cols-2 gap-1.5 print:grid-cols-2"
                      >
                        {run.items.map((q) => (
                          <div
                            key={q.id}
                            className="avoid-break-inside border border-blue-900/50 rounded-xs px-2 py-1 bg-white flex items-center gap-2"
                          >
                            <div className="shrink-0 flex items-center gap-1">
                              <span className="font-mono font-black text-[8.5px] text-blue-950">
                                {q.number}.
                              </span>
                              <span className="text-[7px] uppercase font-mono px-1 py-[1px] bg-blue-50 border border-blue-200 rounded-2xs text-blue-900">
                                {q.type === 'hitungan'
                                  ? 'Hitungan'
                                  : q.type === 'esai'
                                  ? 'Esai'
                                  : 'Isian'}
                              </span>
                            </div>

                            {q.type === 'esai' ? (
                              <div className="flex-1 h-5.5 border border-dashed border-blue-900/60 flex items-center justify-center text-[7.5px] text-slate-500">
                                (Dikerjakan di Lembar Uraian)
                              </div>
                            ) : (
                              <div className="flex-1 h-5.5 border border-blue-900 bg-white">
                                &nbsp;
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* BOTTOM FOOTER STRIP INSIDE FRAME */}
              <div className="mt-1.5 px-4 flex items-center justify-between text-[7px] text-slate-500 font-mono">
                <span>LJK Standar OMR · {meta.schoolName || 'SmartGrader'}</span>
                <span>Total {activeQuestions.length} Soal · {meta.subject}</span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );

  return createPortal(modalContent, document.body);
};
