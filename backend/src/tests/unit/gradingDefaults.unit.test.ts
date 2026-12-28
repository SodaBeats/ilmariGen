// Tests for the app-wide grading defaults and the shared rubric validation /
// resolution helpers (utils/gradingDefaults.util.ts). The backend validators
// (quiz + question) delegate here, and generation copies resolved values onto
// new questions — pinning this matrix keeps every surface consistent.

import {
  ALL_QUESTION_TYPES,
  APP_GRADING_DEFAULTS,
  requiresRubric,
  resolveGradingForType,
  validateGradingDefaults,
  validateGradingEntry,
  validateQuestionGrading,
} from '../../utils/gradingDefaults.util.js';
import type { GradingDefaults } from '../../types/gradingType.js';

const validReasoningRubric = () => [
  { id: 'c1', name: 'Accuracy', description: 'Factually correct.', weight: 60 },
  { id: 'c2', name: 'Reasoning', description: 'Explains why.', weight: 40 },
];

const customGradingDefaults = (): GradingDefaults => ({
  'multiple-choice': { max_points: 2, rubric: null },
  'true-false': { max_points: 3, rubric: null },
  'short-answer': { max_points: 5, rubric: validReasoningRubric() },
  'general-open-ended-objective': { max_points: 10, rubric: validReasoningRubric() },
  'code-explain-open-ended-objective': {
    max_points: 10,
    rubric: validReasoningRubric(),
  },
  'code-output-predict-open-ended-objective': {
    max_points: 10,
    rubric: validReasoningRubric(),
  },
});

describe('APP_GRADING_DEFAULTS', () => {
  it('has exactly the 6 canonical question types', () => {
    expect([...ALL_QUESTION_TYPES].sort()).toEqual(
      Object.keys(APP_GRADING_DEFAULTS).sort(),
    );
    expect(ALL_QUESTION_TYPES).toHaveLength(6);
  });

  it('defaults exact-match types to 1 pt with a null rubric', () => {
    expect(APP_GRADING_DEFAULTS['multiple-choice']).toEqual({
      max_points: 1,
      rubric: null,
    });
    expect(APP_GRADING_DEFAULTS['true-false']).toEqual({
      max_points: 1,
      rubric: null,
    });
  });

  it('defaults every reasoning type to 10 pts', () => {
    for (const type of [
      'short-answer',
      'general-open-ended-objective',
      'code-explain-open-ended-objective',
      'code-output-predict-open-ended-objective',
    ] as const) {
      expect(APP_GRADING_DEFAULTS[type].max_points).toBe(10);
    }
  });

  it('every default rubric has unique cN ids, names/descriptions, and weights totalling 100', () => {
    for (const type of ALL_QUESTION_TYPES) {
      const { rubric } = APP_GRADING_DEFAULTS[type];
      if (!requiresRubric(type)) {
        expect(rubric).toBeNull();
        continue;
      }
      expect(rubric).not.toBeNull();
      const criteria = rubric ?? [];
      expect(criteria.length).toBeGreaterThanOrEqual(1);
      const ids = criteria.map((c) => c.id);
      expect(new Set(ids).size).toBe(ids.length);
      ids.forEach((id, i) => expect(id).toBe(`c${i + 1}`));
      for (const c of criteria) {
        expect(c.name.trim().length).toBeGreaterThan(0);
        expect(c.description.trim().length).toBeGreaterThan(0);
        expect(Number.isInteger(c.weight)).toBe(true);
        expect(c.weight).toBeGreaterThan(0);
      }
      expect(criteria.reduce((sum, c) => sum + c.weight, 0)).toBe(100);
    }
  });

  it('passes its own whole-object validation', () => {
    expect(validateGradingDefaults(APP_GRADING_DEFAULTS)).toBeNull();
  });
});

describe('requiresRubric', () => {
  it('is true exactly for the 4 reasoning types', () => {
    expect(requiresRubric('short-answer')).toBe(true);
    expect(requiresRubric('general-open-ended-objective')).toBe(true);
    expect(requiresRubric('code-explain-open-ended-objective')).toBe(true);
    expect(requiresRubric('code-output-predict-open-ended-objective')).toBe(
      true,
    );
    expect(requiresRubric('multiple-choice')).toBe(false);
    expect(requiresRubric('true-false')).toBe(false);
    expect(requiresRubric('multiple_choice')).toBe(false);
    expect(requiresRubric('')).toBe(false);
  });
});

