import {
  GasConfig,
  GasSyncResponse,
  SchoolAssessmentMeta,
  QuestionItem,
  StudentSubmission,
  StudentGradedResult,
  PublicQuestionItem,
  OnlineExamPayload,
} from '../types/grader';

const GAS_CONFIG_STORAGE_KEY = 'smartgrader_gas_config';
const ONLINE_EXAM_CONFIG_KEY = 'smartgrader_online_exam_config';
const LOCAL_PUBLISHED_EXAMS_KEY = 'smartgrader_local_published_exams';
const LOCAL_ONLINE_SUBMISSIONS_KEY = 'smartgrader_local_online_submissions';

export const DEFAULT_GAS_CONFIG: GasConfig = {
  webAppUrl: '',
  spreadsheetName: '',
  spreadsheetId: '',
  isConnected: false,
  autoSync: false,
};

// Retrieve stored GAS configuration from localStorage
export function loadGasConfig(): GasConfig {
  try {
    if (typeof localStorage === 'undefined') return DEFAULT_GAS_CONFIG;
    const raw = localStorage.getItem(GAS_CONFIG_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return { ...DEFAULT_GAS_CONFIG, ...parsed };
      }
    }
  } catch (err) {
    console.error('Failed to load GAS config:', err);
  }
  return DEFAULT_GAS_CONFIG;
}

// Persist GAS configuration
export function saveGasConfig(config: GasConfig): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(GAS_CONFIG_STORAGE_KEY, JSON.stringify(config));
  } catch (err) {
    console.error('Failed to save GAS config:', err);
  }
}

/**
 * Parse raw response text from Google Apps Script (handling HTML login/404 pages gracefully)
 */
function parseGasRawResponse(
  responseText: string,
  ok: boolean,
  status: number
): GasSyncResponse {
  try {
    return JSON.parse(responseText) as GasSyncResponse;
  } catch {
    const lower = responseText.toLowerCase();
    if (status === 404 || lower.includes('sorry, unable to open the file') || lower.includes('page not found')) {
      return {
        success: false,
        message:
          'URL Web App Google Apps Script tidak ditemukan (404). Pastikan URL diakhiri "/exec" (hasil Deploy Aplikasi Web), bukan "/edit" atau "/dev", dan deployment masih aktif.',
      };
    }
    if (
      lower.includes('accounts.google.com') ||
      lower.includes('servicelogin') ||
      lower.includes('sign in') ||
      lower.includes('masuk - akun google')
    ) {
      return {
        success: false,
        message:
          'Google Apps Script meminta login. Pada saat Deploy Web App, pastikan "Siapa yang memiliki akses" dipilih "Siapa saja (Anyone)". (Catatan: akun belajar.id kadang dibatasi admin; jika tidak ada opsi "Siapa saja", buat Spreadsheet lewat akun @gmail.com biasa).',
      };
    }
    if (lower.includes('<!doctype html') || lower.includes('<html')) {
      return {
        success: false,
        message: `Google Apps Script mengembalikan halaman HTML (HTTP ${status}) alih-alih JSON. Pastikan fungsi doGet/doPost pada Code.gs sudah benar dan sudah di-Deploy ulang sebagai Web App.`,
      };
    }
    return {
      success: ok,
      message: responseText.slice(0, 300) || `Respons Google Apps Script bukan format JSON (HTTP ${status}).`,
    };
  }
}

/**
 * Direct browser call to Google Apps Script Web App using CORS-safelisted text/plain
 * (Works even without Express proxy server, e.g. in Shared App static hosting)
 */
async function callGasDirect(
  cleanUrl: string,
  action: string,
  payload: Record<string, any> = {}
): Promise<GasSyncResponse> {
  try {
    const res = await fetch(cleanUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'text/plain;charset=utf-8',
      },
      body: JSON.stringify({
        action,
        payload,
      }),
      redirect: 'follow',
    });

    const text = await res.text();
    return parseGasRawResponse(text, res.ok, res.status);
  } catch (postErr: any) {
    // For read-only actions, retry with GET query param if POST is blocked
    if (
      action === 'PING' ||
      action === 'GET_STUDENTS' ||
      action === 'GET_QUESTIONS' ||
      action === 'GET_ONLINE_EXAM' ||
      action === 'GET_ONLINE_ANSWERS'
    ) {
      try {
        const sep = cleanUrl.includes('?') ? '&' : '?';
        const params = new URLSearchParams({ action });
        if (payload.examId) params.set('examId', String(payload.examId));
        if (payload.token) params.set('token', String(payload.token));
        const getRes = await fetch(`${cleanUrl}${sep}${params.toString()}`, {
          method: 'GET',
          redirect: 'follow',
        });
        const getText = await getRes.text();
        return parseGasRawResponse(getText, getRes.ok, getRes.status);
      } catch {
        // Ignore and fall through to friendly message
      }
    }

    return {
      success: false,
      message:
        `Tidak dapat terhubung ke Google Apps Script secara langsung (${postErr?.message || 'CORS/Jaringan'}). Pastikan akses Web App disetel "Siapa saja (Anyone)" dan URL berakhiran "/exec".`,
    };
  }
}

/**
 * Call GAS Web App via server-side proxy first, with automatic direct browser fallback if proxy is unavailable (e.g. 404 on Shared App URL)
 */
export async function callGasApi<T = any>(
  webAppUrl: string,
  action: string,
  payload: Record<string, any> = {}
): Promise<GasSyncResponse> {
  const cleanUrl = webAppUrl.trim();
  if (!cleanUrl) {
    return {
      success: false,
      message: 'URL Web App Google Apps Script belum diisi.',
    };
  }

  if (!cleanUrl.startsWith('https://script.google.com/')) {
    return {
      success: false,
      message: 'Format URL tidak valid. Pastikan diawali dengan https://script.google.com/macros/s/.../exec',
    };
  }

  if (cleanUrl.endsWith('/edit') || cleanUrl.includes('/edit?')) {
    return {
      success: false,
      message: 'Anda memasukkan URL Editor (/edit). Salin URL Web App yang berakhiran "/exec" dari menu Terapkan (Deploy) > Kelola penerapan.',
    };
  }

  if (cleanUrl.endsWith('/dev') || cleanUrl.includes('/dev?')) {
    return {
      success: false,
      message: 'URL berakhiran "/dev" hanya untuk uji coba internal dan memerlukan login Google. Gunakan URL Web App yang berakhiran "/exec".',
    };
  }

  try {
    const response = await fetch('/api/gas/proxy', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        webAppUrl: cleanUrl,
        action,
        payload,
      }),
    });

    // If proxy endpoint is not found (404/405) or unavailable on static/shared hosting, fall back to direct browser call
    if (response.status === 404 || response.status === 405 || response.status === 502 || response.status === 503) {
      return await callGasDirect(cleanUrl, action, payload);
    }

    if (!response.ok) {
      const errJson = await response.json().catch(() => null);
      if (errJson && errJson.message) {
        return {
          success: false,
          message: errJson.message,
        };
      }
      // If non-JSON error from proxy, attempt direct call as fallback
      return await callGasDirect(cleanUrl, action, payload);
    }

    const data: GasSyncResponse = await response.json();
    return data;
  } catch (err: any) {
    console.warn('GAS proxy unavailable, trying direct browser fetch:', err);
    return await callGasDirect(cleanUrl, action, payload);
  }
}

