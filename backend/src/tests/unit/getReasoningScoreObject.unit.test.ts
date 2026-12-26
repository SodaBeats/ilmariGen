import {
  buildGradingSystemPrompt,
  getGradingConfigForType,
  getReasoningScoreObject,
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

    const config = getGradingConfigForType('short-answer');
    expect(config.model).toBe('backup-model');
    expect(config.instructions).toContain('## short-answer');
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
    const config = getGradingConfigForType('short-answer');
    expect(config.model).toBeUndefined();
    expect(config.instructions).toContain('## short-answer');
  });

  it('keeps the default model for every other type regardless of backup', () => {
    process.env.AI_BACKUP_MODEL = 'backup-model';
    process.env.AI_MODEL = 'primary-model';

    for (const type of [
      'general-open-ended-objective',
      'code-explain-open-ended-objective',
      'code-output-predict-open-ended-objective',
    ]) {
      const config = getGradingConfigForType(type);
      expect(config.model).toBeUndefined();
      expect(config.instructions).toContain(`## ${type}`);
    }
  });

  it('returns a distinct non-empty block per reasoning type', () => {
    const blocks = [
      'short-answer',
      'general-open-ended-objective',
      'code-explain-open-ended-objective',
      'code-output-predict-open-ended-objective',
    ].map((type) => getGradingConfigForType(type).instructions);

    for (const block of blocks) {
      expect(block).toBeTruthy();
    }
    expect(new Set(blocks).size).toBe(blocks.length);
  });

  it('returns no instructions for non-reasoning or unknown types', () => {
    for (const type of ['multiple-choice', 'true-false', 'bogus-type']) {
      expect(getGradingConfigForType(type)).toEqual({
        model: undefined,
        instructions: '',
      });
    }
  });
});

describe('buildGradingSystemPrompt', () => {
  it('returns the shared prompt unchanged with no instructions', () => {
    const prompt = buildGradingSystemPrompt();

    expect(prompt).toBe(buildGradingSystemPrompt(''));
    expect(prompt).toBe(buildGradingSystemPrompt(undefined));
    expect(prompt).not.toContain('# TYPE-SPECIFIC INSTRUCTIONS');
    for (const section of [
      '# ROLE',
      '# SECURITY',
      '# GRADING RULES',
      '# SCORING',
      '# REMARKS',
      '# OUTPUT FORMAT',
      '# SAMPLE OUTPUT',
    ]) {
      expect(prompt).toContain(section);
    }
  });

  it('treats whitespace-only instructions as no instructions', () => {
    expect(buildGradingSystemPrompt('   ')).toBe(buildGradingSystemPrompt());
  });

  it('inserts the given block before # SCORING', () => {
    const block = '## custom-type\n        - Custom rule.';
    const prompt = buildGradingSystemPrompt(block);

    expect(prompt).toContain('# TYPE-SPECIFIC INSTRUCTIONS');
    expect(prompt).toContain(block);
    expect(prompt.indexOf('# TYPE-SPECIFIC INSTRUCTIONS')).toBeLessThan(
      prompt.indexOf('# SCORING'),
    );
    expect(prompt.indexOf(block)).toBeLessThan(prompt.indexOf('# SCORING'));
    // Shared sections after the insertion point survive intact.
    expect(prompt).toContain('Use only these scores: 0, 4, 7, 9, 10.');
  });
});

describe('getReasoningScoreObject homogeneous-type guard', () => {
  it('rejects questions mixed across types', async () => {
    const mixedQuestions: ScoreableQuestion[] = [
      {
        id: 1,
        correctAnswer: 'extends',
        questionType: 'short-answer',
        questionText: 'Name the keyword.',
      },
      {
        id: 2,
        correctAnswer: '2',
        questionType: 'code-output-predict-open-ended-objective',
        questionText: 'What does this print?',
      },
    ];

    await expect(
      getReasoningScoreObject(mixedQuestions, { '1': 'extends', '2': '2' }),
    ).rejects.toThrow(/single type/);
  });
});
