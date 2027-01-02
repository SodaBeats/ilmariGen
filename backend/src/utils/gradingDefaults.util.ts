import type { GradingDefaults, GradingEntry } from '../types/gradingType.js';
import {
  isReasoningQuestionType,
  type QuestionType,
} from '../types/questionType.js';

// "Open-ended / rubric-required" types are exactly the reasoning types in this
// codebase (short-answer + the three *-open-ended-objective types). Rubrics are
// required for them and must be null for multiple-choice / true-false (and for
// unknown type strings, which fall through as non-reasoning).
export const requiresRubric = (questionType: string): boolean =>
  isReasoningQuestionType(questionType);

export const ALL_QUESTION_TYPES: readonly QuestionType[] = [
  'multiple-choice',
  'true-false',
  'short-answer',
  'general-open-ended-objective',
  'code-explain-open-ended-objective',
  'code-output-predict-open-ended-objective',
] as const;

// App-wide defaults, used when a quiz has no grading_defaults (legacy quizzes)
// or a type entry is missing. The frontend mirror in
// frontend/src/lib/gradingDefaults.js must stay in sync with this object.
export const APP_GRADING_DEFAULTS: GradingDefaults = {
  'multiple-choice': { max_points: 1, rubric: null },
  'true-false': { max_points: 1, rubric: null },
  'short-answer': {
    max_points: 10,
    rubric: [
      {
        id: 'c1',
        name: 'Correct answer',
        description:
          'The response gives the correct term, name, value, or short phrase. Synonyms and equivalent wording count as correct; unrelated or incorrect terms do not.',
        weight: 100,
      },
    ],
  },
  'general-open-ended-objective': {
    max_points: 10,
    rubric: [
      {
        id: 'c1',
        name: 'Accuracy',
        description:
          'The answer is factually correct and directly addresses the question.',
        weight: 50,
      },
      {
        id: 'c2',
        name: 'Reasoning',
        description:
          'The explanation gives the key reason why the answer is correct, using valid reasoning and relevant terminology.',
        weight: 30,
      },
      {
        id: 'c3',
        name: 'Completeness',
        description:
          'The response covers the important points of a correct answer without missing key ideas or adding contradictory content.',
        weight: 20,
      },
    ],
  },
  'code-explain-open-ended-objective': {
    max_points: 10,
    rubric: [
      {
        id: 'c1',
        name: 'Accuracy',
        description:
          'The explanation correctly describes what the code does and how it works, without false statements about its behavior.',
        weight: 50,
      },
      {
        id: 'c2',
        name: 'Coverage',
        description:
          'The explanation covers the key steps and concepts needed to understand the code.',
        weight: 30,
      },
      {
        id: 'c3',
        name: 'Clarity',
        description:
          'The explanation is clear and uses appropriate technical terminology.',
        weight: 20,
      },
    ],
  },
  'code-output-predict-open-ended-objective': {
    max_points: 10,
    rubric: [
      {
        id: 'c1',
        name: 'Exact output',
        description:
          'The predicted output exactly matches what the code prints, including values, spacing, punctuation, and line order.',
        weight: 100,
      },
    ],
  },
};

const ENTRY_KEYS = new Set(['max_points', 'rubric']);
const CRITERION_KEYS = new Set(['id', 'name', 'description', 'weight']);

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isPositiveWholeNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value > 0;

const isNonBlankString = (value: unknown): value is string =>
  typeof value === 'string' && value.trim().length > 0;

/**
 * Validates one `{ max_points, rubric }` entry for a question type.
 * Returns the first error message, or null when valid. Pure (never mutates input);
 * unknown type strings are treated as non-reasoning (rubric must be absent/null).
 */