/**
 * Test Connection with Google Apps Script
 */
export async function testGasConnection(webAppUrl: string): Promise<GasSyncResponse> {
  return await callGasApi(webAppUrl, 'PING', {});
}

/**
 * Pull Students & Answers from Google Spreadsheet
 */
export async function pullStudentsFromGas(webAppUrl: string): Promise<{
  success: boolean;
  message: string;
  students?: StudentSubmission[];
  rawCount?: number;
}> {
  const res = await callGasApi(webAppUrl, 'GET_STUDENTS', {});
  if (!res.success) {
    return { success: false, message: res.message };
  }

  const rawStudents = res.data?.students || [];
  const mapped: StudentSubmission[] = rawStudents.map((s: any, idx: number) => {
    const rawAns = s.answers && typeof s.answers === 'object' ? s.answers : {};
    const normalizedAns: Record<string, string> = {};
    Object.entries(rawAns).forEach(([k, v]) => {
      const val = String(v ?? '');
      normalizedAns[k] = val;
      const numMatch = k.match(/^q_?(\d+)$/i);
      if (numMatch) {
        normalizedAns[numMatch[1]] = val;
        normalizedAns[`q_${numMatch[1]}`] = val;
        normalizedAns[`q${numMatch[1]}`] = val;
      }
    });
    return {
      id: s.id || `gas_std_${Date.now()}_${idx}`,
      nisn: String(s.nisn || `008123450${idx + 1}`),
      name: s.name || `Siswa #${idx + 1}`,
      answers: normalizedAns,
    };
  });

  return {
    success: true,
    message: res.message || `Berhasil menarik ${mapped.length} data siswa dari Spreadsheet.`,
    students: mapped,
    rawCount: mapped.length,
  };
}

/**
 * Push Graded Assessment Results directly to Google Spreadsheet
 */
export async function pushResultsToGas(
  webAppUrl: string,
  meta: SchoolAssessmentMeta,
  questions: QuestionItem[],
  results: StudentGradedResult[]
): Promise<GasSyncResponse> {
  return await callGasApi(webAppUrl, 'SAVE_RESULTS', {
    meta,
    questions: questions.map((q) => ({
      id: q.id,
      number: q.number,
      type: q.type,
      weight: q.weight,
    })),
    results: results.map((r, idx) => ({
      no: idx + 1,
      nisn: r.nisn,
      studentName: r.studentName,
      totalScore: r.totalScore,
      percentageScore: r.percentageScore,
      status: r.status,
      questionScores: r.questionScores,
      followUpProgram: r.followUpProgram?.title || '-',
      personalFeedback: r.personalFeedbackNotes || '-',
    })),
  });
}

/**
 * Push Assessment Questions & Keys to Google Spreadsheet
 */
export async function pushQuestionsToGas(
  webAppUrl: string,
  meta: SchoolAssessmentMeta,
  questions: QuestionItem[]
): Promise<GasSyncResponse> {
  return await callGasApi(webAppUrl, 'SAVE_QUESTIONS', {
    meta,
    questions,
  });
}

/**
 * Pull Questions & Keys from Google Spreadsheet
 */
export async function pullQuestionsFromGas(webAppUrl: string): Promise<{
  success: boolean;
  message: string;
  questions?: QuestionItem[];
}> {
  const res = await callGasApi(webAppUrl, 'GET_QUESTIONS', {});
  if (!res.success) {
    return { success: false, message: res.message };
  }

  const list = res.data?.questions || [];
  return {
    success: true,
    message: res.message || `Berhasil mengambil ${list.length} butir soal dari Spreadsheet.`,
    questions: list,
  };
}

// ============================================================================
// MODE LEMBAR JAWABAN DIGITAL SISWA (VIA LINK + TOKEN + ANTI-CHEAT)
// ============================================================================

export interface TeacherOnlineExamConfig {
  examId: string;
  token: string;
  lastPublishedAt?: string;
}

export function generateExamToken(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let result = '';
  for (let i = 0; i < 6; i++) {
    result += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return result;
}

export function generateDefaultExamId(subject?: string): string {
  const cleanSubj = (subject || 'UJIAN')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '')
    .slice(0, 6) || 'UJIAN';
  const rand = Math.random().toString(36).substring(2, 6).toUpperCase();
  return `${cleanSubj}-${rand}`;
}

export function loadOnlineExamConfig(subject?: string): TeacherOnlineExamConfig {
  try {
    if (typeof localStorage !== 'undefined') {
      const raw = localStorage.getItem(ONLINE_EXAM_CONFIG_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed) && parsed.examId && parsed.token) {
          return {
            examId: String(parsed.examId),
            token: String(parsed.token).toUpperCase().slice(0, 6),
            lastPublishedAt: parsed.lastPublishedAt ? String(parsed.lastPublishedAt) : undefined,
          };
        }
      }
    }
  } catch (err) {
    console.error('Failed to load online exam config:', err);
  }
  const initial: TeacherOnlineExamConfig = {
    examId: generateDefaultExamId(subject),
    token: generateExamToken(),
  };
  saveOnlineExamConfig(initial);
  return initial;
}

export function saveOnlineExamConfig(config: TeacherOnlineExamConfig): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(ONLINE_EXAM_CONFIG_KEY, JSON.stringify(config));
  } catch (err) {
    console.error('Failed to save online exam config:', err);
  }
}

/**
 * Strip ALL answer keys, rubrics, formulas, and model answers before publishing to students
 */