describe('validateGradingEntry', () => {
  it('accepts a valid reasoning entry', () => {
    expect(
      validateGradingEntry('short-answer', {
        max_points: 10,
        rubric: validReasoningRubric(),
      }),
    ).toBeNull();
  });

  it('accepts MC/TF entries with rubric null or absent', () => {
    expect(
      validateGradingEntry('multiple-choice', { max_points: 1, rubric: null }),
    ).toBeNull();
    expect(validateGradingEntry('true-false', { max_points: 1 })).toBeNull();
  });

  it.each([0, -1, 1.5, '10', null, undefined, Number.NaN])(
    'rejects max_points=%p',
    (maxPoints) => {
      expect(
        validateGradingEntry('multiple-choice', {
          max_points: maxPoints,
          rubric: null,
        }),
      ).toMatch(/positive whole number/);
    },
  );

  it('rejects non-object entries and unknown entry keys', () => {
    expect(validateGradingEntry('short-answer', null)).toMatch(/object/);
    expect(validateGradingEntry('short-answer', [])).toMatch(/object/);
    expect(
      validateGradingEntry('short-answer', {
        max_points: 10,
        rubric: validReasoningRubric(),
        bonus: 1,
      }),
    ).toMatch(/Unknown field/);
  });

  it('rejects a rubric on multiple-choice and true-false (even an empty one)', () => {
    expect(
      validateGradingEntry('multiple-choice', {
        max_points: 1,
        rubric: validReasoningRubric(),
      }),
    ).toMatch(/must be null/);
    expect(
      validateGradingEntry('true-false', { max_points: 1, rubric: [] }),
    ).toMatch(/must be null/);
  });

  it('rejects missing/null/empty/non-array rubrics for reasoning types', () => {
    expect(validateGradingEntry('short-answer', { max_points: 10 })).toMatch(
      /required/,
    );
    expect(
      validateGradingEntry('short-answer', { max_points: 10, rubric: null }),
    ).toMatch(/required/);
    expect(
      validateGradingEntry('short-answer', { max_points: 10, rubric: [] }),
    ).toMatch(/at least one/);
    expect(
      validateGradingEntry('short-answer', { max_points: 10, rubric: 'x' }),
    ).toMatch(/list of criteria/);
  });

  it('rejects criteria with duplicate ids, blank fields, or unknown keys', () => {
    const base = validReasoningRubric();
    expect(
      validateGradingEntry('short-answer', {
        max_points: 10,
        rubric: [base[0], { ...base[1], id: 'c1' }],
      }),
    ).toMatch(/unique/);
    expect(
      validateGradingEntry('short-answer', {
        max_points: 10,
        rubric: [{ ...base[0], id: '  ' }, base[1]],
      }),
    ).toMatch(/id/);
    expect(
      validateGradingEntry('short-answer', {
        max_points: 10,
        rubric: [{ ...base[0], name: '' }, base[1]],
      }),
    ).toMatch(/name/);
    expect(
      validateGradingEntry('short-answer', {
        max_points: 10,
        rubric: [{ ...base[0], description: '   ' }, base[1]],
      }),
    ).toMatch(/description/);
    expect(
      validateGradingEntry('short-answer', {
        max_points: 10,
        rubric: [{ ...base[0], extra: 1 }, base[1]],
      }),
    ).toMatch(/Unknown field/);
    expect(
      validateGradingEntry('short-answer', {
        max_points: 10,
        rubric: ['nope', base[1]],
      }),
    ).toMatch(/criterion must be an object/);
  });

  it('rejects non-positive / non-integer weights and totals other than 100', () => {
    const base = validReasoningRubric();
    expect(
      validateGradingEntry('short-answer', {
        max_points: 10,
        rubric: [{ ...base[0], weight: 0 }, base[1]],
      }),
    ).toMatch(/positive whole numbers/);
    expect(
      validateGradingEntry('short-answer', {
        max_points: 10,
        rubric: [{ ...base[0], weight: 33.5 }, base[1]],
      }),
    ).toMatch(/positive whole numbers/);
    expect(
      validateGradingEntry('short-answer', {
        max_points: 10,
        rubric: [
          { ...base[0], weight: 60 },
          { ...base[1], weight: 39 },
        ],
      }),
    ).toMatch(/exactly 100/);
    expect(
      validateGradingEntry('short-answer', {
        max_points: 10,
        rubric: [
          { ...base[0], weight: 60 },
          { ...base[1], weight: 41 },
        ],
      }),
    ).toMatch(/exactly 100/);
  });

  it('treats unknown type strings as non-reasoning', () => {
    expect(
      validateGradingEntry('multiple_choice', { max_points: 1, rubric: null }),
    ).toBeNull();
    expect(
      validateGradingEntry('multiple_choice', {
        max_points: 1,
        rubric: validReasoningRubric(),
      }),
    ).toMatch(/must be null/);
  });
});