export const validateGradingEntry = (
  questionType: string,
  entry: unknown,
): string | null => {
  if (!isPlainObject(entry)) {
    return 'Grading entry must be an object';
  }

  const unknownKeys = Object.keys(entry).filter((key) => !ENTRY_KEYS.has(key));
  if (unknownKeys.length > 0) {
    return `Unknown field(s) in grading entry: ${unknownKeys.join(', ')}`;
  }

  if (!isPositiveWholeNumber(entry.max_points)) {
    return 'max_points must be a positive whole number';
  }

  const rubric = entry.rubric;

  if (!requiresRubric(questionType)) {
    if (rubric !== null && rubric !== undefined) {
      return `Rubric must be null for ${questionType} questions`;
    }
    return null;
  }

  if (rubric === null || rubric === undefined) {
    return `Rubric is required for ${questionType} questions`;
  }
  if (!Array.isArray(rubric)) {
    return 'Rubric must be a list of criteria';
  }
  if (rubric.length < 1) {
    return 'Rubric must have at least one criterion';
  }

  const seenIds = new Set<string>();
  let totalWeight = 0;

  for (const criterion of rubric) {
    if (!isPlainObject(criterion)) {
      return 'Each rubric criterion must be an object';
    }

    const unknownCriterionKeys = Object.keys(criterion).filter(
      (key) => !CRITERION_KEYS.has(key),
    );
    if (unknownCriterionKeys.length > 0) {
      return `Unknown field(s) in rubric criterion: ${unknownCriterionKeys.join(', ')}`;
    }

    if (!isNonBlankString(criterion.id)) {
      return 'Each rubric criterion must have an id';
    }
    if (seenIds.has(criterion.id)) {
      return 'Rubric criterion ids must be unique';
    }
    seenIds.add(criterion.id);

    if (!isNonBlankString(criterion.name)) {
      return 'Each rubric criterion must have a name';
    }
    if (!isNonBlankString(criterion.description)) {
      return 'Each rubric criterion must have a description';
    }
    if (!isPositiveWholeNumber(criterion.weight)) {
      return 'Criterion weights must be positive whole numbers';
    }
    totalWeight += criterion.weight;
  }

  if (totalWeight !== 100) {
    return 'Criterion weights must total exactly 100';
  }

  return null;
};

/**
 * Validates a whole `grading_defaults` object: exactly the 6 canonical type
 * keys (none missing, none unknown), each entry valid. Returns the first error
 * message (prefixed with the offending type where applicable), or null.
 */
export const validateGradingDefaults = (value: unknown): string | null => {
  if (!isPlainObject(value)) {
    return 'Grading defaults must be an object';
  }

  for (const key of Object.keys(value)) {
    if (!(ALL_QUESTION_TYPES as readonly string[]).includes(key)) {
      return `Unknown question type in grading defaults: ${key}`;
    }
  }

  for (const questionType of ALL_QUESTION_TYPES) {
    if (!Object.hasOwn(value, questionType)) {
      return `Grading defaults are missing required question type: ${questionType}`;
    }
    const error = validateGradingEntry(questionType, value[questionType]);
    if (error) {
      return `${questionType}: ${error}`;
    }
  }

  return null;
};

/**
 * Validates the per-question grading pair coming from a camelCase API payload
 * (`maxPoints` + `rubric`). Non-string/missing question types are treated as
 * non-reasoning, matching `isReasoningQuestionType` fall-through semantics.
 */
export const validateQuestionGrading = (
  questionType: unknown,
  maxPoints: unknown,
  rubric: unknown,
): string | null => {
  const type =
    typeof questionType === 'string' && questionType.length > 0
      ? questionType
      : 'unknown';
  return validateGradingEntry(type, { max_points: maxPoints, rubric });
};

const cloneGradingEntry = (entry: GradingEntry): GradingEntry => ({
  max_points: entry.max_points,
  rubric: entry.rubric === null ? null : entry.rubric.map((c) => ({ ...c })),
});

/**
 * Resolves the grading values to copy onto a newly created question of the
 * given type: the quiz's entry when present and valid, otherwise the app
 * default for that type. Unknown types fall back to the multiple-choice entry.
 * Always returns a deep copy — never a reference into the caller's quiz
 * object or into APP_GRADING_DEFAULTS.
 */
export const resolveGradingForType = (
  gradingDefaults: GradingDefaults | null | undefined,
  questionType: string,
): GradingEntry => {
  const fallback: GradingEntry =
    (APP_GRADING_DEFAULTS as Record<string, GradingEntry | undefined>)[
      questionType
    ] ?? APP_GRADING_DEFAULTS['multiple-choice'];

  const candidate: unknown = gradingDefaults
    ? (gradingDefaults as Record<string, unknown>)[questionType]
    : undefined;

  if (
    candidate !== undefined &&
    validateGradingEntry(questionType, candidate) === null
  ) {
    return cloneGradingEntry(candidate as GradingEntry);
  }

  return cloneGradingEntry(fallback);
};
