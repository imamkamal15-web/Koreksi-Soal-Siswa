import React, { useState, useMemo } from 'react';
import { QuestionItem, QuestionType, StatementItem } from '../types/grader';
import {
  Plus,
  Minus,
  Trash2,
  Edit3,
  Sparkles,
  RefreshCw,
  Zap,
  KeyRound,
  Scale,
  ArrowUp,
  ArrowDown,
  ListOrdered,
  LayoutGrid,
} from 'lucide-react';
import { SAMPLE_QUESTIONS } from '../data/sampleAssessment';

interface QuestionEditorProps {
  questions: QuestionItem[];
  onChange: (updated: QuestionItem[]) => void;
}

const TYPE_META: Record<QuestionType, { label: string; short: string; badgeClass: string }> = {
  pg: { label: '1. Pilihan Ganda (PG)', short: 'PG', badgeClass: 'bg-blue-50 text-blue-800 border-blue-200' },
  pgk: { label: '2. PG Kompleks (PCM)', short: 'PGK', badgeClass: 'bg-emerald-50 text-emerald-800 border-emerald-200' },
  bs: { label: '3. Benar / Salah (BS)', short: 'BS', badgeClass: 'bg-amber-50 text-amber-800 border-amber-200' },
  isian: { label: '4. Isian Singkat', short: 'Isian', badgeClass: 'bg-purple-50 text-purple-800 border-purple-200' },
  hitungan: { label: '5. Hitungan Proses', short: 'Hitungan', badgeClass: 'bg-cyan-50 text-cyan-800 border-cyan-200' },
  esai: { label: '6. Esai / Uraian', short: 'Esai', badgeClass: 'bg-rose-50 text-rose-800 border-rose-200' },
};

const ALL_TYPES: QuestionType[] = ['pg', 'pgk', 'bs', 'isian', 'hitungan', 'esai'];

function buildBsStatements(count: number, questionNumber: number, existing: StatementItem[] = []): StatementItem[] {
  const safeCount = Math.max(1, Math.min(10, count));
  const result: StatementItem[] = [];
  for (let i = 0; i < safeCount; i++) {
    if (existing[i]) {
      result.push(existing[i]);
    } else {
      result.push({
        id: `s${i + 1}`,
        statement: `Pernyataan ${i + 1} untuk soal #${questionNumber}`,
        correctAnswer: i % 2 === 0,
      });
    }
  }
  return result;
}

function createDefaultQuestion(
  type: QuestionType,
  number: number,
  weight: number,
  bsStatementCount: number = 3,
  idPrefix: string = 'q_batch'
): QuestionItem {
  const safeWeight = Math.max(0.5, Number(weight) || 1);
  const id = `${idPrefix}_${type}_${number}_${Math.random().toString(36).slice(2, 6)}`;

  switch (type) {
    case 'pg':
      return {
        id,
        number,
        type: 'pg',
        prompt: `Soal Pilihan Ganda No. ${number}`,
        weight: safeWeight,
        options: ['A. Pilihan A', 'B. Pilihan B', 'C. Pilihan C', 'D. Pilihan D'],
        correctOption: 'A',
      };
    case 'pgk':
      return {
        id,
        number,
        type: 'pgk',
        prompt: `Soal Pilihan Ganda Kompleks No. ${number} (Pilih semua yang benar)`,
        weight: safeWeight,
        pgkOptions: [
          { id: 'A', label: 'Pilihan A', isCorrect: true },
          { id: 'B', label: 'Pilihan B', isCorrect: false },
          { id: 'C', label: 'Pilihan C', isCorrect: true },
          { id: 'D', label: 'Pilihan D', isCorrect: false },
        ],
      };
    case 'bs':
      return {
        id,
        number,
        type: 'bs',
        prompt: `Pernyataan Benar / Salah No. ${number}`,
        weight: safeWeight,
        bsStatements: buildBsStatements(bsStatementCount, number),
      };
    case 'isian':
      return {
        id,
        number,
        type: 'isian',
        prompt: `Pertanyaan Isian Singkat No. ${number}`,
        weight: safeWeight,
        acceptableAnswers: ['kunci jawaban', 'alternatif'],
        isMathEquivalent: false,
        fuzzyTolerance: 2,
      };
    case 'hitungan':
      return {
        id,
        number,
        type: 'hitungan',
        prompt: `Soal Hitungan / Prosedural No. ${number}`,
        weight: safeWeight,
        mathFormula: 'v = s / t',
        mathFinalAnswer: '5 m/s',
      };
    case 'esai':
      return {
        id,
        number,
        type: 'esai',
        prompt: `Soal Uraian / Esai No. ${number}`,
        weight: safeWeight,
        modelAnswer: `Kunci konsep esensial yang diharapkan pada soal uraian nomor ${number}.`,
        rubricCriteria: [
          { id: 'c1', name: 'Kesesuaian Konsep', maxScore: Math.round(safeWeight * 0.5) },
          { id: 'c2', name: 'Penalaran & Logika', maxScore: Math.round(safeWeight * 0.5) },
        ],
      };
  }
}