describe('validateGradingDefaults', () => {
  it('accepts a complete custom object', () => {
    expect(validateGradingDefaults(customGradingDefaults())).toBeNull();
  });

  it('rejects null, arrays, and non-objects', () => {
    expect(validateGradingDefaults(null)).toMatch(/object/);
    expect(validateGradingDefaults(undefined)).toMatch(/object/);
    expect(validateGradingDefaults([])).toMatch(/object/);
  });

  it('rejects a missing type key', () => {
    const incomplete = customGradingDefaults() as Record<string, unknown>;
    delete incomplete['true-false'];
    expect(validateGradingDefaults(incomplete)).toMatch(
      /missing required question type: true-false/,
    );
  });

  it('rejects an unknown extra type key', () => {
    const withExtra = {
      ...customGradingDefaults(),
      'essay-question': { max_points: 1, rubric: null },
    };
    expect(validateGradingDefaults(withExtra)).toMatch(
      /Unknown question type.*essay-question/,
    );
  });

  it('rejects when any single entry is invalid, naming the type', () => {
    const broken = customGradingDefaults();
    broken['short-answer'] = {
      max_points: 10,
      rubric: [{ id: 'c1', name: 'X', description: 'Y', weight: 99 }],
    };
    expect(validateGradingDefaults(broken)).toMatch(
      /short-answer:.*exactly 100/,
    );
  });
});

describe('validateQuestionGrading', () => {
  it('accepts valid camelCase payload pairs', () => {
    expect(
      validateQuestionGrading('general-open-ended-objective', 10, validReasoningRubric()),
    ).toBeNull();
    expect(validateQuestionGrading('multiple-choice', 2, null)).toBeNull();
    expect(validateQuestionGrading('multiple-choice', 2, undefined)).toBeNull();
  });

  it('rejects omitted/invalid maxPoints and rubric mismatches', () => {
    expect(validateQuestionGrading('multiple-choice', undefined, null)).toMatch(
      /positive whole number/,
    );
    expect(validateQuestionGrading('short-answer', 10, null)).toMatch(
      /required/,
    );
    expect(
      validateQuestionGrading('true-false', 1, validReasoningRubric()),
    ).toMatch(/must be null/);
  });

  it('treats non-string question types as non-reasoning', () => {
    expect(validateQuestionGrading(undefined, 1, null)).toBeNull();
    expect(validateQuestionGrading(42, 1, validReasoningRubric())).toMatch(
      /must be null/,
    );
  });
});

describe('resolveGradingForType', () => {
  it('returns the quiz entry when grading_defaults is present', () => {
    const quizDefaults = customGradingDefaults();
    const resolved = resolveGradingForType(quizDefaults, 'short-answer');
    expect(resolved).toEqual(quizDefaults['short-answer']);
    expect(resolveGradingForType(quizDefaults, 'multiple-choice')).toEqual({
      max_points: 2,
      rubric: null,
    });
  });

  it('falls back to app defaults when the quiz value is null/undefined', () => {
    expect(resolveGradingForType(null, 'short-answer')).toEqual(
      APP_GRADING_DEFAULTS['short-answer'],
    );
    expect(resolveGradingForType(undefined, 'true-false')).toEqual(
      APP_GRADING_DEFAULTS['true-false'],
    );
  });

  it('falls back to app defaults for unknown types and invalid stored entries', () => {
    expect(resolveGradingForType(null, 'something-else')).toEqual({
      max_points: 1,
      rubric: null,
    });
    const broken = customGradingDefaults();
    broken['short-answer'] = { max_points: 0, rubric: null };
    expect(resolveGradingForType(broken, 'short-answer')).toEqual(
      APP_GRADING_DEFAULTS['short-answer'],
    );
  });

  it('returns deep copies — mutation cannot leak into defaults or the quiz object', () => {
    const quizDefaults = customGradingDefaults();
    const fromQuiz = resolveGradingForType(quizDefaults, 'short-answer');
    const quizFirst = fromQuiz.rubric?.[0];
    if (quizFirst) quizFirst.name = 'MUTATED';
    fromQuiz.max_points = 999;
    expect(quizDefaults['short-answer'].rubric?.[0]?.name).toBe('Accuracy');
    expect(quizDefaults['short-answer'].max_points).toBe(5);

    const fromApp = resolveGradingForType(null, 'general-open-ended-objective');
    const first = fromApp.rubric?.[0];
    if (first) first.weight = 1;
    expect(
      APP_GRADING_DEFAULTS['general-open-ended-objective'].rubric?.[0]?.weight,
    ).toBe(50);
  });
});