export function sanitizeQuestionsForStudents(questions: QuestionItem[]): PublicQuestionItem[] {
  const safeList = Array.isArray(questions) ? questions.filter(Boolean) : [];
  return [...safeList]
    .sort((a, b) => (a?.number ?? 0) - (b?.number ?? 0))
    .map((q, idx) => ({
      id: q?.id || `q_${q?.number ?? idx + 1}`,
      number: q?.number ?? idx + 1,
      type: q?.type || 'pg',
      prompt: q?.prompt || '',
      weight: q?.weight ?? 1,
      options: q?.type === 'pg' ? (Array.isArray(q?.options) ? q.options : undefined) : undefined,
      pgkOptions:
        q?.type === 'pgk'
          ? (Array.isArray(q?.pgkOptions) ? q.pgkOptions : [])
              .filter(Boolean)
              .map((opt, optIdx) => ({
                id: opt?.id || String.fromCharCode(65 + optIdx),
                label: opt?.label || '',
              }))
          : undefined,
      bsStatements:
        q?.type === 'bs'
          ? (Array.isArray(q?.bsStatements) ? q.bsStatements : [])
              .filter(Boolean)
              .map((st, stIdx) => ({
                id: st?.id || `st_${stIdx + 1}`,
                statement: st?.statement || '',
              }))
          : undefined,
      isMathEquivalent: q?.isMathEquivalent,
    }));
}

export function buildOnlineExamPayload(
  meta: SchoolAssessmentMeta,
  questions: QuestionItem[],
  examId: string,
  token: string
): OnlineExamPayload {
  const safeMeta = meta || ({} as SchoolAssessmentMeta);
  const cleanExamId = (examId || 'UJIAN-AKTIF').trim() || 'UJIAN-AKTIF';
  const cleanToken = (token || '').trim().toUpperCase();
  return {
    examId: cleanExamId,
    token: cleanToken,
    title: `Asesmen ${safeMeta?.subject || 'Pembelajaran'} - ${safeMeta?.gradeClass || 'Kelas'}`,
    subject: safeMeta?.subject || 'Mata Pelajaran',
    gradeClass: safeMeta?.gradeClass || '-',
    teacherName: safeMeta?.teacherName || 'Guru',
    schoolName: safeMeta?.schoolName || 'Sekolah',
    semester: safeMeta?.semester || '-',
    academicYear: safeMeta?.academicYear || '-',
    kkm: safeMeta?.kkm || 75,
    publishedAt: new Date().toISOString(),
    questions: sanitizeQuestionsForStudents(questions),
  };
}

export function saveLocalPublishedExam(exam: OnlineExamPayload): void {
  try {
    const raw = localStorage.getItem(LOCAL_PUBLISHED_EXAMS_KEY);
    const map: Record<string, OnlineExamPayload> = raw ? JSON.parse(raw) : {};
    map[exam.examId] = exam;
    map['__LATEST__'] = exam;
    localStorage.setItem(LOCAL_PUBLISHED_EXAMS_KEY, JSON.stringify(map));
  } catch (err) {
    console.error('Failed to save local published exam:', err);
  }
}

export function getLocalPublishedExamIfTokenValid(
  examId: string,
  token: string
): { success: boolean; message: string; exam?: OnlineExamPayload } {
  try {
    const raw = localStorage.getItem(LOCAL_PUBLISHED_EXAMS_KEY);
    if (!raw) {
      return {
        success: false,
        message: 'Data ujian tidak ditemukan di perangkat ini. Pastikan link ujian menyertakan koneksi Google Sheets atau sudah dipublikasikan oleh guru.',
      };
    }
    const map: Record<string, OnlineExamPayload> = JSON.parse(raw);
    const target = (examId && map[examId]) || map['__LATEST__'];
    if (!target) {
      return {
        success: false,
        message: 'ID Ujian tidak ditemukan atau belum dipublikasikan.',
      };
    }
    const cleanInput = token.trim().toUpperCase();
    const cleanActual = String(target.token || '').trim().toUpperCase();
    if (!cleanInput || cleanInput !== cleanActual) {
      return {
        success: false,
        message: 'Token Ujian salah. Mohon periksa kembali 6 karakter token dari guru Anda.',
      };
    }
    return {
      success: true,
      message: 'Token valid.',
      exam: target,
    };
  } catch (err) {
    console.error('Failed to validate local published exam:', err);
    return {
      success: false,
      message: 'Gagal membaca data ujian lokal.',
    };
  }
}

function saveLocalOnlineSubmission(record: {
  timestamp: string;
  examId: string;
  studentName: string;
  studentClass: string;
  attendanceNumber: string;
  answers: Record<string, any>;
  tabSwitchCount: number;
}): void {
  try {
    const raw = localStorage.getItem(LOCAL_ONLINE_SUBMISSIONS_KEY);
    const list = raw ? JSON.parse(raw) : [];
    list.push(record);
    localStorage.setItem(LOCAL_ONLINE_SUBMISSIONS_KEY, JSON.stringify(list));
  } catch (err) {
    console.error('Failed to save local online submission:', err);
  }
}

function normalizeOnlineAnswers(
  rawAns: any,
  questions?: QuestionItem[]
): Record<string, any> {
  const parsed =
    typeof rawAns === 'string'
      ? (() => {
          try {
            return JSON.parse(rawAns);
          } catch {
            return {};
          }
        })()
      : rawAns && typeof rawAns === 'object'
      ? rawAns
      : {};

  const normalized: Record<string, any> = {};
  Object.entries(parsed).forEach(([k, v]) => {
    normalized[k] = v;
    const numMatch = k.match(/^q_?(\d+)$/i);
    if (numMatch) {
      normalized[numMatch[1]] = v;
      normalized[`q_${numMatch[1]}`] = v;
      normalized[`q${numMatch[1]}`] = v;
    } else if (/^\d+$/.test(k)) {
      normalized[k] = v;
      normalized[`q_${k}`] = v;
      normalized[`q${k}`] = v;
    }
  });

  // Ensure exact match against current question.id
  if (questions && questions.length > 0) {
    questions.forEach((q) => {
      if (normalized[q.id] === undefined) {
        const alt =
          normalized[String(q.number)] ??
          normalized[`q_${q.number}`] ??
          normalized[`q${q.number}`];
        if (alt !== undefined) {
          normalized[q.id] = alt;
        }
      }
    });
  }

  return normalized;
}

