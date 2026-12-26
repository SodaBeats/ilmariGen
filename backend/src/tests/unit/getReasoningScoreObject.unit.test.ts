import {
  getGradingConfigForType,
  parseReasoningScores,
} from '../../services/gradeReasoning.js';
import type { ScoreableQuestion } from '../../services/gradeReasoning.js';
describe('parseReasoningScores', () => {
  const questions: ScoreableQuestion[] = [
    {
      id: 11,
      correctAnswer: 'foo',
      questionType: 'short-answer',
      questionText: 'Q1',
    },
    {
      id: 12,
      correctAnswer: 'bar',
      questionType: 'short-answer',
      questionText: 'Q2',
    },
  ];

  it('accepts valid grading entries with scores and remarks', () => {
    const rawParsed = [
      {
        questionId: '11',
        score: 8,
        remarks: 'Good structure but add one more detail.',
      },
      {
        questionId: '12',
        score: 6,
        remarks: 'You are close; mention the core concept clearly.',
      },
    ];

    expect(parseReasoningScores(rawParsed, questions)).toEqual({
      scores: { '11': 8, '12': 6 },
      remarks: {
        '11': 'Good structure but add one more detail.',
        '12': 'You are close; mention the core concept clearly.',
      },
    });
  });

  it('rejects missing question IDs', () => {
    const rawParsed = [{ questionId: '11', score: 8, remarks: 'Good answer.' }];
    expect(() => parseReasoningScores(rawParsed, questions)).toThrow(
      /invalid (or duplicate )?question IDs/i,
    );
  });

  it('rejects extra question IDs', () => {
    const rawParsed = [
      { questionId: '11', score: 8, remarks: 'Good answer.' },
      { questionId: '12', score: 6, remarks: 'Needs more detail.' },
      { questionId: '13', score: 7, remarks: 'Unexpected question.' },
    ];
    expect(() => parseReasoningScores(rawParsed, questions)).toThrow(
      /invalid (or duplicate )?question IDs/i,
    );
  });

  it('rejects non-integer scores', () => {
    const rawParsed = [
      { questionId: '11', score: 9.5, remarks: 'Almost there.' },
      { questionId: '12', score: 7, remarks: 'Needs improvement.' },
    ];
    expect(() => parseReasoningScores(rawParsed, questions)).toThrow(
      /unexpected format/i,
    );
  });

  it('rejects missing remarks', () => {
    const rawParsed = [
      { questionId: '11', score: 8 },
      { questionId: '12', score: 6, remarks: 'Needs improvement.' },
    ];
    expect(() => parseReasoningScores(rawParsed, questions)).toThrow(
      /unexpected format/i,
    );
  });
});

describe('getGradingConfigForType', () => {
  const ENV_KEYS = ['AI_MODEL', 'AI_BACKUP_MODEL'] as const;
  let savedEnv: Record<string, string | undefined>;

  beforeEach(() => {
    savedEnv = {};
    for (const key of ENV_KEYS) {
      savedEnv[key] = process.env[key];
      delete process.env[key];
    }
  });

  afterEach(() => {
    for (const key of ENV_KEYS) {
      const value = savedEnv[key];
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    }
  });

  it('routes short-answer to AI_BACKUP_MODEL when set', () => {
    process.env.AI_BACKUP_MODEL = 'backup-model';
    process.env.AI_MODEL = 'primary-model';

    expect(getGradingConfigForType('short-answer')).toEqual({
      model: 'backup-model',
      instructions: '',
    });
  });

  it('falls back to AI_MODEL when AI_BACKUP_MODEL is unset', () => {
    process.env.AI_MODEL = 'primary-model';

    expect(getGradingConfigForType('short-answer').model).toBe(
      'primary-model',
    );
  });

  it('falls back to AI_MODEL when AI_BACKUP_MODEL is empty or whitespace', () => {
    process.env.AI_MODEL = 'primary-model';

    process.env.AI_BACKUP_MODEL = '';
    expect(getGradingConfigForType('short-answer').model).toBe(
      'primary-model',
    );

    process.env.AI_BACKUP_MODEL = '   ';
    expect(getGradingConfigForType('short-answer').model).toBe(
      'primary-model',
    );
  });

  it('resolves to undefined when both backup and AI_MODEL are unset', () => {
    expect(getGradingConfigForType('short-answer')).toEqual({
      model: undefined,
      instructions: '',
    });
  });

  it('keeps the default model for every other type regardless of backup', () => {
    process.env.AI_BACKUP_MODEL = 'backup-model';
    process.env.AI_MODEL = 'primary-model';

    for (const type of [
      'general-open-ended-objective',
      'code-explain-open-ended-objective',
      'code-output-predict-open-ended-objective',
      'multiple-choice',
    ]) {
      expect(getGradingConfigForType(type)).toEqual({
        model: undefined,
        instructions: '',
      });
    }
  });
});
