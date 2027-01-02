// Tests for the per-type grading config in gradeReasoning.ts:
// getGradingConfigForType (short-answer model routing +
// per-type prompt appendices). The former score-band grading
// (parseReasoningScores / getReasoningScoreObject /
// buildGradingSystemPrompt) was removed in rubric-grading part 2
// Phase 2; its successor coverage lives in gradeRubric.unit.test.ts.

import { getGradingConfigForType } from '../../services/gradeReasoning.js';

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