export const QuestionEditor: React.FC<QuestionEditorProps> = ({ questions, onChange }) => {
  // Generator Mode: 'order' (per jenis soal dengan urutan bebas) | 'map' (peta nomor soal bebas/campur)
  const [generatorMode, setGeneratorMode] = useState<'order' | 'map'>('order');

  // Configurable Order of Question Types in Generator
  const [typeOrder, setTypeOrder] = useState<QuestionType[]>(['pg', 'pgk', 'bs', 'isian', 'hitungan', 'esai']);

  // Batch Generator State with INDEPENDENT WEIGHT PER QUESTION TYPE
  const [pgCount, setPgCount] = useState<number>(10);
  const [pgWeightDefault, setPgWeightDefault] = useState<number>(4);

  const [pgkCount, setPgkCount] = useState<number>(3);
  const [pgkWeightDefault, setPgkWeightDefault] = useState<number>(6);

  const [bsCount, setBsCount] = useState<number>(2);
  const [bsWeightDefault, setBsWeightDefault] = useState<number>(5);
  const [bsStatementDefaultCount, setBsStatementDefaultCount] = useState<number>(3);

  const [isianCount, setIsianCount] = useState<number>(3);
  const [isianWeightDefault, setIsianWeightDefault] = useState<number>(5);

  const [hitunganCount, setHitunganCount] = useState<number>(0);
  const [hitunganWeightDefault, setHitunganWeightDefault] = useState<number>(10);

  const [esaiCount, setEsaiCount] = useState<number>(2);
  const [esaiWeightDefault, setEsaiWeightDefault] = useState<number>(10);

  // Custom Per-Number Map Mode State
  const [customTotalCount, setCustomTotalCount] = useState<number>(20);
  const [customPatternInput, setCustomPatternInput] = useState<string>('1-10 PG, 11-12 BS, 13-15 PGK, 16-18 Isian, 19-20 Esai');
  const [customTypeMap, setCustomTypeMap] = useState<QuestionType[]>(() =>
    Array.from({ length: 20 }, (_, i) => {
      if (i < 10) return 'pg';
      if (i < 12) return 'bs';
      if (i < 15) return 'pgk';
      if (i < 18) return 'isian';
      return 'esai';
    })
  );

  // Quick Key Paste Bar State
  const [quickPasteKeys, setQuickPasteKeys] = useState<string>('');
  const [showQuickKeyBar, setShowQuickKeyBar] = useState<boolean>(false);

  // Manual Question Edit State
  const [editingId, setEditingId] = useState<string | null>(null);
  const [activeType, setActiveType] = useState<QuestionType>('pg');
  const [promptText, setPromptText] = useState('');
  const [weight, setWeight] = useState(10);
  const [pgCorrect, setPgCorrect] = useState('A');
  const [pgOptions, setPgOptions] = useState<string[]>([
    'A. Opsi A',
    'B. Opsi B',
    'C. Opsi C',
    'D. Opsi D',
  ]);
  const [pgkOptions, setPgkOptions] = useState<{ id: string; label: string; isCorrect: boolean }[]>([
    { id: 'A', label: 'Pilihan Pertama', isCorrect: true },
    { id: 'B', label: 'Pilihan Kedua', isCorrect: false },
    { id: 'C', label: 'Pilihan Ketiga', isCorrect: true },
    { id: 'D', label: 'Pilihan Keempat', isCorrect: false },
  ]);
  const [bsStatements, setBsStatements] = useState<StatementItem[]>([
    { id: 's1', statement: 'Pernyataan 1', correctAnswer: true },
    { id: 's2', statement: 'Pernyataan 2', correctAnswer: false },
    { id: 's3', statement: 'Pernyataan 3', correctAnswer: true },
  ]);
  const [isianAnswers, setIsianAnswers] = useState('fotosintesis, fotosintesa');
  const [isianMathEq, setIsianMathEq] = useState(false);
  const [essayAnswer, setEssayAnswer] = useState('');
  const [mathFormula, setMathFormula] = useState('v = s / t');
  const [mathFinal, setMathFinal] = useState('5 m/s');

  const getCountForType = (t: QuestionType): number => {
    switch (t) {
      case 'pg': return pgCount;
      case 'pgk': return pgkCount;
      case 'bs': return bsCount;
      case 'isian': return isianCount;
      case 'hitungan': return hitunganCount;
      case 'esai': return esaiCount;
    }
  };

  const getWeightForType = (t: QuestionType): number => {
    switch (t) {
      case 'pg': return pgWeightDefault;
      case 'pgk': return pgkWeightDefault;
      case 'bs': return bsWeightDefault;
      case 'isian': return isianWeightDefault;
      case 'hitungan': return hitunganWeightDefault;
      case 'esai': return esaiWeightDefault;
    }
  };

  const setCountForType = (t: QuestionType, val: number) => {
    const safe = Math.max(0, Math.min(100, val || 0));
    switch (t) {
      case 'pg': setPgCount(safe); break;
      case 'pgk': setPgkCount(safe); break;
      case 'bs': setBsCount(safe); break;
      case 'isian': setIsianCount(safe); break;
      case 'hitungan': setHitunganCount(safe); break;
      case 'esai': setEsaiCount(safe); break;
    }
  };

  const setWeightForType = (t: QuestionType, val: number) => {
    const safe = Math.max(0.5, val || 1);
    switch (t) {
      case 'pg': setPgWeightDefault(safe); break;
      case 'pgk': setPgkWeightDefault(safe); break;
      case 'bs': setBsWeightDefault(safe); break;
      case 'isian': setIsianWeightDefault(safe); break;
      case 'hitungan': setHitunganWeightDefault(safe); break;
      case 'esai': setEsaiWeightDefault(safe); break;
    }
  };

  // Compute live number ranges for ordered type blocks
  const typeRangePreview = useMemo(() => {
    const map: Record<QuestionType, string> = {
      pg: '-',
      pgk: '-',
      bs: '-',
      isian: '-',
      hitungan: '-',
      esai: '-',
    };
    let cursor = 1;
    typeOrder.forEach((t) => {
      const cnt = getCountForType(t);
      if (cnt > 0) {
        const start = cursor;
        const end = cursor + cnt - 1;
        map[t] = start === end ? `No. ${start}` : `No. ${start}–${end}`;
        cursor += cnt;
      } else {
        map[t] = 'Tidak dipakai';
      }
    });
    return map;
  }, [typeOrder, pgCount, pgkCount, bsCount, isianCount, hitunganCount, esaiCount]);

  const totalOrderPlanCount =
    pgCount + pgkCount + bsCount + isianCount + hitunganCount + esaiCount;

  const totalOrderPlanWeight =
    pgCount * pgWeightDefault +
    pgkCount * pgkWeightDefault +
    bsCount * bsWeightDefault +
    isianCount * isianWeightDefault +
    hitunganCount * hitunganWeightDefault +
    esaiCount * esaiWeightDefault;

  const totalMapPlanWeight = customTypeMap
    .slice(0, customTotalCount)
    .reduce((acc, t) => acc + getWeightForType(t), 0);

  const totalCurrentQuestionsWeight = questions.reduce((acc, q) => acc + q.weight, 0);

  // Move question type block up/down in generator order
  const handleMoveTypeOrder = (index: number, direction: -1 | 1) => {
    const targetIdx = index + direction;
    if (targetIdx < 0 || targetIdx >= typeOrder.length) return;
    const next = [...typeOrder];
    const [moved] = next.splice(index, 1);
    next.splice(targetIdx, 0, moved);
    setTypeOrder(next);
  };

  // Sync custom total count & resize map safely
  const handleCustomTotalChange = (nextTotal: number) => {
    const safeTotal = Math.max(1, Math.min(100, nextTotal || 1));
    setCustomTotalCount(safeTotal);
    setCustomTypeMap((prev) => {
      const next = [...prev];
      while (next.length < safeTotal) next.push('pg');
      return next.slice(0, safeTotal);
    });
  };

  // Apply range pattern string e.g. "1-5 PG, 6-7 PGK, 8-10 PG, 11-12 BS, 13-15 Isian, 16-20 Esai"
  const handleApplyPatternText = () => {
    if (!customPatternInput.trim()) return;
    const segments = customPatternInput.split(/[,;\n]+/).map(s => s.trim()).filter(Boolean);
    let maxNum = customTotalCount;
    const updates: { start: number; end: number; type: QuestionType }[] = [];

    const resolveTypeToken = (rawType: string): QuestionType | null => {
      const t = rawType.toLowerCase();
      if (t === 'pgk' || t.includes('kompleks')) return 'pgk';
      if (t === 'pg' || t.includes('ganda')) return 'pg';
      if (t === 'bs' || t.includes('benar') || t.includes('salah')) return 'bs';
      if (t.includes('isian') || t.includes('singkat')) return 'isian';
      if (t.includes('hitung') || t.includes('mat')) return 'hitungan';
      if (t.includes('esai') || t.includes('uraian') || t.includes('essay')) return 'esai';
      return null;
    };

    segments.forEach(seg => {
      const match = seg.match(/^(\d+)\s*(?:[-–]\s*(\d+))?\s*[:=]?\s*([a-zA-Z\s/]+)$/);
      if (!match) return;
      const start = Math.max(1, parseInt(match[1], 10));
      const end = match[2] ? Math.max(start, parseInt(match[2], 10)) : start;
      const parsedType = resolveTypeToken(match[3].trim());
      if (parsedType && start <= 100) {
        const clampedEnd = Math.min(100, end);
        updates.push({ start, end: clampedEnd, type: parsedType });
        if (clampedEnd > maxNum) maxNum = clampedEnd;
      }
    });

    if (updates.length === 0) return;

    const finalTotal = Math.max(1, Math.min(100, Math.max(...updates.map(u => u.end))));
    const nextMap: QuestionType[] = Array.from({ length: finalTotal }, (_, idx) => customTypeMap[idx] || 'pg');
    updates.forEach(({ start, end, type }) => {
      for (let n = start; n <= end; n++) {
        nextMap[n - 1] = type;
      }
    });

    setCustomTotalCount(finalTotal);
    setCustomTypeMap(nextMap);
  };

  // 1A. GENERATE BATCH QUESTIONS ACCORDING TO TYPE ORDER
  const handleGenerateOrderedBatch = () => {
    if (totalOrderPlanCount === 0) return;

    const newQuestions: QuestionItem[] = [];
    let currentNumber = 1;

    typeOrder.forEach((t) => {
      const cnt = getCountForType(t);
      const w = getWeightForType(t);
      for (let i = 0; i < cnt; i++) {
        newQuestions.push(
          createDefaultQuestion(t, currentNumber, w, bsStatementDefaultCount, 'q_batch')
        );
        currentNumber++;
      }
    });

    onChange(newQuestions);
  };

  // 1B. GENERATE QUESTIONS ACCORDING TO CUSTOM PER-NUMBER MAP
  const handleGenerateCustomMapBatch = () => {
    const activeTypes = customTypeMap.slice(0, customTotalCount);
    if (activeTypes.length === 0) return;

    const newQuestions = activeTypes.map((t, idx) =>
      createDefaultQuestion(t, idx + 1, getWeightForType(t), bsStatementDefaultCount, 'q_map')
    );
    onChange(newQuestions);
  };

  // Load existing questions into Custom Map editor so teacher can inspect/tweak easily
  const handleSyncFromExistingToMap = () => {
    if (questions.length === 0) return;
    setCustomTotalCount(questions.length);
    setCustomTypeMap(questions.map(q => q.type));
    setGeneratorMode('map');
  };

  // 2. REORDER EXISTING QUESTIONS (Move up/down or move directly to target number)
  const handleMoveQuestionByStep = (idx: number, direction: -1 | 1) => {
    const targetIdx = idx + direction;
    if (targetIdx < 0 || targetIdx >= questions.length) return;
    const reordered = [...questions];
    const [item] = reordered.splice(idx, 1);
    reordered.splice(targetIdx, 0, item);
    onChange(reordered.map((q, i) => ({ ...q, number: i + 1 })));
  };

  const handleMoveQuestionToNumber = (currentIdx: number, targetNumber: number) => {
    const targetIdx = Math.max(0, Math.min(questions.length - 1, targetNumber - 1));
    if (targetIdx === currentIdx) return;
    const reordered = [...questions];
    const [item] = reordered.splice(currentIdx, 1);
    reordered.splice(targetIdx, 0, item);
    onChange(reordered.map((q, i) => ({ ...q, number: i + 1 })));
  };

  // Change an existing question's type directly on the card
  const handleChangeQuestionType = (qId: string, newType: QuestionType) => {
    const updated = questions.map((q) => {
      if (q.id !== qId || q.type === newType) return q;
      const template = createDefaultQuestion(newType, q.number, q.weight, bsStatementDefaultCount, 'q_conv');
      const isGenericPrompt =
        !q.prompt.trim() ||
        q.prompt.startsWith('Soal Pilihan Ganda') ||
        q.prompt.startsWith('Soal PGK') ||
        q.prompt.startsWith('Pernyataan Benar / Salah') ||
        q.prompt.startsWith('Pertanyaan Isian') ||
        q.prompt.startsWith('Soal Hitungan') ||
        q.prompt.startsWith('Soal Uraian');

      return {
        ...template,
        id: q.id,
        number: q.number,
        weight: q.weight,
        prompt: isGenericPrompt ? template.prompt : q.prompt,
      };
    });
    onChange(updated);
  };

  // Add one quick question to the end
  const handleAppendQuickQuestion = (type: QuestionType = 'pg') => {
    const nextNum = questions.length + 1;
    const newQ = createDefaultQuestion(type, nextNum, getWeightForType(type), bsStatementDefaultCount, 'q_add');
    onChange([...questions, newQ]);
  };

  // Adjust BS statement count directly for an existing question (2..10)
  const handleSetBsStatementCount = (qId: string, targetCount: number) => {
    const safeCount = Math.max(1, Math.min(10, targetCount));
    const updated = questions.map((q) => {
      if (q.id !== qId || q.type !== 'bs') return q;
      const nextStatements = buildBsStatements(safeCount, q.number, q.bsStatements || []);
      return {
        ...q,
        bsStatements: nextStatements,
      };
    });
    onChange(updated);
  };

  // 2B. SKALAKAN BOBOT KE 100 POIN SECARA PROPORSIONAL
  const handleScaleWeightsTo100 = () => {
    if (questions.length === 0) return;
    const currentSum = questions.reduce((acc, q) => acc + q.weight, 0);
    if (currentSum === 0) return;

    let runningSum = 0;
    const scaled = questions.map((q, idx) => {
      if (idx === questions.length - 1) {
        const remainder = Math.max(1, 100 - runningSum);
        return { ...q, weight: remainder };
      }
      const raw = Math.round((q.weight / currentSum) * 100);
      const w = Math.max(1, raw);
      runningSum += w;
      return { ...q, weight: w };
    });

    onChange(scaled);
  };

  // 3. EDIT BOBOT SOAL SECARA LANGSUNG PER BUTIR
  const handleUpdateSingleWeight = (qId: string, newWeight: number) => {
    const validWeight = Math.max(0.5, Math.round((Number(newWeight) || 1) * 10) / 10);
    const updated = questions.map(q => (q.id === qId ? { ...q, weight: validWeight } : q));
    onChange(updated);
  };

  // 4. QUICK PASTE KUNCI JAWABAN MASSAL
  const handleApplyQuickKeys = () => {
    if (!quickPasteKeys.trim()) return;

    const tokens = quickPasteKeys
      .replace(/[;,\t\n]/g, ' ')
      .split(/\s+/)
      .map(t => t.trim().toUpperCase())
      .filter(Boolean);

    const updated = questions.map((q, idx) => {
      const keyVal = tokens[idx];
      if (!keyVal) return q;

      if (q.type === 'pg') {
        const optionMatch = keyVal.match(/^[A-E]$/);
        return {
          ...q,
          correctOption: optionMatch ? optionMatch[0] : q.correctOption,
        };
      } else if (q.type === 'pgk') {
        const letters = Array.from(
          new Set(
            keyVal
              .replace(/[^A-E]/g, '')
              .split('')
              .filter(Boolean)
          )
        );
        const defaultOpts = [
          { id: 'A', label: 'Pilihan A', isCorrect: false },
          { id: 'B', label: 'Pilihan B', isCorrect: false },
          { id: 'C', label: 'Pilihan C', isCorrect: false },
          { id: 'D', label: 'Pilihan D', isCorrect: false },
        ];
        const existing = q.pgkOptions && q.pgkOptions.length > 0 ? [...q.pgkOptions] : defaultOpts;

        letters.forEach(letter => {
          if (!existing.some(o => o.id === letter)) {
            existing.push({ id: letter, label: `Pilihan ${letter}`, isCorrect: true });
          }
        });

        return {
          ...q,
          pgkOptions: existing.map(o => ({
            ...o,
            isCorrect: letters.includes(o.id),
          })),
        };
      } else if (q.type === 'bs') {
        const letters = keyVal.replace(/[^BS]/g, '').split('');
        if (letters.length === 0) return q;
        const targetCount = Math.max(letters.length, q.bsStatements?.length || bsStatementDefaultCount);
        const baseStmts = buildBsStatements(targetCount, q.number, q.bsStatements || []);
        const stmts = baseStmts.map((s, sIdx) =>
          letters[sIdx] ? { ...s, correctAnswer: letters[sIdx] === 'B' } : s
        );
        return { ...q, bsStatements: stmts };
      } else if (q.type === 'isian') {
        return {
          ...q,
          acceptableAnswers: [keyVal.toLowerCase()],
        };
      } else if (q.type === 'hitungan') {
        return {
          ...q,
          mathFinalAnswer: keyVal,
        };
      }
      return q;
    });

    onChange(updated);
    setQuickPasteKeys('');
    setShowQuickKeyBar(false);
  };

  // Direct toggle for PGK options
  const handleTogglePgkOption = (qId: string, optId: string) => {
    const updated = questions.map(q => {
      if (q.id !== qId || q.type !== 'pgk') return q;
      const defaultOpts = [
        { id: 'A', label: 'Pilihan A', isCorrect: false },
        { id: 'B', label: 'Pilihan B', isCorrect: false },
        { id: 'C', label: 'Pilihan C', isCorrect: false },
        { id: 'D', label: 'Pilihan D', isCorrect: false },
      ];
      const opts = q.pgkOptions && q.pgkOptions.length > 0 ? [...q.pgkOptions] : defaultOpts;
      const exists = opts.some(o => o.id === optId);
      const updatedOpts = exists
        ? opts.map(o => (o.id === optId ? { ...o, isCorrect: !o.isCorrect } : o))
        : [...opts, { id: optId, label: `Pilihan ${optId}`, isCorrect: true }];

      return {
        ...q,
        pgkOptions: updatedOpts,
      };
    });
    onChange(updated);
  };

  // Direct toggle for Benar/Salah statement
  const handleToggleBsStatement = (qId: string, statementId: string) => {
    const updated = questions.map(q => {
      if (q.id !== qId || q.type !== 'bs') return q;
      const stmts = (q.bsStatements || []).map(s =>
        s.id === statementId ? { ...s, correctAnswer: !s.correctAnswer } : s
      );
      return { ...q, bsStatements: stmts };
    });
    onChange(updated);
  };

  // Quick Inline Key update
  const handleUpdateQuickKeyInline = (qId: string, newKey: string) => {
    const updated = questions.map(q => {
      if (q.id !== qId) return q;
      if (q.type === 'pg') {
        return { ...q, correctOption: newKey.toUpperCase().trim() };
      } else if (q.type === 'pgk') {
        const letters = Array.from(
          new Set(
            newKey
              .toUpperCase()
              .replace(/[^A-Z]/g, '')
              .split('')
              .filter(Boolean)
          )
        );
        const defaultOpts = [
          { id: 'A', label: 'Pilihan A', isCorrect: false },
          { id: 'B', label: 'Pilihan B', isCorrect: false },
          { id: 'C', label: 'Pilihan C', isCorrect: false },
          { id: 'D', label: 'Pilihan D', isCorrect: false },
        ];
        const existing = q.pgkOptions && q.pgkOptions.length > 0 ? [...q.pgkOptions] : defaultOpts;

        letters.forEach(letter => {
          if (!existing.some(o => o.id === letter)) {
            existing.push({
              id: letter,
              label: `Pilihan ${letter}`,
              isCorrect: true,
            });
          }
        });

        return {
          ...q,
          pgkOptions: existing.map(o => ({
            ...o,
            isCorrect: letters.includes(o.id),
          })),
        };
      } else if (q.type === 'bs') {
        const letters = newKey.toUpperCase().replace(/[^BS]/g, '').split('');
        if (letters.length === 0) return q;
        const targetLen = Math.min(10, Math.max(letters.length, q.bsStatements?.length || bsStatementDefaultCount));
        const baseStmts = buildBsStatements(targetLen, q.number, q.bsStatements || []);
        const stmts = baseStmts.map((s, idx) =>
          letters[idx] ? { ...s, correctAnswer: letters[idx] === 'B' } : s
        );
        return { ...q, bsStatements: stmts };
      } else if (q.type === 'isian') {
        return { ...q, acceptableAnswers: [newKey.trim()] };
      } else if (q.type === 'hitungan') {
        return { ...q, mathFinalAnswer: newKey.trim() };
      }
      return q;
    });
    onChange(updated);
  };

  const handleStartEdit = (q: QuestionItem) => {
    setEditingId(q.id);
    setActiveType(q.type);
    setPromptText(q.prompt);
    setWeight(q.weight);

    if (q.type === 'pg') {
      setPgCorrect(q.correctOption || 'A');
      setPgOptions(q.options || ['A. Pilihan A', 'B. Pilihan B', 'C. Pilihan C', 'D. Pilihan D']);
    } else if (q.type === 'pgk') {
      const defaultPgk = [
        { id: 'A', label: 'Pilihan A', isCorrect: true },
        { id: 'B', label: 'Pilihan B', isCorrect: false },
        { id: 'C', label: 'Pilihan C', isCorrect: true },
        { id: 'D', label: 'Pilihan D', isCorrect: false },
      ];
      setPgkOptions(q.pgkOptions && q.pgkOptions.length > 0 ? q.pgkOptions : defaultPgk);
    } else if (q.type === 'bs') {
      const defaultBs = buildBsStatements(bsStatementDefaultCount, q.number);
      setBsStatements(q.bsStatements && q.bsStatements.length > 0 ? q.bsStatements : defaultBs);
    } else if (q.type === 'isian') {
      setIsianAnswers((q.acceptableAnswers || []).join(', '));
      setIsianMathEq(Boolean(q.isMathEquivalent));
    } else if (q.type === 'esai') {
      setEssayAnswer(q.modelAnswer || '');
    } else if (q.type === 'hitungan') {
      setMathFormula(q.mathFormula || '');
      setMathFinal(q.mathFinalAnswer || '');
    }
  };

  const handleCancelEdit = () => {
    setEditingId(null);
    setPromptText('');
  };

  const handleSaveQuestion = () => {
    if (!promptText.trim()) return;

    const baseQuestion: Partial<QuestionItem> = {
      type: activeType,
      prompt: promptText.trim(),
      weight: Number(weight) || 10,
    };

    if (activeType === 'pg') {
      baseQuestion.options = pgOptions;
      baseQuestion.correctOption = pgCorrect.toUpperCase().trim();
    } else if (activeType === 'pgk') {
      baseQuestion.pgkOptions = pgkOptions;
    } else if (activeType === 'bs') {
      baseQuestion.bsStatements = bsStatements;
    } else if (activeType === 'isian') {
      baseQuestion.acceptableAnswers = isianAnswers
        .split(',')
        .map(s => s.trim())
        .filter(Boolean);
      baseQuestion.isMathEquivalent = isianMathEq;
      baseQuestion.fuzzyTolerance = 2;
    } else if (activeType === 'esai') {
      baseQuestion.modelAnswer = essayAnswer.trim();
      baseQuestion.rubricCriteria = [
        { id: 'c1', name: 'Substansi & Kunci Konsep', maxScore: Math.round(weight * 0.5) },
        { id: 'c2', name: 'Alur Logika & Analitis', maxScore: Math.round(weight * 0.5) },
      ];
    } else if (activeType === 'hitungan') {
      baseQuestion.mathFormula = mathFormula.trim();
      baseQuestion.mathFinalAnswer = mathFinal.trim();
    }

    if (editingId) {
      onChange(questions.map(q => (q.id === editingId ? ({ ...q, ...baseQuestion } as QuestionItem) : q)));
      setEditingId(null);
    } else {
      const newQ: QuestionItem = {
        id: `q_${Date.now()}`,
        number: questions.length + 1,
        ...baseQuestion,
      } as QuestionItem;
      onChange([...questions, newQ]);
    }
    setPromptText('');
  };

  const handleDelete = (id: string) => {
    const filtered = questions.filter(q => q.id !== id);
    const renumbered = filtered.map((q, idx) => ({ ...q, number: idx + 1 }));
    onChange(renumbered);
  };

  return (
    <div className="space-y-4 sm:space-y-6">
      {/* 1. KOTAK GENERATOR SOAL DENGAN PENGATURAN URUTAN & PILIHAN B/S FLEKSIBEL */}
      <div className="bg-gradient-to-r from-blue-50/80 via-indigo-50/50 to-slate-50 border-2 border-blue-200 rounded-2xl p-3 sm:p-5 shadow-xs space-y-4">
        <div className="flex flex-col md:flex-row items-start md:items-center justify-between gap-2.5 pb-3 border-b border-blue-200/60">
          <div>
            <div className="flex items-center gap-1.5">
              <Zap className="w-4 h-4 text-blue-700" />
              <h2 className="text-xs sm:text-base font-bold text-slate-900">
                Atur Urutan Nomor, Bentuk &amp; Bobot Soal
              </h2>
            </div>
            <p className="text-[10px] sm:text-xs text-slate-600 mt-0.5">
              Geser urutan bentuk soal atau petakan nomor 1–N secara bebas agar persis dengan naskah soal Anda.
            </p>
          </div>

          <div className="flex items-center gap-1.5 shrink-0 flex-wrap">
            {/* Switch Generator Mode */}
            <div className="flex items-center gap-0.5 p-0.5 bg-white border border-blue-200 rounded-xl shadow-2xs">
              <button
                type="button"
                onClick={() => setGeneratorMode('order')}
                className={`inline-flex items-center gap-1 px-2.5 py-1 text-[10px] sm:text-xs font-bold rounded-lg transition-colors ${
                  generatorMode === 'order'
                    ? 'bg-blue-700 text-white'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <ListOrdered className="w-3.5 h-3.5" />
                <span>Urutan Jenis</span>
              </button>
              <button
                type="button"
                onClick={() => setGeneratorMode('map')}
                className={`inline-flex items-center gap-1 px-2.5 py-1 text-[10px] sm:text-xs font-bold rounded-lg transition-colors ${
                  generatorMode === 'map'
                    ? 'bg-indigo-700 text-white'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <LayoutGrid className="w-3.5 h-3.5" />
                <span>Peta Per Nomor</span>
              </button>
            </div>

            {questions.length === 0 ? (
              <button
                type="button"
                onClick={() => onChange(SAMPLE_QUESTIONS)}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] sm:text-xs font-semibold text-blue-800 bg-white border border-blue-300 rounded-lg hover:bg-blue-50 shadow-2xs"
                title="Muat Contoh IPAS 7 Soal"
              >
                <Sparkles className="w-3.5 h-3.5 text-blue-600" />
                <span className="hidden sm:inline">Contoh</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => onChange([])}
                className="inline-flex items-center gap-1 px-2 py-1 text-[11px] sm:text-xs font-medium text-slate-600 bg-white border border-slate-200 rounded-lg hover:bg-slate-50"
                title="Kosongkan Soal"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Kosongkan</span>
              </button>
            )}
          </div>
        </div>

        {/* MODE A: URUTAN JENIS SOAL (BISA DIGESER ATAS/BAWAH + PILIH JUMLAH PERNYATAAN BS) */}
        {generatorMode === 'order' && (
          <div className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 sm:gap-3.5">
              {typeOrder.map((qType, orderIdx) => {
                const cnt = getCountForType(qType);
                const w = getWeightForType(qType);
                const metaInfo = TYPE_META[qType];

                return (
                  <div
                    key={qType}
                    className={`bg-white p-3 rounded-xl border shadow-2xs space-y-2 transition-all ${
                      cnt > 0 ? 'border-slate-200' : 'border-slate-200/60 opacity-80'
                    }`}
                  >
                    {/* Card Header with Order Controls (↑ ↓) & Range Preview */}
                    <div className="flex items-center justify-between gap-1.5">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="text-[10px] font-mono font-bold px-1.5 py-0.5 rounded bg-slate-900 text-white shrink-0">
                          #{orderIdx + 1}
                        </span>
                        <span className="text-[11px] sm:text-xs font-bold text-slate-800 truncate">
                          {metaInfo.label.replace(/^\d+\.\s*/, '')}
                        </span>
                      </div>

                      <div className="flex items-center gap-0.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleMoveTypeOrder(orderIdx, -1)}
                          disabled={orderIdx === 0}
                          title="Geser urutan ke lebih awal"
                          className="p-1 rounded bg-slate-100 hover:bg-blue-100 text-slate-700 disabled:opacity-30 transition-colors"
                        >
                          <ArrowUp className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleMoveTypeOrder(orderIdx, 1)}
                          disabled={orderIdx === typeOrder.length - 1}
                          title="Geser urutan ke lebih akhir"
                          className="p-1 rounded bg-slate-100 hover:bg-blue-100 text-slate-700 disabled:opacity-30 transition-colors"
                        >
                          <ArrowDown className="w-3 h-3" />
                        </button>
                      </div>
                    </div>

                    {/* Range + Subtotal Info */}
                    <div className="flex items-center justify-between text-[10px] font-mono">
                      <span
                        className={`px-1.5 py-0.5 rounded border font-semibold ${
                          cnt > 0
                            ? metaInfo.badgeClass
                            : 'bg-slate-50 text-slate-400 border-slate-200'
                        }`}
                      >
                        {typeRangePreview[qType]}
                      </span>
                      <span className="text-blue-700 font-semibold">
                        Subtotal: {cnt * w} pt
                      </span>
                    </div>

                    {/* Count & Weight Inputs */}
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="block text-[9px] text-slate-500 font-semibold mb-0.5 uppercase">
                          Jumlah Soal
                        </label>
                        <input
                          type="number"
                          min={0}
                          max={100}
                          value={cnt}
                          onChange={(e) => setCountForType(qType, parseInt(e.target.value, 10))}
                          className="w-full text-xs font-mono font-bold text-slate-900 px-1.5 py-1 bg-slate-50 border border-slate-300 rounded-lg text-center"
                        />
                      </div>
                      <div>
                        <label className="block text-[9px] text-slate-500 font-semibold mb-0.5 uppercase">
                          Bobot/Butir
                        </label>
                        <input
                          type="number"
                          min={0.5}
                          step={0.5}
                          value={w}
                          onChange={(e) => setWeightForType(qType, parseFloat(e.target.value))}
                          className="w-full text-xs font-mono font-bold text-blue-700 px-1.5 py-1 bg-slate-50 border border-slate-300 rounded-lg text-center"
                        />
                      </div>
                    </div>

                    {/* Special Selector for BS Statement Count inside 1 BS Question */}
                    {qType === 'bs' && (
                      <div className="pt-1.5 border-t border-slate-100 flex items-center justify-between gap-1.5">
                        <span className="text-[10px] font-semibold text-amber-900">
                          Pernyataan / Soal:
                        </span>
                        <div className="flex items-center gap-1">
                          {[2, 3, 4, 5].map((num) => (
                            <button
                              key={num}
                              type="button"
                              onClick={() => setBsStatementDefaultCount(num)}
                              className={`w-5 h-5 text-[10px] font-mono font-bold rounded border transition-colors ${
                                bsStatementDefaultCount === num
                                  ? 'bg-amber-600 text-white border-amber-700'
                                  : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-amber-50'
                              }`}
                            >
                              {num}
                            </button>
                          ))}
                          <input
                            type="number"
                            min={1}
                            max={10}
                            value={bsStatementDefaultCount}
                            onChange={(e) =>
                              setBsStatementDefaultCount(
                                Math.max(1, Math.min(10, parseInt(e.target.value, 10) || 2))
                              )
                            }
                            title="Atau ketik jumlah pernyataan B/S (1–10)"
                            className="w-9 h-5 text-[10px] font-mono font-bold text-center bg-white border border-amber-300 rounded text-amber-900"
                          />
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {/* Generator Action & Live Total Weight */}
            <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2.5 bg-white/80 p-2.5 sm:p-3.5 rounded-xl border border-blue-200">
              <div className="text-[10px] sm:text-xs text-slate-700 flex items-center gap-1.5 flex-wrap">
                <span>Rencana: </span>
                <strong className="font-mono text-xs sm:text-sm text-slate-900">
                  {totalOrderPlanCount} Soal
                </strong>
                <span className="text-slate-300">·</span>
                <span>Total Bobot: </span>
                <strong className="font-mono text-xs sm:text-sm text-blue-700 font-bold">
                  {totalOrderPlanWeight} Poin
                </strong>
                <span className="text-slate-300 hidden sm:inline">·</span>
                <span className="text-[10px] text-slate-500 hidden sm:inline">
                  Urutan: {typeOrder.filter(t => getCountForType(t) > 0).map(t => TYPE_META[t].short).join(' → ') || '-'}
                </span>
              </div>

              <button
                type="button"
                onClick={handleGenerateOrderedBatch}
                disabled={totalOrderPlanCount === 0}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-[11px] sm:text-xs font-bold text-white bg-blue-700 hover:bg-blue-800 disabled:bg-slate-300 rounded-xl shadow-xs transition-colors shrink-0"
              >
                <Zap className="w-3.5 h-3.5 fill-current" />
                <span>Buat {totalOrderPlanCount} Soal Sesuai Urutan</span>
              </button>
            </div>
          </div>
        )}

        {/* MODE B: PETA NOMOR BEBAS (UNTUK SOAL YANG BENTUKNYA BERSELANG-SELING PER NOMOR) */}
        {generatorMode === 'map' && (
          <div className="space-y-3">
            {/* Pattern Text Helper + Total Question Input */}
            <div className="bg-white rounded-xl border border-indigo-200 p-3 space-y-2.5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="flex items-center gap-2 flex-wrap">
                  <label className="text-[11px] sm:text-xs font-bold text-slate-800">
                    Total Soal:
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={100}
                    value={customTotalCount}
                    onChange={(e) => handleCustomTotalChange(parseInt(e.target.value, 10))}
                    className="w-16 text-xs font-mono font-bold text-center px-2 py-1 bg-slate-50 border border-slate-300 rounded-lg"
                  />
                  {[10, 20, 25, 30, 40].map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => handleCustomTotalChange(preset)}
                      className={`px-2 py-0.5 text-[10px] font-mono font-bold rounded border ${
                        customTotalCount === preset
                          ? 'bg-indigo-700 text-white border-indigo-700'
                          : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      {preset}
                    </button>
                  ))}
                </div>

                <div className="flex items-center gap-2">
                  <label className="text-[10px] font-semibold text-amber-900">
                    Jml B/S per Soal:
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={10}
                    value={bsStatementDefaultCount}
                    onChange={(e) =>
                      setBsStatementDefaultCount(Math.max(1, Math.min(10, parseInt(e.target.value, 10) || 2)))
                    }
                    className="w-11 text-[11px] font-mono font-bold text-center py-0.5 bg-amber-50 border border-amber-300 rounded text-amber-900"
                  />
                  {questions.length > 0 && (
                    <button
                      type="button"
                      onClick={handleSyncFromExistingToMap}
                      className="text-[10px] font-bold text-blue-700 hover:underline"
                    >
                      Ambil dari Soal Aktif
                    </button>
                  )}
                </div>
              </div>

              {/* Range Pattern Input */}
              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                <input
                  type="text"
                  value={customPatternInput}
                  onChange={(e) => setCustomPatternInput(e.target.value)}
                  placeholder="Contoh: 1-5 PG, 6-7 PGK, 8-10 PG, 11-12 BS, 13-15 Isian, 16-20 Esai"
                  className="flex-1 text-[11px] font-mono px-2.5 py-1.5 bg-slate-50 border border-slate-300 rounded-lg"
                />
                <button
                  type="button"
                  onClick={handleApplyPatternText}
                  className="px-3 py-1.5 text-[11px] font-bold text-indigo-800 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 rounded-lg shrink-0"
                >
                  Terapkan Pola Rentang
                </button>
              </div>
              <p className="text-[10px] text-slate-500">
                Ketik pola rentang nomor (misal: <code className="bg-slate-100 px-1 rounded">1-5 PG, 6-7 PGK, 8-12 PG, 13-15 BS, 16-20 Esai</code>) atau klik langsung setiap nomor di bawah:
              </p>
            </div>

            {/* Interactive Per-Number Grid */}
            <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6 gap-2 max-h-64 overflow-y-auto p-1">
              {customTypeMap.slice(0, customTotalCount).map((t, idx) => (
                <div
                  key={idx}
                  className="bg-white p-2 rounded-xl border border-slate-200 shadow-2xs flex items-center justify-between gap-1.5"
                >
                  <span className="text-[11px] font-mono font-bold text-slate-800 shrink-0">
                    #{idx + 1}
                  </span>
                  <select
                    value={t}
                    onChange={(e) => {
                      const nextType = e.target.value as QuestionType;
                      setCustomTypeMap(prev => prev.map((item, i) => (i === idx ? nextType : item)));
                    }}
                    className={`flex-1 min-w-0 text-[10px] font-bold px-1.5 py-1 rounded border cursor-pointer ${TYPE_META[t].badgeClass}`}
                  >
                    {ALL_TYPES.map((optType) => (
                      <option key={optType} value={optType}>
                        {TYPE_META[optType].short}
                      </option>
                    ))}
                  </select>
                </div>
              ))}
            </div>

            {/* Generate Custom Map Action */}
            <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2.5 bg-white/80 p-2.5 sm:p-3.5 rounded-xl border border-indigo-200">
              <div className="text-[10px] sm:text-xs text-slate-700 flex items-center gap-1.5 flex-wrap">
                <span>Peta Custom: </span>
                <strong className="font-mono text-xs sm:text-sm text-slate-900">
                  {customTotalCount} Soal
                </strong>
                <span className="text-slate-300">·</span>
                <span>Estimasi Bobot: </span>
                <strong className="font-mono text-xs sm:text-sm text-indigo-700 font-bold">
                  {totalMapPlanWeight} Poin
                </strong>
              </div>

              <button
                type="button"
                onClick={handleGenerateCustomMapBatch}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-[11px] sm:text-xs font-bold text-white bg-indigo-700 hover:bg-indigo-800 rounded-xl shadow-xs transition-colors shrink-0"
              >
                <Zap className="w-3.5 h-3.5 fill-current" />
                <span>Buat {customTotalCount} Soal Sesuai Peta</span>
              </button>
            </div>
          </div>
        )}
      </div>

      {/* 2. STRIP KUNCI JAWABAN & BOBOT MASSAL */}
      {questions.length > 0 && (
        <div className="bg-white rounded-xl border border-slate-200 p-3 sm:p-5 shadow-xs space-y-2.5 sm:space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <KeyRound className="w-4 h-4 text-emerald-700" />
              <h3 className="text-[11px] sm:text-xs font-bold text-slate-900 uppercase tracking-wider">
                Kunci Jawaban &amp; Bobot ({questions.length} Butir)
              </h3>
            </div>

            <div className="flex items-center gap-1.5 flex-wrap">
              <button
                type="button"
                onClick={() => handleAppendQuickQuestion('pg')}
                className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] sm:text-xs font-semibold text-emerald-800 bg-emerald-50 hover:bg-emerald-100 rounded-lg transition-colors border border-emerald-200"
                title="Tambah 1 nomor soal baru di akhir daftar"
              >
                <Plus className="w-3 h-3" />
                <span>Tambah Soal</span>
              </button>

              <button
                type="button"
                onClick={handleScaleWeightsTo100}
                className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] sm:text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors border border-slate-200"
                title="Bagi bobot secara proporsional agar total pas 100 poin"
              >
                <Scale className="w-3 h-3 text-blue-700" />
                <span className="hidden sm:inline">Ratakan ke 100 Poin</span>
                <span className="sm:hidden">Ratakan 100</span>
              </button>

              <button
                type="button"
                onClick={() => setShowQuickKeyBar(!showQuickKeyBar)}
                className="text-[10px] sm:text-xs font-semibold text-blue-700 hover:text-blue-900 px-1.5"
              >
                {showQuickKeyBar ? 'Tutup Tempel' : '📋 Tempel Kunci'}
              </button>
            </div>
          </div>

          {/* Quick Paste Bar */}
          {showQuickKeyBar && (
            <div className="p-3 bg-emerald-50/60 rounded-xl border border-emerald-200 text-xs space-y-2">
              <label className="block text-[11px] font-semibold text-emerald-950">
                Tempel Kunci Jawaban Berurutan No. 1–{questions.length} (Pisahkan spasi atau koma):
              </label>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={quickPasteKeys}
                  onChange={(e) => setQuickPasteKeys(e.target.value)}
                  placeholder="Contoh: B C D AC BSBS fotosintesis"
                  className="flex-1 text-xs font-mono px-3 py-1.5 bg-white border border-emerald-300 rounded-lg uppercase"
                />
                <button
                  type="button"
                  onClick={handleApplyQuickKeys}
                  className="px-4 py-1.5 bg-emerald-700 text-white font-bold rounded-lg hover:bg-emerald-800 shrink-0 text-xs"
                >
                  Terapkan
                </button>
              </div>
            </div>
          )}

          {/* Horizontal Scrollable Strip */}
          <div className="overflow-x-auto pb-2">
            <div className="flex items-stretch gap-2.5 min-w-max">
              {questions.map((q, qIdx) => {
                const currentKey =
                  q.type === 'pg'
                    ? q.correctOption || 'A'
                    : q.type === 'pgk'
                    ? (q.pgkOptions ? q.pgkOptions.filter(o => o.isCorrect).map(o => o.id).join(',') : 'A,C')
                    : q.type === 'bs'
                    ? (q.bsStatements && q.bsStatements.length > 0
                        ? q.bsStatements.map(s => (s.correctAnswer ? 'B' : 'S')).join(',')
                        : 'B,S')
                    : q.type === 'isian'
                    ? q.acceptableAnswers?.[0] || 'Jawaban'
                    : q.type === 'hitungan'
                    ? q.mathFinalAnswer || '5'
                    : 'Esai/Rubrik';

                const bsList = q.bsStatements && q.bsStatements.length > 0
                  ? q.bsStatements
                  : buildBsStatements(2, q.number);

                return (
                  <div
                    key={q.id}
                    className="p-2.5 rounded-xl border border-slate-200 bg-slate-50/90 hover:bg-white hover:border-blue-300 transition-colors flex flex-col justify-between items-center w-36 shrink-0 shadow-2xs space-y-1.5"
                  >
                    {/* Header: Number + Type Selector + Quick Swap */}
                    <div className="flex items-center justify-between w-full gap-1 text-[10px] font-mono">
                      <span className="font-bold text-slate-900">#{q.number}</span>
                      <select
                        value={q.type}
                        onChange={(e) => handleChangeQuestionType(q.id, e.target.value as QuestionType)}
                        className="uppercase text-[9px] bg-blue-100 text-blue-900 px-1 py-0.5 rounded font-bold cursor-pointer outline-none"
                        title="Ubah bentuk soal untuk nomor ini"
                      >
                        {ALL_TYPES.map((t) => (
                          <option key={t} value={t}>
                            {TYPE_META[t].short}
                          </option>
                        ))}
                      </select>
                      <div className="flex items-center">
                        <button
                          type="button"
                          onClick={() => handleMoveQuestionByStep(qIdx, -1)}
                          disabled={qIdx === 0}
                          className="p-0.5 text-slate-400 hover:text-blue-700 disabled:opacity-25"
                          title="Geser nomor lebih awal"
                        >
                          ←
                        </button>
                        <button
                          type="button"
                          onClick={() => handleMoveQuestionByStep(qIdx, 1)}
                          disabled={qIdx === questions.length - 1}
                          className="p-0.5 text-slate-400 hover:text-blue-700 disabled:opacity-25"
                          title="Geser nomor lebih akhir"
                        >
                          →
                        </button>
                      </div>
                    </div>

                    {/* Key Input by Type */}
                    {q.type === 'pg' ? (
                      <select
                        value={q.correctOption || 'A'}
                        onChange={(e) => handleUpdateQuickKeyInline(q.id, e.target.value)}
                        className="w-full text-xs font-mono font-bold text-center py-1 bg-white border border-slate-300 rounded text-blue-700 cursor-pointer"
                      >
                        <option value="A">A</option>
                        <option value="B">B</option>
                        <option value="C">C</option>
                        <option value="D">D</option>
                        <option value="E">E</option>
                      </select>
                    ) : q.type === 'pgk' ? (
                      <div className="w-full space-y-1">
                        <div className="flex items-center justify-center gap-0.5">
                          {(q.pgkOptions && q.pgkOptions.length > 0 ? q.pgkOptions : [
                            { id: 'A', label: 'A', isCorrect: false },
                            { id: 'B', label: 'B', isCorrect: false },
                            { id: 'C', label: 'C', isCorrect: false },
                            { id: 'D', label: 'D', isCorrect: false },
                          ]).slice(0, 5).map(opt => (
                            <button
                              key={opt.id}
                              type="button"
                              onClick={() => handleTogglePgkOption(q.id, opt.id)}
                              className={`w-5 h-5 text-[10px] font-bold font-mono rounded flex items-center justify-center transition-all border ${
                                opt.isCorrect
                                  ? 'bg-emerald-600 text-white border-emerald-700 shadow-2xs scale-105'
                                  : 'bg-white text-slate-500 hover:bg-slate-100 border-slate-200'
                              }`}
                              title={`Klik untuk ${opt.isCorrect ? 'batalkan' : 'jadikan'} kunci ${opt.id}`}
                            >
                              {opt.id}
                            </button>
                          ))}
                        </div>
                        <input
                          type="text"
                          value={currentKey}
                          onChange={(e) => handleUpdateQuickKeyInline(q.id, e.target.value)}
                          placeholder="misal: A,C"
                          className="w-full text-[10px] font-mono font-bold text-center py-0.5 px-1 bg-emerald-50/70 border border-emerald-300 rounded text-emerald-800"
                          title="Ketik huruf kunci PGK (misal: A, C atau B, D)"
                        />
                      </div>
                    ) : q.type === 'bs' ? (
                      <div className="w-full space-y-1">
                        {/* +/- BS statement count right in strip */}
                        <div className="flex items-center justify-between text-[9px] bg-amber-50 border border-amber-200 rounded px-1.5 py-0.5">
                          <span className="font-bold text-amber-900">{bsList.length} B/S</span>
                          <div className="flex items-center gap-0.5">
                            <button
                              type="button"
                              onClick={() => handleSetBsStatementCount(q.id, bsList.length - 1)}
                              disabled={bsList.length <= 1}
                              className="w-4 h-4 rounded bg-white border border-amber-300 flex items-center justify-center text-amber-900 hover:bg-amber-100 disabled:opacity-30"
                              title="Kurangi jumlah pernyataan B/S"
                            >
                              <Minus className="w-2.5 h-2.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleSetBsStatementCount(q.id, bsList.length + 1)}
                              disabled={bsList.length >= 10}
                              className="w-4 h-4 rounded bg-white border border-amber-300 flex items-center justify-center text-amber-900 hover:bg-amber-100 disabled:opacity-30"
                              title="Tambah jumlah pernyataan B/S"
                            >
                              <Plus className="w-2.5 h-2.5" />
                            </button>
                          </div>
                        </div>

                        {/* 1-Click B/S Toggles */}
                        <div className="flex items-center justify-center gap-0.5 flex-wrap">
                          {bsList.map((s, sIdx) => (
                            <button
                              key={s.id}
                              type="button"
                              onClick={() => handleToggleBsStatement(q.id, s.id)}
                              className={`px-1 py-0.5 text-[9px] font-bold font-mono rounded border transition-colors ${
                                s.correctAnswer
                                  ? 'bg-emerald-600 text-white border-emerald-700'
                                  : 'bg-rose-600 text-white border-rose-700'
                              }`}
                              title={`Pernyataan #${sIdx + 1}: klik untuk tukar B/S`}
                            >
                              {sIdx + 1}:{s.correctAnswer ? 'B' : 'S'}
                            </button>
                          ))}
                        </div>
                      </div>
                    ) : (
                      <input
                        type="text"
                        value={currentKey}
                        onChange={(e) => handleUpdateQuickKeyInline(q.id, e.target.value)}
                        className="w-full text-[11px] font-mono text-center py-1 px-1 bg-white border border-slate-300 rounded truncate"
                        title={currentKey}
                      />
                    )}

                    {/* Weight Input per Question */}
                    <div className="flex items-center justify-between w-full text-[10px] text-slate-600 bg-white px-1.5 py-0.5 rounded border border-slate-200">
                      <span className="text-slate-400 font-sans">Bobot:</span>
                      <div className="flex items-center gap-0.5 font-mono">
                        <input
                          type="number"
                          step={0.5}
                          min={0.5}
                          value={q.weight}
                          onChange={(e) => handleUpdateSingleWeight(q.id, parseFloat(e.target.value) || 1)}
                          className="w-10 text-center font-bold text-slate-900 border-b border-blue-400 focus:outline-none"
                        />
                        <span className="text-slate-400">pt</span>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* 3. RINGKASAN BOBOT AKTIF */}
      <div className="bg-white rounded-xl border border-slate-200 p-3.5 sm:p-5 shadow-xs flex flex-col md:flex-row items-start md:items-center justify-between gap-2.5">
        <div className="flex items-center gap-2 sm:gap-3 text-xs flex-wrap">
          <span>Soal Aktif: <strong className="text-slate-900 font-mono">{questions.length} Butir</strong></span>
          <span className="text-slate-300">·</span>
          <span>
            Total Bobot: <strong className="font-mono text-blue-700 font-bold text-sm">{totalCurrentQuestionsWeight} Poin</strong>
          </span>
          <span className="text-slate-300 hidden sm:inline">·</span>
          <span className="text-slate-500 font-sans hidden sm:inline">
            (Skor: Perolehan / {totalCurrentQuestionsWeight} × 100)
          </span>
        </div>

        <button
          type="button"
          onClick={handleScaleWeightsTo100}
          className="inline-flex items-center gap-1.5 text-xs text-blue-700 hover:text-blue-900 font-semibold"
        >
          <Scale className="w-3.5 h-3.5" />
          <span>Ratakan Bobot Pas 100 Poin</span>
        </button>
      </div>

      {/* 4. DAFTAR KARTU BUTIR SOAL (BISA UBAH URUTAN NOMOR, BENTUK SOAL & JML B/S LANGSUNG) */}
      {questions.length > 0 && (
        <div className="space-y-3">
          {questions.map((q, qIdx) => {
            const isEditing = editingId === q.id;
            const bsList = q.bsStatements && q.bsStatements.length > 0
              ? q.bsStatements
              : buildBsStatements(2, q.number);

            return (
              <div
                key={q.id}
                className={`bg-white rounded-xl border p-3 sm:p-4 transition-colors ${
                  isEditing ? 'border-blue-500 ring-1 ring-blue-500' : 'border-slate-200 hover:border-slate-300'
                }`}
              >
                <div className="flex items-start justify-between gap-2.5 sm:gap-4">
                  <div className="space-y-1.5 flex-1 min-w-0">
                    {/* Header Row: Number, Move Controls, Type Switcher, Weight */}
                    <div className="flex items-center gap-1.5 sm:gap-2 text-xs flex-wrap">
                      <span className="font-bold text-slate-900 font-mono">Soal #{q.number}</span>

                      {/* Reorder Buttons + Direct Move Dropdown */}
                      <div className="inline-flex items-center gap-0.5 bg-slate-100 rounded-md p-0.5 border border-slate-200">
                        <button
                          type="button"
                          onClick={() => handleMoveQuestionByStep(qIdx, -1)}
                          disabled={qIdx === 0}
                          title="Naikkan urutan soal"
                          className="p-0.5 rounded hover:bg-white text-slate-600 disabled:opacity-30"
                        >
                          <ArrowUp className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleMoveQuestionByStep(qIdx, 1)}
                          disabled={qIdx === questions.length - 1}
                          title="Turunkan urutan soal"
                          className="p-0.5 rounded hover:bg-white text-slate-600 disabled:opacity-30"
                        >
                          <ArrowDown className="w-3 h-3" />
                        </button>
                        <select
                          value={q.number}
                          onChange={(e) => handleMoveQuestionToNumber(qIdx, parseInt(e.target.value, 10))}
                          title="Pindah langsung ke nomor soal tertentu"
                          className="text-[10px] font-mono bg-transparent text-slate-700 font-semibold px-1 cursor-pointer outline-none"
                        >
                          {questions.map((_, targetIdx) => (
                            <option key={targetIdx + 1} value={targetIdx + 1}>
                              Ke #{targetIdx + 1}
                            </option>
                          ))}
                        </select>
                      </div>

                      {/* Direct Type Switcher */}
                      <select
                        value={q.type}
                        onChange={(e) => handleChangeQuestionType(q.id, e.target.value as QuestionType)}
                        title="Ubah bentuk soal"
                        className={`font-semibold px-2 py-0.5 rounded text-[11px] uppercase border cursor-pointer ${TYPE_META[q.type].badgeClass}`}
                      >
                        {ALL_TYPES.map((t) => (
                          <option key={t} value={t}>
                            {TYPE_META[t].short}
                          </option>
                        ))}
                      </select>

                      {/* Inline Editable Weight */}
                      <div className="flex items-center gap-1 font-mono text-slate-600 bg-slate-50 px-2 py-0.5 rounded border border-slate-200">
                        <span className="text-[10px]">Bobot:</span>
                        <input
                          type="number"
                          step={0.5}
                          min={0.5}
                          value={q.weight}
                          onChange={(e) => handleUpdateSingleWeight(q.id, parseFloat(e.target.value) || 1)}
                          className="w-11 text-center font-bold text-slate-900 bg-white border border-slate-300 rounded text-[11px]"
                        />
                        <span className="text-[10px]">pt</span>
                      </div>
                    </div>

                    <p className="text-xs font-medium text-slate-800 leading-relaxed">
                      {q.prompt}
                    </p>

                    <div className="text-[11px] text-slate-600 bg-slate-50 p-2.5 rounded-lg border border-slate-100 font-mono">
                      {q.type === 'pg' && (
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-sans text-slate-500 font-medium">Kunci PG:</span>
                          {['A', 'B', 'C', 'D', 'E'].map((opt) => (
                            <button
                              key={opt}
                              type="button"
                              onClick={() => handleUpdateQuickKeyInline(q.id, opt)}
                              className={`w-6 h-6 rounded text-xs font-bold font-mono border transition-colors ${
                                q.correctOption === opt
                                  ? 'bg-emerald-600 text-white border-emerald-700'
                                  : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-100'
                              }`}
                            >
                              {opt}
                            </button>
                          ))}
                        </div>
                      )}

                      {q.type === 'pgk' && (
                        <div className="space-y-1.5 font-sans">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="font-semibold text-slate-700 text-[11px]">Kunci PGK:</span>
                            {(q.pgkOptions && q.pgkOptions.length > 0 ? q.pgkOptions : [
                              { id: 'A', label: 'Pilihan A', isCorrect: false },
                              { id: 'B', label: 'Pilihan B', isCorrect: false },
                              { id: 'C', label: 'Pilihan C', isCorrect: false },
                              { id: 'D', label: 'Pilihan D', isCorrect: false },
                            ]).map((opt) => (
                              <button
                                key={opt.id}
                                type="button"
                                onClick={() => handleTogglePgkOption(q.id, opt.id)}
                                className={`px-2 py-0.5 rounded text-[11px] font-bold font-mono transition-all border ${
                                  opt.isCorrect
                                    ? 'bg-emerald-600 text-white border-emerald-700 shadow-2xs'
                                    : 'bg-white text-slate-600 hover:bg-slate-100 border-slate-300'
                                }`}
                                title={`Klik untuk ${opt.isCorrect ? 'batalkan' : 'jadikan'} kunci ${opt.id}`}
                              >
                                {opt.id} {opt.isCorrect ? '✓' : ''}
                              </button>
                            ))}
                            <span className="text-[10px] text-slate-400 italic">
                              (Klik huruf untuk ubah kunci)
                            </span>
                          </div>

                          {q.pgkOptions && q.pgkOptions.some((o) => o.label && o.label !== `Pilihan ${o.id}`) && (
                            <div className="text-[10px] text-slate-600 pl-1 space-y-0.5 pt-1 border-t border-slate-200/60">
                              {q.pgkOptions.map((o) => (
                                <div key={o.id} className={o.isCorrect ? 'font-semibold text-emerald-800' : 'text-slate-500'}>
                                  <span className="font-mono">{o.id}.</span> {o.label} {o.isCorrect ? '★ (Kunci)' : ''}
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      )}

                      {q.type === 'bs' && (
                        <div className="space-y-2 font-sans">
                          <div className="flex items-center justify-between gap-2 flex-wrap">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="font-semibold text-slate-700 text-[11px]">
                                Kunci Benar/Salah ({bsList.length} Pernyataan):
                              </span>
                              {bsList.map((s, idx) => (
                                <button
                                  key={s.id}
                                  type="button"
                                  onClick={() => handleToggleBsStatement(q.id, s.id)}
                                  className={`px-2 py-0.5 rounded text-[10px] font-bold font-mono transition-all border ${
                                    s.correctAnswer
                                      ? 'bg-emerald-600 text-white border-emerald-700 shadow-2xs'
                                      : 'bg-rose-600 text-white border-rose-700 shadow-2xs'
                                  }`}
                                  title={`Pernyataan #${idx + 1}: Klik untuk ubah ke ${s.correctAnswer ? 'SALAH' : 'BENAR'}`}
                                >
                                  #{idx + 1}: {s.correctAnswer ? 'B' : 'S'}
                                </button>
                              ))}
                            </div>

                            {/* Quick Statement Count Selector per BS Question */}
                            <div className="flex items-center gap-1 bg-white px-2 py-1 rounded-lg border border-amber-200">
                              <span className="text-[10px] font-semibold text-amber-900">Jml B/S:</span>
                              {[2, 3, 4, 5].map((cnt) => (
                                <button
                                  key={cnt}
                                  type="button"
                                  onClick={() => handleSetBsStatementCount(q.id, cnt)}
                                  className={`w-5 h-5 text-[10px] font-mono font-bold rounded border ${
                                    bsList.length === cnt
                                      ? 'bg-amber-600 text-white border-amber-700'
                                      : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-amber-50'
                                  }`}
                                >
                                  {cnt}
                                </button>
                              ))}
                              <button
                                type="button"
                                onClick={() => handleSetBsStatementCount(q.id, bsList.length - 1)}
                                disabled={bsList.length <= 1}
                                className="w-5 h-5 rounded bg-slate-100 hover:bg-slate-200 text-slate-700 flex items-center justify-center disabled:opacity-30"
                                title="Kurangi 1 pernyataan"
                              >
                                <Minus className="w-3 h-3" />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleSetBsStatementCount(q.id, bsList.length + 1)}
                                disabled={bsList.length >= 10}
                                className="w-5 h-5 rounded bg-amber-100 hover:bg-amber-200 text-amber-900 flex items-center justify-center disabled:opacity-30"
                                title="Tambah 1 pernyataan (maks 10)"
                              >
                                <Plus className="w-3 h-3" />
                              </button>
                            </div>
                          </div>
                        </div>
                      )}

                      {q.type === 'isian' && (
                        <div>
                          <span>Kunci Diterima: <strong className="text-emerald-700">{q.acceptableAnswers?.join(' / ')}</strong></span>
                          {q.isMathEquivalent && <span className="ml-2 text-[10px] text-blue-600 font-sans">(Ekuivalen Matematika Aktif)</span>}
                        </div>
                      )}

                      {q.type === 'hitungan' && (
                        <div>
                          <span>Hasil Akhir: <strong className="text-emerald-700">{q.mathFinalAnswer}</strong></span>
                          <span className="text-slate-300 mx-2">|</span>
                          <span>Rumus: <code className="text-blue-700">{q.mathFormula}</code></span>
                        </div>
                      )}

                      {q.type === 'esai' && (
                        <div>
                          <span className="font-sans font-semibold text-slate-600">Acuan Jawaban Guru:</span>
                          <p className="font-sans text-slate-800 italic mt-0.5">{q.modelAnswer || 'Belum diisi'}</p>
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-col sm:flex-row items-center gap-1 shrink-0">
                    <button
                      onClick={() => handleStartEdit(q)}
                      className="p-1.5 text-slate-500 hover:text-blue-700 hover:bg-blue-50 rounded-md transition-colors"
                      title="Edit Naskah & Rubrik"
                    >
                      <Edit3 className="w-4 h-4" />
                    </button>
                    <button
                      onClick={() => handleDelete(q.id)}
                      className="p-1.5 text-slate-400 hover:text-red-700 hover:bg-red-50 rounded-md transition-colors"
                      title="Hapus Soal Ini"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Edit Form Modal/Section */}
      {editingId && (
        <div className="bg-white rounded-xl border-2 border-blue-400 p-4 sm:p-6 shadow-md">
          <div className="flex items-center justify-between mb-4 pb-2 border-b border-slate-200">
            <h3 className="text-sm sm:text-base font-bold text-slate-900">
              Edit Soal #{questions.find((q) => q.id === editingId)?.number} ({activeType.toUpperCase()})
            </h3>
            <button
              onClick={handleCancelEdit}
              className="text-xs font-semibold text-slate-500 hover:text-slate-800"
            >
              Batalkan
            </button>
          </div>

          <div className="space-y-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Teks Pertanyaan</label>
              <textarea
                rows={2}
                value={promptText}
                onChange={(e) => setPromptText(e.target.value)}
                className="w-full text-xs px-3 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-blue-500"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Bobot Nilai (Poin)</label>
                <input
                  type="number"
                  step={0.5}
                  min={0.5}
                  value={weight}
                  onChange={(e) => setWeight(Number(e.target.value))}
                  className="w-full text-xs px-3 py-2 border border-slate-300 rounded-lg font-mono font-bold text-blue-700"
                />
              </div>

              {activeType === 'pg' && (
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Kunci Jawaban Tunggal</label>
                  <select
                    value={pgCorrect}
                    onChange={(e) => setPgCorrect(e.target.value)}
                    className="w-full text-xs px-3 py-2 border border-slate-300 rounded-lg font-mono font-bold text-emerald-700 bg-white"
                  >
                    <option value="A">A</option>
                    <option value="B">B</option>
                    <option value="C">C</option>
                    <option value="D">D</option>
                    <option value="E">E</option>
                  </select>
                </div>
              )}
            </div>

            {/* Pilihan Ganda Kompleks (PGK) Multi-Key Editor */}
            {activeType === 'pgk' && (
              <div className="bg-emerald-50/60 p-3.5 rounded-xl border border-emerald-200 space-y-3">
                <div className="flex items-center justify-between">
                  <div>
                    <label className="block text-xs font-bold text-emerald-950">
                      Kunci Jawaban Pilihan Ganda Kompleks (PGK)
                    </label>
                    <p className="text-[11px] text-emerald-800">
                      Centang kotak pada opsi yang merupakan jawaban <strong>BENAR</strong> (bisa lebih dari satu).
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      const nextChar = String.fromCharCode(65 + pgkOptions.length);
                      setPgkOptions([
                        ...pgkOptions,
                        { id: nextChar, label: `Pilihan ${nextChar}`, isCorrect: false },
                      ]);
                    }}
                    className="px-2.5 py-1 text-xs font-bold text-emerald-800 bg-white hover:bg-emerald-100 border border-emerald-300 rounded-lg shadow-2xs"
                  >
                    + Tambah Opsi
                  </button>
                </div>

                <div className="space-y-2">
                  {pgkOptions.map((opt, idx) => (
                    <div
                      key={opt.id}
                      className={`flex items-center gap-2.5 p-2 rounded-lg border transition-colors ${
                        opt.isCorrect
                          ? 'bg-emerald-100/80 border-emerald-300'
                          : 'bg-white border-slate-200'
                      }`}
                    >
                      <input
                        type="checkbox"
                        id={`edit_pgk_opt_${opt.id}`}
                        checked={opt.isCorrect}
                        onChange={(e) => {
                          const updated = pgkOptions.map((o, i) =>
                            i === idx ? { ...o, isCorrect: e.target.checked } : o
                          );
                          setPgkOptions(updated);
                        }}
                        className="w-4 h-4 text-emerald-600 rounded border-slate-300 focus:ring-emerald-500 cursor-pointer shrink-0"
                      />
                      <label
                        htmlFor={`edit_pgk_opt_${opt.id}`}
                        className={`w-6 text-center font-mono font-bold text-xs cursor-pointer ${
                          opt.isCorrect ? 'text-emerald-900' : 'text-slate-600'
                        }`}
                      >
                        {opt.id}
                      </label>
                      <input
                        type="text"
                        value={opt.label}
                        onChange={(e) => {
                          const updated = pgkOptions.map((o, i) =>
                            i === idx ? { ...o, label: e.target.value } : o
                          );
                          setPgkOptions(updated);
                        }}
                        placeholder={`Teks pilihan ${opt.id}...`}
                        className="flex-1 text-xs px-2.5 py-1 bg-white border border-slate-200 rounded"
                      />
                      <span
                        className={`text-[10px] font-bold px-2 py-0.5 rounded shrink-0 ${
                          opt.isCorrect
                            ? 'bg-emerald-700 text-white'
                            : 'bg-slate-100 text-slate-500'
                        }`}
                      >
                        {opt.isCorrect ? 'BENAR (Kunci)' : 'Salah'}
                      </span>
                      {pgkOptions.length > 2 && (
                        <button
                          type="button"
                          onClick={() => {
                            setPgkOptions(pgkOptions.filter((_, i) => i !== idx));
                          }}
                          className="p-1 text-slate-400 hover:text-rose-600 transition-colors"
                          title="Hapus opsi ini"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  ))}
                </div>

                <div className="text-[11px] text-slate-600 bg-white p-2.5 rounded-lg border border-slate-200">
                  💡 <strong>Kunci Terpilih: </strong>
                  <strong className="text-emerald-700 font-mono">
                    {pgkOptions.filter((o) => o.isCorrect).map((o) => o.id).join(', ') || 'Belum ada (Pilih minimal 1)'}
                  </strong>
                  <span className="text-slate-400 text-[10px] block mt-0.5">
                    Siswa dinilai proporsional menggunakan Partial Credit Model (PCM).
                  </span>
                </div>
              </div>
            )}

            {/* Benar / Salah (BS) Statement Editor (Supports 1-10 Statements) */}
            {activeType === 'bs' && (
              <div className="bg-amber-50/40 p-3.5 rounded-xl border border-amber-200 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <label className="block text-xs font-bold text-slate-900">
                      Daftar Pernyataan Benar / Salah ({bsStatements.length} Butir)
                    </label>
                    <p className="text-[10px] text-slate-600">
                      Pilih jumlah cepat atau tambah/hapus pernyataan sesuai naskah soal Anda.
                    </p>
                  </div>

                  <div className="flex items-center gap-1.5 flex-wrap">
                    {[2, 3, 4, 5].map((cnt) => (
                      <button
                        key={cnt}
                        type="button"
                        onClick={() => setBsStatements(buildBsStatements(cnt, 1, bsStatements))}
                        className={`px-2 py-1 text-[11px] font-mono font-bold rounded border ${
                          bsStatements.length === cnt
                            ? 'bg-amber-600 text-white border-amber-700'
                            : 'bg-white text-slate-700 border-slate-200 hover:bg-amber-50'
                        }`}
                      >
                        {cnt}
                      </button>
                    ))}
                    <button
                      type="button"
                      onClick={() => {
                        const nextIdx = bsStatements.length + 1;
                        setBsStatements([
                          ...bsStatements,
                          { id: `s_${Date.now()}_${nextIdx}`, statement: `Pernyataan #${nextIdx}`, correctAnswer: true },
                        ]);
                      }}
                      disabled={bsStatements.length >= 10}
                      className="px-2.5 py-1 text-xs font-bold text-blue-700 bg-white hover:bg-blue-50 border border-blue-200 rounded-lg disabled:opacity-40"
                    >
                      + Tambah Pernyataan
                    </button>
                  </div>
                </div>

                <div className="space-y-2">
                  {bsStatements.map((stmt, idx) => (
                    <div key={stmt.id} className="flex items-center gap-2 p-2 bg-white rounded-lg border border-slate-200">
                      <span className="text-xs font-mono font-bold text-slate-600 w-6 text-center shrink-0">
                        #{idx + 1}
                      </span>
                      <input
                        type="text"
                        value={stmt.statement}
                        onChange={(e) => {
                          const updated = bsStatements.map((s, i) =>
                            i === idx ? { ...s, statement: e.target.value } : s
                          );
                          setBsStatements(updated);
                        }}
                        className="flex-1 text-xs px-2.5 py-1 border border-slate-200 rounded min-w-0"
                        placeholder="Isi teks pernyataan..."
                      />
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            const updated = bsStatements.map((s, i) =>
                              i === idx ? { ...s, correctAnswer: true } : s
                            );
                            setBsStatements(updated);
                          }}
                          className={`px-2 py-0.5 text-xs font-bold rounded ${
                            stmt.correctAnswer ? 'bg-emerald-600 text-white' : 'bg-slate-100 text-slate-600'
                          }`}
                        >
                          Benar
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            const updated = bsStatements.map((s, i) =>
                              i === idx ? { ...s, correctAnswer: false } : s
                            );
                            setBsStatements(updated);
                          }}
                          className={`px-2 py-0.5 text-xs font-bold rounded ${
                            !stmt.correctAnswer ? 'bg-rose-600 text-white' : 'bg-slate-100 text-slate-600'
                          }`}
                        >
                          Salah
                        </button>
                        {bsStatements.length > 1 && (
                          <button
                            type="button"
                            onClick={() => setBsStatements(bsStatements.filter((_, i) => i !== idx))}
                            className="p-1 text-slate-400 hover:text-rose-600 transition-colors"
                            title="Hapus pernyataan ini"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Isian Singkat */}
            {activeType === 'isian' && (
              <div className="space-y-2">
                <label className="block text-xs font-semibold text-slate-700">
                  Kunci Jawaban Isian Singkat (Pisahkan dengan koma jika ada alternatif kata)
                </label>
                <input
                  type="text"
                  value={isianAnswers}
                  onChange={(e) => setIsianAnswers(e.target.value)}
                  placeholder="Contoh: fotosintesis, fotosintesa, fotosintesis tumbuhan"
                  className="w-full text-xs px-3 py-2 border border-slate-300 rounded-lg"
                />
                <div className="flex items-center gap-2 pt-1">
                  <input
                    type="checkbox"
                    id="math_eq_chk"
                    checked={isianMathEq}
                    onChange={(e) => setIsianMathEq(e.target.checked)}
                    className="w-4 h-4 text-blue-600 rounded border-slate-300"
                  />
                  <label htmlFor="math_eq_chk" className="text-xs text-slate-700 cursor-pointer">
                    Aktifkan toleransi ekuivalensi matematika (misal: "0,5" = "1/2" = "50%" = "setengah")
                  </label>
                </div>
              </div>
            )}

            {/* Hitungan */}
            {activeType === 'hitungan' && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Rumus Acuan</label>
                  <input
                    type="text"
                    value={mathFormula}
                    onChange={(e) => setMathFormula(e.target.value)}
                    placeholder="misal: v = s / t"
                    className="w-full text-xs px-3 py-2 border border-slate-300 rounded-lg font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Hasil Akhir Target</label>
                  <input
                    type="text"
                    value={mathFinal}
                    onChange={(e) => setMathFinal(e.target.value)}
                    placeholder="misal: 5 m/s"
                    className="w-full text-xs px-3 py-2 border border-slate-300 rounded-lg font-mono font-bold text-emerald-700"
                  />
                </div>
              </div>
            )}

            {/* Esai */}
            {activeType === 'esai' && (
              <div className="space-y-2">
                <label className="block text-xs font-semibold text-slate-700">
                  Model Jawaban / Konsep Kunci Acuan Penilaian
                </label>
                <textarea
                  rows={3}
                  value={essayAnswer}
                  onChange={(e) => setEssayAnswer(e.target.value)}
                  placeholder="Tuliskan poin-poin konsep esensial yang diharapkan muncul pada jawaban siswa..."
                  className="w-full text-xs px-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={handleCancelEdit}
                className="px-3 py-1.5 text-xs text-slate-600 bg-slate-100 rounded-md hover:bg-slate-200"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={handleSaveQuestion}
                className="px-4 py-1.5 text-xs font-bold text-white bg-blue-700 rounded-md hover:bg-blue-800 shadow-xs"
              >
                Simpan Perubahan
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