export function getLocalOnlineSubmissions(
  examId?: string,
  questions?: QuestionItem[]
): StudentSubmission[] {
  try {
    const raw = localStorage.getItem(LOCAL_ONLINE_SUBMISSIONS_KEY);
    if (!raw) return [];
    const list: any[] = JSON.parse(raw);
    const filtered = examId
      ? list.filter((item) => !item.examId || item.examId === examId)
      : list;
    return filtered.map((item, idx) => ({
      id: `online_local_${item.timestamp || idx}_${idx}`,
      nisn: String(item.attendanceNumber || `ABS-${idx + 1}`),
      name: String(item.studentName || `Siswa #${idx + 1}`),
      studentClass: String(item.studentClass || ''),
      attendanceNumber: String(item.attendanceNumber || ''),
      examId: String(item.examId || ''),
      submittedAt: String(item.timestamp || ''),
      tabSwitchCount: Number(item.tabSwitchCount || 0),
      answers: normalizeOnlineAnswers(item.answers, questions),
    }));
  } catch {
    return [];
  }
}

/**
 * (a) Publish active sanitized exam + Token Ujian to GAS sheet 'Ujian_Aktif'
 */
export async function publishOnlineExamToGas(
  webAppUrl: string | undefined,
  examPayload: OnlineExamPayload
): Promise<GasSyncResponse> {
  // Always keep local copy as immediate fallback
  saveLocalPublishedExam(examPayload);

  if (!webAppUrl || !webAppUrl.trim()) {
    return {
      success: true,
      message: 'Paket ujian & token tersimpan di browser ini (Mode Lokal tanpa Google Sheets).',
      data: { localOnly: true },
    };
  }

  return await callGasApi(webAppUrl, 'PUBLISH_ONLINE_EXAM', {
    exam: examPayload,
  });
}

/**
 * (b) Validate Token Ujian & fetch sanitized exam structure (NO answer keys)
 */
export async function validateAndFetchOnlineExam(
  webAppUrl: string | undefined,
  examId: string,
  token: string
): Promise<{
  success: boolean;
  message: string;
  exam?: OnlineExamPayload;
}> {
  const cleanToken = token.trim().toUpperCase();
  if (!cleanToken) {
    return {
      success: false,
      message: 'Token Ujian wajib diisi.',
    };
  }

  if (webAppUrl && webAppUrl.trim()) {
    const res = await callGasApi(webAppUrl, 'GET_ONLINE_EXAM', {
      examId: examId.trim(),
      token: cleanToken,
    });
    if (!res.success) {
      return {
        success: false,
        message: res.message || 'Token Ujian tidak valid.',
      };
    }
    const exam = res.data?.exam as OnlineExamPayload | undefined;
    if (!exam || !Array.isArray(exam.questions)) {
      return {
        success: false,
        message: 'Struktur soal tidak valid dari server Google Sheets.',
      };
    }
    return {
      success: true,
      message: res.message || 'Token terverifikasi.',
      exam,
    };
  }

  return getLocalPublishedExamIfTokenValid(examId, cleanToken);
}

/**
 * (c) Submit student's online answers + tabSwitchCount to GAS sheet 'Jawaban_Online'
 */
export async function submitOnlineExamAnswer(
  webAppUrl: string | undefined,
  payload: {
    examId: string;
    token: string;
    studentName: string;
    studentClass: string;
    attendanceNumber: string;
    answers: Record<string, any>;
    tabSwitchCount: number;
  }
): Promise<GasSyncResponse> {
  const timestamp = new Date().toISOString();
  const record = {
    timestamp,
    examId: payload.examId.trim(),
    token: payload.token.trim().toUpperCase(),
    studentName: payload.studentName.trim(),
    studentClass: payload.studentClass.trim(),
    attendanceNumber: payload.attendanceNumber.trim(),
    answers: payload.answers,
    tabSwitchCount: Math.max(0, Number(payload.tabSwitchCount || 0)),
  };

  if (webAppUrl && webAppUrl.trim()) {
    const res = await callGasApi(webAppUrl, 'SUBMIT_ONLINE_ANSWER', record);
    if (res.success) {
      saveLocalOnlineSubmission(record);
    }
    return res;
  }

  saveLocalOnlineSubmission(record);
  return {
    success: true,
    message: 'Jawaban tersimpan di penyimpanan lokal browser (Mode Demo Lokal).',
    timestamp,
  };
}

/**
 * (d) Pull student submissions from GAS sheet 'Jawaban_Online'
 */
export async function pullOnlineAnswersFromGas(
  webAppUrl: string | undefined,
  examId?: string,
  questions?: QuestionItem[]
): Promise<{
  success: boolean;
  message: string;
  students?: StudentSubmission[];
}> {
  if (!webAppUrl || !webAppUrl.trim()) {
    const localSubs = getLocalOnlineSubmissions(examId, questions);
    return {
      success: true,
      message: `Ditemukan ${localSubs.length} jawaban ujian online lokal.`,
      students: localSubs,
    };
  }

  const res = await callGasApi(
    webAppUrl,
    'GET_ONLINE_ANSWERS',
    examId ? { examId: examId.trim() } : {}
  );

  if (!res.success) {
    return {
      success: false,
      message: res.message || 'Gagal mengambil jawaban dari sheet Jawaban_Online.',
    };
  }

  const rawList = res.data?.submissions || [];
  const mapped: StudentSubmission[] = rawList.map((row: any, idx: number) => {
    const absen = String(row.attendanceNumber || row.noAbsen || '').trim();
    const kelas = String(row.studentClass || row.kelas || '').trim();
    return {
      id: row.id || `online_gas_${Date.now()}_${idx}`,
      nisn: absen || `ABS-${idx + 1}`,
      name: String(row.studentName || row.nama || `Siswa #${idx + 1}`).trim(),
      studentClass: kelas,
      attendanceNumber: absen,
      examId: String(row.examId || ''),
      submittedAt: String(row.timestamp || ''),
      tabSwitchCount: Math.max(0, Number(row.tabSwitchCount ?? row.jumlahPindahTab ?? 0)),
      answers: normalizeOnlineAnswers(row.answers ?? row.jsonJawaban, questions),
    };
  });

  return {
    success: true,
    message:
      res.message ||
      `Berhasil menarik ${mapped.length} jawaban siswa dari sheet "Jawaban_Online".`,
    students: mapped,
  };
}

/**
 * Clean & Production-Ready Google Apps Script (Code.gs) Source Code for Teachers
 * Dapat langsung di-copy dan di-paste ke Google Sheets > Extensions > Apps Script
 */
