import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  EXPECTED_QUESTION_COUNT,
  QuestionMatcher,
  normalizeText,
  validateQuestions,
  type Question,
} from './matcher';

const __dirname = dirname(fileURLToPath(import.meta.url));

describe('QuestionMatcher', () => {
  const sampleQuestions: Question[] = [
    {
      character: 'Cai',
      remark: "Do you think I'll ever be better with a spear than my dad?",
      answer: 'Nod.',
    },
    {
      character: 'Test',
      remark: 'Will you fly with me?',
      answer: 'Spread your wings.',
    },
  ];

  it('normalizes curly apostrophes, ellipses, newlines, combining accents, and full-width digits', () => {
    expect(normalizeText("I’ll... find\nCafe\u0301 １２３!")).toBe('i ll find café 123');
  });

  it('marks an exact question as strong', () => {
    const matcher = new QuestionMatcher(sampleQuestions);
    const result = matcher.match("Do you think I'll ever be better with a spear than my dad?");
    expect(result).not.toBeNull();
    expect(result!.score).toBeCloseTo(1.0, 6);
    expect(result!.strong).toBe(true);
    expect(result!.question.answer).toBe('Nod.');
  });

  it('matches single-letter OCR error and missing punctuation as strong', () => {
    const matcher = new QuestionMatcher(sampleQuestions);
    const result = matcher.match('Do you think Ill ever be better with a spcar than my dad');
    expect(result).not.toBeNull();
    expect(result!.strong).toBe(true);
    expect(result!.question.answer).toBe('Nod.');
  });

  it('marks a partial substring as weak', () => {
    const matcher = new QuestionMatcher(sampleQuestions);
    const result = matcher.match('be better with a spear than my dad');
    expect(result).not.toBeNull();
    expect(result!.strong).toBe(false);
    expect(result!.question.answer).toBe('Nod.');
  });

  it('rejects inputs shorter than 20 normalized characters', () => {
    const matcher = new QuestionMatcher(sampleQuestions);
    expect(matcher.match('  Hello!!! ')).toBeNull();
    expect(matcher.match('abcdefghijklmnopqrs')).toBeNull();
    expect(matcher.match('?! \n\t')).toBeNull();
  });

  it('accepts exact 20-character normalized boundary', () => {
    const matcher = new QuestionMatcher(sampleQuestions);
    const result = matcher.match('Will you fly with me?');
    expect(result).not.toBeNull();
    expect(result!.score).toBeCloseTo(1.0, 6);
    expect(result!.strong).toBe(true);
  });

  it('rejects unrelated 20-character input', () => {
    const matcher = new QuestionMatcher(sampleQuestions);
    expect(matcher.match('ABCDEFGHIJKLMNOPQRST')).toBeNull();
  });

  it('keeps an exact match weak when runner-up is within the confidence margin', () => {
    const matcher = new QuestionMatcher([
      { remark: "Do you think I'll ever be better with a spear than my dad?", answer: 'Nod.' },
      { remark: "Do you think I'll ever be better with a spear than my mom?", answer: 'Tilt your head.' },
    ]);
    const result = matcher.match("Do you think I'll ever be better with a spear than my dad?");
    expect(result).not.toBeNull();
    expect(result!.score).toBeCloseTo(1.0, 6);
    expect(result!.strong).toBe(false);
  });

  it('returns null for an empty dataset', () => {
    const matcher = new QuestionMatcher([]);
    expect(matcher.match("Do you think I'll ever be better with a spear than my dad?")).toBeNull();
  });

  it('marks tied duplicate candidates as weak', () => {
    const matcher = new QuestionMatcher([
      { remark: "Do you think I'll ever be better with a spear than my dad?", answer: 'Nod.' },
      { remark: "Do you think I'll ever be better with a spear than my dad?", answer: 'Tilt your head.' },
    ]);
    const result = matcher.match("Do you think I'll ever be better with a spear than my dad?");
    expect(result).not.toBeNull();
    expect(result!.strong).toBe(false);
    expect(result!.question.answer).toBe('Nod.');
  });

  it('matches compatibility full-width and combining-accent input to precomposed question', () => {
    const matcher = new QuestionMatcher([
      { remark: 'Let us visit the café 123 together soon!', answer: 'Sing softly.' },
    ]);
    const result = matcher.match('Let us visit the cafe\u0301 １２３ together soon!');
    expect(result).not.toBeNull();
    expect(result!.score).toBeCloseTo(1.0, 6);
    expect(result!.strong).toBe(true);
  });
});

describe('Packaged questions.json dataset', () => {
  it('has 496 unique non-blank remarks and answers', () => {
    const jsonPath = resolve(__dirname, '../../app/src/main/assets/questions.json');
    const questions = JSON.parse(readFileSync(jsonPath, 'utf-8')) as Question[];
    expect(questions.length).toBe(EXPECTED_QUESTION_COUNT);
    expect(() => validateQuestions(questions)).not.toThrow();
  });
});
