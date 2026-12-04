import { SchoolAssessmentMeta, QuestionItem, StudentSubmission } from '../types/grader';
import { DEFAULT_SCHOOL_META } from '../data/sampleAssessment';

const META_KEY = 'smartgrader_draft_meta_v1';
const QUESTIONS_KEY = 'smartgrader_draft_questions_v1';
const SUBMISSIONS_KEY = 'smartgrader_draft_submissions_v1';

export function loadDraftMeta(): SchoolAssessmentMeta {
  try {
    if (typeof localStorage === 'undefined') return DEFAULT_SCHOOL_META;
    const raw = localStorage.getItem(META_KEY);
    if (!raw) return DEFAULT_SCHOOL_META;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') {
      return { ...DEFAULT_SCHOOL_META, ...parsed };
    }
  } catch {
    // ignore corrupt draft
  }
  return DEFAULT_SCHOOL_META;
}

export function saveDraftMeta(meta: SchoolAssessmentMeta): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(META_KEY, JSON.stringify(meta));
  } catch {
    // Fallback if huge inline schoolLogoUrl causes QuotaExceededError
    try {
      const { schoolLogoUrl: _logo, ...compactMeta } = meta;
      localStorage.setItem(META_KEY, JSON.stringify(compactMeta));
    } catch {
      // ignore storage quota errors
    }
  }
}

export function loadDraftQuestions(): QuestionItem[] {
  try {
    if (typeof localStorage === 'undefined') return [];
    const raw = localStorage.getItem(QUESTIONS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveDraftQuestions(questions: QuestionItem[]): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(QUESTIONS_KEY, JSON.stringify(questions));
  } catch {
    // ignore storage errors
  }
}

export function loadDraftSubmissions(): StudentSubmission[] {
  try {
    if (typeof localStorage === 'undefined') return [];
    const raw = localStorage.getItem(SUBMISSIONS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveDraftSubmissions(submissions: StudentSubmission[]): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(SUBMISSIONS_KEY, JSON.stringify(submissions));
  } catch {
    // ignore storage errors
  }
}
