/* Pure helpers for the detailed grading view: draft building from mapped
   answer rows, client-side points preview (a faithful replication of the
   server formula in backend gradeReasoning.ts — keep LEVEL_SCORES and the
   hundredths rounding in sync), dirty tracking, and save-payload building.
   The server is authoritative on save; previews only mirror its math. */

export const LEVEL_SCORES = {
  unrelated: 0,
  partly_wrong: 4,
  correct_but_lacking: 7,
  minor_gaps: 9,
  complete: 10,
};

export const LEVEL_OPTIONS = [
  { value: "unrelated", label: "Unrelated" },
  { value: "partly_wrong", label: "Partly wrong" },
  { value: "correct_but_lacking", label: "Correct but lacking" },
  { value: "minor_gaps", label: "Minor gaps" },
  { value: "complete", label: "Complete" },
];

/**
 * Build one draft per mapped question row.
 * Kinds:
 * - rubric-graded: stored criteriaResults snapshot exists (editable)
 * - rubric-fresh: gradingStatus failed with a live rubric (editable from
 *   scratch; level starts null, reason starts '')
 * - pending: gradingStatus pending (read-only)
 * - readonly: everything else (MC/TF, exact-match rows — read-only)
 * Criterion descriptions are joined from the live rubric by criterion_id
 * (display only; grading data comes from the stored snapshot).
 */
export function buildGradingDrafts(questions) {
  return questions.map((question) => {
    const rubricById = new Map(
      (question.rubric ?? []).map((criterion) => [criterion.id, criterion]),
    );

    let kind = "readonly";
    let criteria = [];
    if (Array.isArray(question.criteriaResults)) {
      kind = "rubric-graded";
      criteria = question.criteriaResults.map((result) => ({
        criterion_id: result.criterion_id,
        name: result.name,
        weight: result.weight,
        description: rubricById.get(result.criterion_id)?.description ?? null,
        level: result.level,
        reason: result.reason ?? "",
      }));
    } else if (
      question.gradingStatus === "failed" &&
      Array.isArray(question.rubric) &&
      question.rubric.length > 0
    ) {
      kind = "rubric-fresh";
      criteria = question.rubric.map((criterion) => ({
        criterion_id: criterion.id,
        name: criterion.name,
        weight: criterion.weight,
        description: criterion.description ?? null,
        level: null,
        reason: "",
      }));
    } else if (question.gradingStatus === "pending") {
      kind = "pending";
    }

    return {
      questionId: question.id,
      kind,
      question,
      criteria,
      initialCriteria: criteria.map((criterion) => ({
        criterion_id: criterion.criterion_id,
        level: criterion.level,
        reason: criterion.reason,
      })),
    };
  });
}

/**
 * Preview points for one draft, replicating rubricHundredths server-side:
 * null while any level is unselected; positional zero gate (first
 * criterion unrelated ⇒ 0); integer-hundredths rounding. Non-rubric rows
 * preview their loaded points.
 */
export function previewQuestionPoints(draft) {
  if (draft.kind !== "rubric-graded" && draft.kind !== "rubric-fresh") {
    return draft.question.points ?? null;
  }
  if (
    draft.criteria.length === 0 ||
    draft.criteria.some((criterion) => criterion.level == null)
  ) {
    return null;
  }
  if (draft.criteria[0].level === "unrelated") {
    return 0;
  }
  const weightedSum = draft.criteria.reduce(
    (sum, criterion) => sum + criterion.weight * LEVEL_SCORES[criterion.level],
    0,
  );
  const hundredths = Math.floor(
    (draft.question.maxPoints * weightedSum + 5) / 10,
  );
  return hundredths / 100;
}

/** One criterion's derived contribution toward its question total. */
export function criterionContribution(criterion, maxPoints) {
  if (criterion.level == null) return null;
  return (maxPoints * criterion.weight * LEVEL_SCORES[criterion.level]) / 1000;
}

/** 2dp display without trailing zeros (9.40 → "9.4", 0 → "0"). */
export function formatPoints(value) {
  if (value == null) return "—";
  return String(Number(value.toFixed(2)));
}

/** A fresh (previously failed) answer the teacher has started but not finished. */
export function isDraftIncomplete(draft) {
  return (
    draft.kind === "rubric-fresh" &&
    draft.criteria.some((criterion) => criterion.level !== null) &&
    draft.criteria.some((criterion) => criterion.level === null)
  );
}

/** Dirty = differs from loaded values (fresh: any level selected). */
export function isQuestionDirty(draft) {
  if (draft.kind === "rubric-graded") {
    return draft.criteria.some((criterion, index) => {
      const initial = draft.initialCriteria[index];
      return (
        criterion.level !== initial.level ||
        criterion.reason.trim() !== initial.reason.trim()
      );
    });
  }
  if (draft.kind === "rubric-fresh") {
    return draft.criteria.some((criterion) => criterion.level !== null);
  }
  return false;
}

/** Changed questions only, each with ALL its criteria (level + trimmed reason). */
export function buildGradingPayload(drafts) {
  return drafts
    .filter((draft) => isQuestionDirty(draft) && !isDraftIncomplete(draft))
    .map((draft) => ({
      questionId: draft.questionId,
      criteria: draft.criteria.map((criterion) => ({
        criterion_id: criterion.criterion_id,
        level: criterion.level,
        reason: criterion.reason.trim(),
      })),
    }));
}
