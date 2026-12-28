// Mirrors backend/src/utils/gradingDefaults.util.ts → APP_GRADING_DEFAULTS
// and its validation/resolution helpers. KEEP IN SYNC with the backend
// module (same default values, same rules, same messages where practical);
// the backend remains authoritative.
import {
  ALL_QUESTION_TYPES,
  isReasoningQuestionType,
} from "./questionTypes.js";

// "Open-ended / rubric-required" types are exactly the reasoning types.
export function requiresRubric(questionType) {
  return isReasoningQuestionType(questionType);
}

export const APP_GRADING_DEFAULTS = {
  "multiple-choice": { max_points: 1, rubric: null },
  "true-false": { max_points: 1, rubric: null },
  "short-answer": {
    max_points: 10,
    rubric: [
      {
        id: "c1",
        name: "Correct answer",
        description:
          "The response gives the correct term, name, value, or short phrase. Synonyms and equivalent wording count as correct; unrelated or incorrect terms do not.",
        weight: 100,
      },
    ],
  },
  "general-open-ended-objective": {
    max_points: 10,
    rubric: [
      {
        id: "c1",
        name: "Accuracy",
        description:
          "The answer is factually correct and directly addresses the question.",
        weight: 50,
      },
      {
        id: "c2",
        name: "Reasoning",
        description:
          "The explanation gives the key reason why the answer is correct, using valid reasoning and relevant terminology.",
        weight: 30,
      },
      {
        id: "c3",
        name: "Completeness",
        description:
          "The response covers the important points of a correct answer without missing key ideas or adding contradictory content.",
        weight: 20,
      },
    ],
  },
  "code-explain-open-ended-objective": {
    max_points: 10,
    rubric: [
      {
        id: "c1",
        name: "Accuracy",
        description:
          "The explanation correctly describes what the code does and how it works, without false statements about its behavior.",
        weight: 50,
      },
      {
        id: "c2",
        name: "Coverage",
        description:
          "The explanation covers the key steps and concepts needed to understand the code.",
        weight: 30,
      },
      {
        id: "c3",
        name: "Clarity",
        description:
          "The explanation is clear and uses appropriate technical terminology.",
        weight: 20,
      },
    ],
  },
  "code-output-predict-open-ended-objective": {
    max_points: 10,
    rubric: [
      {
        id: "c1",
        name: "Exact output",
        description:
          "The predicted output exactly matches what the code prints, including values, spacing, punctuation, and line order.",
        weight: 100,
      },
    ],
  },
};

function isPlainObject(value) {
  return (
    typeof value === "object" && value !== null && !Array.isArray(value)
  );
}

function deepClone(value) {
  return JSON.parse(JSON.stringify(value));
}

/** Deep clone of a grading_defaults object; non-objects fall back to app defaults. */
export function cloneGradingDefaults(value) {
  if (!isPlainObject(value)) {
    return deepClone(APP_GRADING_DEFAULTS);
  }
  return deepClone(value);
}

const ENTRY_KEYS = new Set(["max_points", "rubric"]);
const CRITERION_KEYS = new Set(["id", "name", "description", "weight"]);

const isPositiveWholeNumber = (value) =>
  typeof value === "number" && Number.isInteger(value) && value > 0;

const isNonBlankString = (value) =>
  typeof value === "string" && value.trim().length > 0;