export const GAS_SCRIPT_TEMPLATE = `/**
 * ============================================================================
 * SMARTGRADER AI ENGINE - BACKEND GOOGLE APPS SCRIPT (GAS)
 * ============================================================================
 * Skrip ini bertindak sebagai backend cloud terintegrasi untuk aplikasi SmartGrader.
 * Menghubungkan Google Spreadsheet sekolah secara dua arah:
 * 1. Menerima rekap nilai hasil koreksi (otomatis dibuatkan sheet 'Rekap_Nilai')
 * 2. Menyediakan data siswa & jawaban (sheet 'Data_Siswa')
 * 3. Menyimpan & mengambil bank soal & kunci jawaban (sheet 'Kunci_Soal')
 * 4. Mengelola Ujian Online Siswa via Link & Token (sheet 'Ujian_Aktif' & 'Jawaban_Online')
 * 
 * CARA MEMASANG:
 * 1. Buka Google Spreadsheet baru di Google Drive Anda.
 * 2. Klik menu 'Ekstensi' (Extensions) > 'Apps Script'.
 * 3. Hapus kode default, lalu tempel (Paste) seluruh kode ini.
 * 4. Klik tombol Simpan (ikon disket).
 * 5. Klik 'Terapkan' (Deploy) > 'Penerapan baru' (New deployment).
 * 6. Pilih jenis: 'Aplikasi web' (Web app).
 * 7. Set 'Jalankan sebagai': 'Saya' (Me).
 * 8. Set 'Siapa yang memiliki akses': 'Siapa saja' (Anyone) -> WAJIB agar aplikasi bisa sync.
 * 9. Klik 'Terapkan' (Deploy), berikan izin akses Google, lalu salin URL Aplikasi Web (.exec).
 * 10. Tempelkan URL tersebut ke aplikasi SmartGrader!
 * ============================================================================
 */

function doGet(e) {
  var action = (e && e.parameter && e.parameter.action) ? e.parameter.action : 'PING';
  return handleAction(action, e ? e.parameter : {});
}

function doPost(e) {
  try {
    var contents = e.postData.contents;
    var data = JSON.parse(contents);
    var action = data.action || 'PING';
    var payload = data.payload || data;
    return handleAction(action, payload);
  } catch (err) {
    return createJsonResponse({
      success: false,
      message: 'Error memproses permintaan POST: ' + err.toString()
    });
  }
}

function handleAction(action, payload) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();

  switch (action) {
    case 'PING':
      return createJsonResponse({
        success: true,
        message: 'Koneksi ke Google Apps Script berhasil aktif!',
        data: {
          spreadsheetName: ss.getName(),
          spreadsheetId: ss.getId(),
          sheets: ss.getSheets().map(function(s) { return s.getName(); }),
          timestamp: new Date().toISOString()
        }
      });

    case 'SAVE_RESULTS':
      return saveGradingResults(ss, payload);

    case 'GET_STUDENTS':
      return getStudentsFromSheet(ss);

    case 'SAVE_STUDENTS':
      return saveStudentsToSheet(ss, payload);

    case 'SAVE_QUESTIONS':
      return saveQuestionsToSheet(ss, payload);

    case 'GET_QUESTIONS':
      return getQuestionsFromSheet(ss);

    case 'PUBLISH_ONLINE_EXAM':
      return publishOnlineExam(ss, payload);

    case 'GET_ONLINE_EXAM':
      return getOnlineExam(ss, payload);

    case 'SUBMIT_ONLINE_ANSWER':
      return submitOnlineAnswer(ss, payload);

    case 'GET_ONLINE_ANSWERS':
      return getOnlineAnswers(ss, payload);

    default:
      return createJsonResponse({
        success: false,
        message: 'Aksi "' + action + '" tidak dikenali.'
      });
  }
}

/**
 * 1. SIMPAN HASIL REKAPITULASI NILAI KE SHEET 'Rekap_Nilai'
 */
function saveGradingResults(ss, payload) {
  var meta = payload.meta || {};
  var questions = payload.questions || [];
  var results = payload.results || [];

  var sheetName = 'Rekap_Nilai';
  var sheet = ss.getSheetByName(sheetName);
  if (!sheet) {
    sheet = ss.insertSheet(sheetName);
  } else {
    sheet.clear();
  }

  // Format Judul & Kop Laporan
  sheet.getRange('A1').setValue('REKAPITULASI HASIL ASESMEN PEMBELAJARAN');
  sheet.getRange('A1:J1').merge().setFontWeight('bold').setFontSize(14).setHorizontalAlignment('center');

  sheet.getRange('A2').setValue(meta.schoolName || 'SD Negeri Gentan');
  sheet.getRange('A2:J2').merge().setFontWeight('bold').setFontSize(11).setHorizontalAlignment('center');

  var infoRow = 'Mata Pelajaran: ' + (meta.subject || '-') + ' | Kelas: ' + (meta.gradeClass || '-') + ' | KKM: ' + (meta.kkm || 75) + ' | Guru: ' + (meta.teacherName || '-');
  sheet.getRange('A3').setValue(infoRow);
  sheet.getRange('A3:J3').merge().setFontStyle('italic').setFontSize(10).setHorizontalAlignment('center');

  // Header Kolom
  var headers = ['No', 'NISN', 'Nama Siswa'];
  questions.forEach(function(q) {
    headers.push('Q' + q.number + ' (' + (q.type ? q.type.toUpperCase() : 'SOAL') + ')');
  });
  headers.push('Total Skor', 'Nilai Akhir', 'Status KKM', 'Program Tindak Lanjut', 'Catatan Guru');

  sheet.getRange(5, 1, 1, headers.length).setValues([headers]);
  var headerRange = sheet.getRange(5, 1, 1, headers.length);
  headerRange.setBackground('#1e40af')
             .setFontColor('#ffffff')
             .setFontWeight('bold')
             .setHorizontalAlignment('center');

  // Isi Data Siswa
  var rows = [];
  results.forEach(function(r, idx) {
    var row = [
      idx + 1,
      "'" + r.nisn, // tanda petik agar NISN tidak dianggap angka eksponensial
      r.studentName
    ];

    // Nilai per nomor soal
    questions.forEach(function(q) {
      var qDetail = r.questionScores ? r.questionScores[q.id] : null;
      row.push(qDetail ? qDetail.score : 0);
    });

    row.push(
      r.totalScore,
      r.percentageScore,
      r.status,
      r.followUpProgram || '-',
      r.personalFeedback || '-'
    );

    rows.push(row);
  });

  if (rows.length > 0) {
    var dataRange = sheet.getRange(6, 1, rows.length, headers.length);
    dataRange.setValues(rows);
    dataRange.setBorder(true, true, true, true, true, true);

    // Pewarnaan Status KKM
    for (var i = 0; i < rows.length; i++) {
      var statusColIndex = headers.indexOf('Status KKM') + 1;
      var statusCell = sheet.getRange(6 + i, statusColIndex);
      var val = rows[i][statusColIndex - 1];
      if (val === 'Tuntas') {
        statusCell.setBackground('#dcfce7').setFontColor('#166534').setFontWeight('bold');
      } else {
        statusCell.setBackground('#fee2e2').setFontColor('#991b1b').setFontWeight('bold');
      }
    }
  }

  sheet.autoResizeColumns(1, headers.length);

  return createJsonResponse({
    success: true,
    message: 'Berhasil menyimpan ' + results.length + ' hasil siswa ke sheet "' + sheetName + '"!',
    data: {
      rowCount: results.length,
      sheetName: sheetName
    }
  });
}

/**
 * 2. AMBIL DAFTAR SISWA & RESPON DARI SHEET 'Data_Siswa'
 */
function getStudentsFromSheet(ss) {
  var sheetName = 'Data_Siswa';
  var sheet = ss.getSheetByName(sheetName);
  
  // Jika sheet belum ada, buatkan template otomatis
  if (!sheet) {
    sheet = ss.insertSheet(sheetName);
    var sampleHeaders = ['No', 'NISN', 'Nama Siswa', 'Soal 1', 'Soal 2', 'Soal 3', 'Soal 4', 'Soal 5'];
    sheet.getRange(1, 1, 1, sampleHeaders.length).setValues([sampleHeaders]);
    sheet.getRange(1, 1, 1, sampleHeaders.length).setBackground('#2563eb').setFontColor('#ffffff').setFontWeight('bold');

    var sampleRows = [
      [1, "'0081234501", "Ahmad Fauzi", "A", "B", "A, C", "0,5", "fotosintesis"],
      [2, "'0081234502", "Bernadetta Larasati", "A", "C", "A, D", "1/2", "fotosintesa"],
      [3, "'0081234503", "Cahyo Wibowo", "B", "B", "A, B", "0.5", "fotosintesis"]
    ];
    sheet.getRange(2, 1, sampleRows.length, sampleHeaders.length).setValues(sampleRows);
    sheet.autoResizeColumns(1, sampleHeaders.length);
  }

  var data = sheet.getDataRange().getValues();
  if (data.length <= 1) {
    return createJsonResponse({
      success: true,
      message: 'Sheet "Data_Siswa" kosong (hanya header).',
      data: { students: [] }
    });
  }

  var headers = data[0];
  var students = [];

  for (var r = 1; r < data.length; r++) {
    var row = data[r];
    if (!row[1] && !row[2]) continue; // Lewati baris kosong

    var nisn = String(row[1] || '').trim();
    var name = String(row[2] || 'Siswa ' + r).trim();
    var answers = {};

    // Kolom jawaban mulai indeks 3 dst
    for (var c = 3; c < row.length; c++) {
      var headerText = String(headers[c] || 'Soal_' + (c - 2)).trim();
      var numMatch = headerText.match(/\\d+/);
      var qNumber = numMatch ? numMatch[0] : String(c - 2);
      answers['q_' + qNumber] = String(row[c] !== undefined ? row[c] : '');
    }

    students.push({
      id: 'gas_' + r,
      nisn: nisn,
      name: name,
      answers: answers
    });
  }

  return createJsonResponse({
    success: true,
    message: 'Berhasil membaca ' + students.length + ' data siswa dari sheet "' + sheetName + '".',
    data: {
      students: students,
      count: students.length
    }
  });
}

/**
 * 3. SIMPAN DAFTAR SISWA KE SHEET 'Data_Siswa'
 */
function saveStudentsToSheet(ss, payload) {
  var students = payload.students || [];
  var questions = payload.questions || [];
  var sheetName = 'Data_Siswa';

  var sheet = ss.getSheetByName(sheetName);
  if (!sheet) {
    sheet = ss.insertSheet(sheetName);
  } else {
    sheet.clear();
  }

  var headers = ['No', 'NISN', 'Nama Siswa'];
  questions.forEach(function(q) {
    headers.push('Soal ' + q.number + ' (' + (q.type ? q.type.toUpperCase() : 'PG') + ')');
  });

  sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
  sheet.getRange(1, 1, 1, headers.length).setBackground('#2563eb').setFontColor('#ffffff').setFontWeight('bold');

  var rows = [];
  students.forEach(function(s, idx) {
    var row = [
      idx + 1,
      "'" + s.nisn,
      s.name
    ];
    questions.forEach(function(q) {
      row.push(s.answers ? (s.answers[q.id] || s.answers[String(q.number)] || '') : '');
    });
    rows.push(row);
  });

  if (rows.length > 0) {
    sheet.getRange(2, 1, rows.length, headers.length).setValues(rows);
  }

  sheet.autoResizeColumns(1, headers.length);

  return createJsonResponse({
    success: true,
    message: 'Berhasil menyimpan ' + students.length + ' siswa ke sheet "' + sheetName + '".'
  });
}

/**
 * 4. SIMPAN KUNCI SOAL KE SHEET 'Kunci_Soal'
 */
function saveQuestionsToSheet(ss, payload) {
  var questions = payload.questions || [];
  var sheetName = 'Kunci_Soal';

  var sheet = ss.getSheetByName(sheetName);
  if (!sheet) {
    sheet = ss.insertSheet(sheetName);
  } else {
    sheet.clear();
  }

  var headers = ['No', 'Bentuk Soal', 'Bobot Poin', 'Kunci Jawaban', 'Pertanyaan / Teks Soal'];
  sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
  sheet.getRange(1, 1, 1, headers.length).setBackground('#059669').setFontColor('#ffffff').setFontWeight('bold');

  var rows = [];
  questions.forEach(function(q) {
    var keyDisplay = '-';
    if (q.type === 'pg') keyDisplay = q.correctOption || 'A';
    else if (q.type === 'pgk') keyDisplay = (q.pgkOptions || []).filter(function(o){ return o.isCorrect; }).map(function(o){ return o.id; }).join(', ');
    else if (q.type === 'bs') keyDisplay = (q.bsStatements || []).map(function(s){ return s.correctAnswer ? 'B' : 'S'; }).join(', ');
    else if (q.type === 'isian') keyDisplay = (q.acceptableAnswers || []).join(', ');
    else if (q.type === 'hitungan') keyDisplay = q.mathFinalAnswer || q.mathFormula || '-';
    else if (q.type === 'esai') keyDisplay = q.modelAnswer || 'Rubrik Analitis';

    rows.push([
      q.number,
      (q.type || '').toUpperCase(),
      q.weight,
      keyDisplay,
      q.prompt || '-'
    ]);
  });

  if (rows.length > 0) {
    sheet.getRange(2, 1, rows.length, headers.length).setValues(rows);
  }

  sheet.autoResizeColumns(1, headers.length);

  return createJsonResponse({
    success: true,
    message: 'Berhasil mengekspor ' + questions.length + ' butir soal ke sheet "' + sheetName + '".'
  });
}

/**
 * 5. AMBIL KUNCI SOAL DARI SHEET 'Kunci_Soal'
 */
function getQuestionsFromSheet(ss) {
  var sheetName = 'Kunci_Soal';
  var sheet = ss.getSheetByName(sheetName);
  if (!sheet) {
    return createJsonResponse({
      success: false,
      message: 'Sheet "' + sheetName + '" belum dibuat. Silakan ekspor soal terlebih dahulu.'
    });
  }

  var data = sheet.getDataRange().getValues();
  if (data.length <= 1) {
    return createJsonResponse({
      success: true,
      message: 'Sheet "' + sheetName + '" kosong.',
      data: { questions: [] }
    });
  }

  var list = [];
  for (var r = 1; r < data.length; r++) {
    var row = data[r];
    var num = parseInt(row[0]) || r;
    var type = String(row[1] || 'PG').toLowerCase();
    var weight = parseFloat(row[2]) || 10;
    var key = String(row[3] || '');
    var prompt = String(row[4] || 'Soal No. ' + num);

    list.push({
      id: 'q_' + num,
      number: num,
      type: type,
      weight: weight,
      prompt: prompt,
      correctOption: type === 'pg' ? key.toUpperCase() : undefined,
      acceptableAnswers: type === 'isian' ? key.split(',').map(function(s){ return s.trim(); }) : undefined
    });
  }

  return createJsonResponse({
    success: true,
    message: 'Berhasil membaca ' + list.length + ' soal dari sheet "' + sheetName + '".',
    data: { questions: list }
  });
}

/**
 * 6. PUBLIKASIKAN STRUKTUR SOAL & TOKEN UJIAN ONLINE KE SHEET 'Ujian_Aktif'
 * Catatan keamanan: Struktur soal yang disimpan TIDAK mengandung kunci jawaban.
 */
function publishOnlineExam(ss, payload) {
  var exam = payload.exam || {};
  var examId = String(exam.examId || 'UJIAN-AKTIF').trim();
  var token = String(exam.token || '').trim().toUpperCase();

  if (!token) {
    return createJsonResponse({
      success: false,
      message: 'Token Ujian tidak boleh kosong.'
    });
  }

  // Sanitasi tambahan di sisi server GAS agar kunci jawaban tidak pernah tersimpan di Ujian_Aktif
  var cleanQuestions = (exam.questions || []).map(function(q) {
    var item = {
      id: q.id,
      number: q.number,
      type: q.type,
      prompt: q.prompt,
      weight: q.weight
    };
    if (q.options) item.options = q.options;
    if (q.pgkOptions) {
      item.pgkOptions = q.pgkOptions.map(function(o) {
        return { id: o.id, label: o.label };
      });
    }
    if (q.bsStatements) {
      item.bsStatements = q.bsStatements.map(function(s) {
        return { id: s.id, statement: s.statement };
      });
    }
    if (q.isMathEquivalent) item.isMathEquivalent = true;
    return item;
  });

  var cleanExam = {
    examId: examId,
    token: token,
    title: exam.title || 'Asesmen Digital Siswa',
    subject: exam.subject || '-',
    gradeClass: exam.gradeClass || '-',
    teacherName: exam.teacherName || '-',
    schoolName: exam.schoolName || '-',
    semester: exam.semester || '-',
    academicYear: exam.academicYear || '-',
    kkm: exam.kkm || 75,
    publishedAt: exam.publishedAt || new Date().toISOString(),
    questions: cleanQuestions
  };

  var sheetName = 'Ujian_Aktif';
  var sheet = ss.getSheetByName(sheetName);
  var headers = ['ExamID', 'Token', 'Judul_Ujian', 'Mata_Pelajaran', 'Kelas', 'Guru', 'Sekolah', 'Published_At', 'JSON_Struktur_Soal'];

  if (!sheet) {
    sheet = ss.insertSheet(sheetName);
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
    sheet.getRange(1, 1, 1, headers.length).setBackground('#4338ca').setFontColor('#ffffff').setFontWeight('bold');
  } else if (sheet.getLastRow() === 0) {
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
    sheet.getRange(1, 1, 1, headers.length).setBackground('#4338ca').setFontColor('#ffffff').setFontWeight('bold');
  }

  var rowValues = [
    examId,
    token,
    cleanExam.title,
    cleanExam.subject,
    cleanExam.gradeClass,
    cleanExam.teacherName,
    cleanExam.schoolName,
    cleanExam.publishedAt,
    JSON.stringify(cleanExam)
  ];

  // Perbarui baris jika ExamID sudah ada, atau tambah baris baru
  var data = sheet.getDataRange().getValues();
  var targetRow = -1;
  for (var r = 1; r < data.length; r++) {
    if (String(data[r][0]).trim() === examId) {
      targetRow = r + 1;
      break;
    }
  }

  if (targetRow > 0) {
    sheet.getRange(targetRow, 1, 1, headers.length).setValues([rowValues]);
  } else {
    sheet.appendRow(rowValues);
  }

  return createJsonResponse({
    success: true,
    message: 'Ujian "' + examId + '" dengan Token "' + token + '" berhasil dipublikasikan ke sheet "' + sheetName + '".',
    data: {
      examId: examId,
      token: token,
      questionCount: cleanQuestions.length
    }
  });
}

/**
 * 7. VALIDASI TOKEN & AMBIL STRUKTUR SOAL UJIAN DARI SHEET 'Ujian_Aktif'
 */
function getOnlineExam(ss, payload) {
  var sheetName = 'Ujian_Aktif';
  var sheet = ss.getSheetByName(sheetName);
  if (!sheet || sheet.getLastRow() <= 1) {
    return createJsonResponse({
      success: false,
      message: 'Belum ada ujian online yang dipublikasikan oleh guru.'
    });
  }

  var reqExamId = String(payload.examId || '').trim();
  var reqToken = String(payload.token || '').trim().toUpperCase();

  if (!reqToken) {
    return createJsonResponse({
      success: false,
      message: 'Token Ujian wajib dimasukkan.'
    });
  }

  var data = sheet.getDataRange().getValues();
  var matchedRow = null;

  for (var r = 1; r < data.length; r++) {
    var rowExamId = String(data[r][0] || '').trim();
    if (!reqExamId || rowExamId === reqExamId) {
      matchedRow = data[r];
      if (reqExamId && rowExamId === reqExamId) break;
    }
  }

  if (!matchedRow) {
    return createJsonResponse({
      success: false,
      message: 'ID Ujian "' + reqExamId + '" tidak ditemukan.'
    });
  }

  var actualToken = String(matchedRow[1] || '').trim().toUpperCase();
  if (reqToken !== actualToken) {
    return createJsonResponse({
      success: false,
      message: 'Token Ujian tidak sesuai! Pastikan huruf kapital/angka benar.'
    });
  }

  var examJsonStr = String(matchedRow[8] || '{}');
  var examObj = JSON.parse(examJsonStr);

  return createJsonResponse({
    success: true,
    message: 'Token valid. Memuat lembar jawaban ujian.',
    data: {
      exam: examObj
    }
  });
}

/**
 * 8. SIMPAN JAWABAN DIGITAL SISWA KE SHEET 'Jawaban_Online'
 * Kolom: Timestamp | ExamID | Nama | Kelas | No_Absen | JSON_Jawaban | Jumlah_Pindah_Tab
 */
function submitOnlineAnswer(ss, payload) {
  var examId = String(payload.examId || '').trim();
  var token = String(payload.token || '').trim().toUpperCase();
  var studentName = String(payload.studentName || '').trim();
  var studentClass = String(payload.studentClass || '').trim();
  var attendanceNumber = String(payload.attendanceNumber || '').trim();
  var answers = payload.answers || {};
  var tabSwitchCount = Number(payload.tabSwitchCount || 0);
  var timestamp = payload.timestamp || new Date().toISOString();

  if (!studentName) {
    return createJsonResponse({
      success: false,
      message: 'Nama lengkap siswa wajib diisi.'
    });
  }

  // Verifikasi ulang token terhadap sheet Ujian_Aktif jika ada
  var activeSheet = ss.getSheetByName('Ujian_Aktif');
  if (activeSheet && activeSheet.getLastRow() > 1) {
    var activeData = activeSheet.getDataRange().getValues();
    var tokenValid = false;
    for (var i = 1; i < activeData.length; i++) {
      var rExamId = String(activeData[i][0] || '').trim();
      var rToken = String(activeData[i][1] || '').trim().toUpperCase();
      if ((!examId || rExamId === examId) && rToken === token) {
        tokenValid = true;
        break;
      }
    }
    if (!tokenValid) {
      return createJsonResponse({
        success: false,
        message: 'Token Ujian tidak valid atau sesi ujian telah berubah. Hubungi guru pengawas.'
      });
    }
  }

  var sheetName = 'Jawaban_Online';
  var sheet = ss.getSheetByName(sheetName);
  var headers = ['Timestamp', 'ExamID', 'Nama', 'Kelas', 'No_Absen', 'JSON_Jawaban', 'Jumlah_Pindah_Tab'];

  if (!sheet) {
    sheet = ss.insertSheet(sheetName);
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
    sheet.getRange(1, 1, 1, headers.length).setBackground('#0f766e').setFontColor('#ffffff').setFontWeight('bold');
  } else if (sheet.getLastRow() === 0) {
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
    sheet.getRange(1, 1, 1, headers.length).setBackground('#0f766e').setFontColor('#ffffff').setFontWeight('bold');
  }

  sheet.appendRow([
    timestamp,
    examId,
    studentName,
    studentClass,
    "'" + attendanceNumber,
    JSON.stringify(answers),
    tabSwitchCount
  ]);

  return createJsonResponse({
    success: true,
    message: 'Jawaban atas nama "' + studentName + '" berhasil dikumpulkan!',
    timestamp: timestamp
  });
}

/**
 * 9. TARIK SEMUA JAWABAN DIGITAL SISWA DARI SHEET 'Jawaban_Online'
 */
function getOnlineAnswers(ss, payload) {
  var sheetName = 'Jawaban_Online';
  var sheet = ss.getSheetByName(sheetName);
  if (!sheet || sheet.getLastRow() <= 1) {
    return createJsonResponse({
      success: true,
      message: 'Belum ada jawaban siswa di sheet "' + sheetName + '".',
      data: { submissions: [] }
    });
  }

  var filterExamId = payload && payload.examId ? String(payload.examId).trim() : '';
  var data = sheet.getDataRange().getValues();
  var submissions = [];

  for (var r = 1; r < data.length; r++) {
    var row = data[r];
    var rowTimestamp = String(row[0] || '');
    var rowExamId = String(row[1] || '').trim();
    var rowNama = String(row[2] || '').trim();
    var rowKelas = String(row[3] || '').trim();
    var rowAbsen = String(row[4] || '').replace(/^'/, '').trim();
    var rowJsonStr = String(row[5] || '{}');
    var rowTabCount = Number(row[6] || 0);

    if (!rowNama) continue;
    if (filterExamId && rowExamId && rowExamId !== filterExamId) continue;

    var parsedAnswers = {};
    try {
      parsedAnswers = JSON.parse(rowJsonStr);
    } catch (e) {
      parsedAnswers = {};
    }

    submissions.push({
      id: 'online_gas_' + r,
      timestamp: rowTimestamp,
      examId: rowExamId,
      studentName: rowNama,
      studentClass: rowKelas,
      attendanceNumber: rowAbsen,
      answers: parsedAnswers,
      tabSwitchCount: rowTabCount
    });
  }

  return createJsonResponse({
    success: true,
    message: 'Berhasil menarik ' + submissions.length + ' jawaban siswa dari sheet "' + sheetName + '".',
    data: {
      submissions: submissions,
      count: submissions.length
    }
  });
}

function createJsonResponse(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}
`;
