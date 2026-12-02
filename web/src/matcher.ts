export interface Question {
  remark: string;
  answer: string;
  character?: string;
}

export interface Match {
  question: Question;
  score: number;
  strong: boolean;
}

export const EXPECTED_QUESTION_COUNT = 496;
export const MIN_USEFUL_TEXT_LENGTH = 20;
export const MIN_MATCH_SCORE = 0.40;
export const STRONG_SCORE_THRESHOLD = 0.62;
export const STRONG_MARGIN_THRESHOLD = 0.08;

const SEPARATORS = /[^\p{L}\p{N}]+/gu;

export function normalizeText(text: string): string {
  return text.normalize('NFKC').toLowerCase().replace(SEPARATORS, ' ').trim();
}

export function editDistance(a: string, b: string): number {
  let prev = new Int32Array(b.length + 1);
  let curr = new Int32Array(b.length + 1);
  for (let j = 0; j <= b.length; j++) {
    prev[j] = j;
  }

  for (let i = 1; i <= a.length; i++) {
    curr[0] = i;
    const ca = a.charCodeAt(i - 1);
    for (let j = 1; j <= b.length; j++) {
      const cost = ca === b.charCodeAt(j - 1) ? 0 : 1;
      const del = prev[j] + 1;
      const ins = curr[j - 1] + 1;
      const sub = prev[j - 1] + cost;
      curr[j] = del < ins ? (del < sub ? del : sub) : (ins < sub ? ins : sub);
    }
    const tmp = prev;
    prev = curr;
    curr = tmp;
  }

  return prev[b.length];
}

export function validateQuestions(questions: Question[]): void {
  if (!Array.isArray(questions) || questions.length !== EXPECTED_QUESTION_COUNT) {
    throw new Error(`Expected ${EXPECTED_QUESTION_COUNT} questions, got ${Array.isArray(questions) ? questions.length : typeof questions}`);
  }
  const seen = new Set<string>();
  for (const q of questions) {
    if (!q.remark || !q.remark.trim() || !q.answer || !q.answer.trim()) {
      throw new Error('Question contains blank remark or answer');
    }
    seen.add(q.remark);
  }
  if (seen.size !== EXPECTED_QUESTION_COUNT) {
    throw new Error(`Expected ${EXPECTED_QUESTION_COUNT} unique remarks, got ${seen.size}`);
  }
}

export class QuestionMatcher {
  private readonly candidates: Array<{ question: Question; normalizedRemark: string }>;

  constructor(questions: Question[]) {
    this.candidates = questions.map((question) => ({
      question,
      normalizedRemark: normalizeText(question.remark),
    }));
  }

  match(rawText: string): Match | null {
    const normalized = normalizeText(rawText);
    if (normalized.length < MIN_USEFUL_TEXT_LENGTH) {
      return null;
    }

    let bestQuestion: Question | null = null;
    let bestScore = -1.0;
    let secondScore = 0.0;

    for (const { question, normalizedRemark } of this.candidates) {
      const maxLen = Math.max(normalized.length, normalizedRemark.length);
      const score = maxLen === 0 ? 1.0 : 1.0 - editDistance(normalized, normalizedRemark) / maxLen;

      if (score > bestScore) {
        secondScore = Math.max(bestScore, 0.0);
        bestScore = score;
        bestQuestion = question;
      } else if (score > secondScore) {
        secondScore = score;
      }
    }

    if (!bestQuestion || bestScore < MIN_MATCH_SCORE) {
      return null;
    }

    const strong =
      bestScore >= STRONG_SCORE_THRESHOLD &&
      bestScore - secondScore >= STRONG_MARGIN_THRESHOLD;

    return {
      question: bestQuestion,
      score: bestScore,
      strong,
    };
  }

  /**
   * Lightweight substring/fuzzy search for the manual text-search fallback.
   */
  search(query: string, limit = 8): Question[] {
    const normalized = normalizeText(query);
    if (normalized.length < 2) {
      return [];
    }

    const tokens = normalized.split(' ').filter(Boolean);
    const scored: Array<{ question: Question; rank: number }> = [];

    for (const { question, normalizedRemark } of this.candidates) {
      if (normalizedRemark.includes(normalized)) {
        scored.push({ question, rank: 2 + normalized.length / normalizedRemark.length });
      } else if (tokens.every((t) => normalizedRemark.includes(t))) {
        scored.push({ question, rank: 1 + normalized.length / normalizedRemark.length });
      }
    }

    scored.sort((a, b) => b.rank - a.rank);
    return scored.slice(0, limit).map((item) => item.question);
  }
}