/** Mirrors backend validateGradingEntry. Returns the first error or null. */
export function validateGradingEntry(questionType, entry) {
  if (!isPlainObject(entry)) {
    return "Grading entry must be an object";
  }

  const unknownKeys = Object.keys(entry).filter((key) => !ENTRY_KEYS.has(key));
  if (unknownKeys.length > 0) {
    return `Unknown field(s) in grading entry: ${unknownKeys.join(", ")}`;
  }

  if (!isPositiveWholeNumber(entry.max_points)) {
    return "max_points must be a positive whole number";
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
    return "Rubric must be a list of criteria";
  }
  if (rubric.length < 1) {
    return "Rubric must have at least one criterion";
  }

  const seenIds = new Set();
  let totalWeight = 0;

  for (const criterion of rubric) {
    if (!isPlainObject(criterion)) {
      return "Each rubric criterion must be an object";
    }

    const unknownCriterionKeys = Object.keys(criterion).filter(
      (key) => !CRITERION_KEYS.has(key),
    );
    if (unknownCriterionKeys.length > 0) {
      return `Unknown field(s) in rubric criterion: ${unknownCriterionKeys.join(", ")}`;
    }

    if (!isNonBlankString(criterion.id)) {
      return "Each rubric criterion must have an id";
    }
    if (seenIds.has(criterion.id)) {
      return "Rubric criterion ids must be unique";
    }
    seenIds.add(criterion.id);

    if (!isNonBlankString(criterion.name)) {
      return "Each rubric criterion must have a name";
    }
    if (!isNonBlankString(criterion.description)) {
      return "Each rubric criterion must have a description";
    }
    if (!isPositiveWholeNumber(criterion.weight)) {
      return "Criterion weights must be positive whole numbers";
    }
    totalWeight += criterion.weight;
  }

  if (totalWeight !== 100) {
    return "Criterion weights must total exactly 100";
  }

  return null;
}

/** Mirrors backend validateGradingDefaults (exactly the 6 canonical types). */
export function validateGradingDefaults(value) {
  if (!isPlainObject(value)) {
    return "Grading defaults must be an object";
  }

  for (const key of Object.keys(value)) {
    if (!ALL_QUESTION_TYPES.includes(key)) {
      return `Unknown question type in grading defaults: ${key}`;
    }
  }

  for (const questionType of ALL_QUESTION_TYPES) {
    if (!Object.prototype.hasOwnProperty.call(value, questionType)) {
      return `Grading defaults are missing required question type: ${questionType}`;
    }
    const error = validateGradingEntry(questionType, value[questionType]);
    if (error) {
      return `${questionType}: ${error}`;
    }
  }

  return null;
}

/** Mirrors backend validateQuestionGrading for camelCase {maxPoints, rubric}. */
export function validateQuestionGrading(questionType, maxPoints, rubric) {
  const type =
    typeof questionType === "string" && questionType.length > 0
      ? questionType
      : "unknown";
  return validateGradingEntry(type, { max_points: maxPoints, rubric });
}

/** Sum of finite numeric criterion weights (0 for non-arrays). */
export function rubricWeightTotal(rubric) {
  if (!Array.isArray(rubric)) return 0;
  return rubric.reduce(
    (sum, criterion) =>
      sum +
      (typeof criterion?.weight === "number" &&
      Number.isFinite(criterion.weight)
        ? criterion.weight
        : 0),
    0,
  );
}

/** True when any reasoning entry's weights total over 100 (edit-in-progress state). */
export function gradingDefaultsExceeds100(gradingDefaults) {
  if (!isPlainObject(gradingDefaults)) return false;
  return ALL_QUESTION_TYPES.some(
    (questionType) =>
      rubricWeightTotal(gradingDefaults[questionType]?.rubric) > 100,
  );
}

/**
 * Mirrors backend resolveGradingForType: the quiz entry when present and
 * valid, otherwise the app default — always a deep copy.
 */
export function gradingForType(gradingDefaults, questionType) {
  const fallback =
    APP_GRADING_DEFAULTS[questionType] ??
    APP_GRADING_DEFAULTS["multiple-choice"];
  const candidate = isPlainObject(gradingDefaults)
    ? gradingDefaults[questionType]
    : undefined;

  if (
    candidate !== undefined &&
    validateGradingEntry(questionType, candidate) === null
  ) {
    return deepClone(candidate);
  }

  return deepClone(fallback);
}

/** Next free `cN` id: highest existing numeric cN suffix + 1. */
export function newCriterionId(rubric) {
  let highest = 0;
  if (Array.isArray(rubric)) {
    for (const criterion of rubric) {
      const match =
        typeof criterion?.id === "string"
          ? criterion.id.match(/^c(\d+)$/)
          : null;
      if (match) {
        highest = Math.max(highest, Number(match[1]));
      }
    }
  }
  return `c${highest + 1}`;
}
