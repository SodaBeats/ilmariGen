/* Pure mapper: API answer rows → the detail view's per-question view shape.
   This is where letter→index mapping lives (Vitest-covered).

   Storage contract (server-side, lowercase):
   - multiple-choice: single letters 'a'..'d' (chosen + correct are the
     submit-time snapshot from attempt_answers_db)
   - true-false: 'true' / 'false' strings
   - reasoning types (short-answer + the 3 open-ended): free text
     (chosen null or "" = skipped — the server stores "" for unanswered
     free-text)
   The view displays letters capitalized ("A."/"True") — frontend only. */

import { isReasoningQuestionType } from "../../../lib/questionTypes.js";

const MCQ_LETTERS = "abcd";

/** 'a'..'d' → 0..3; null (skipped) and unexpected values → null. */
function letterIndex(answer) {
  if (answer == null) return null;
  const index = MCQ_LETTERS.indexOf(answer);
  return index === -1 ? null : index;
}

/** 'true' → 0, 'false' → 1; null (skipped) → null. */
function boolIndex(answer) {
  if (answer == null) return null;
  return answer === "true" ? 0 : 1;
}

/**
 * Convert normalized answer rows (GET /:quizId/attempts/:attemptId) into
 * the shape AttemptDetailView's QuestionCard renders.
 *
 * @param {Array<object>} rows API rows: questionId, questionText,
 *   questionType, options[], chosenAnswer, correctAnswer, isCorrect,
 *   points, maxPoints, remarks, gradingStatus, criteriaResults, rubric
 * @returns {Array<object>} view rows: id, type, text, options (MCQ array,
 *   null otherwise — the view synthesizes T/F's ["True","False"]),
 *   correctIndex/chosenIndex (MCQ/T-F, null when skipped or unexpected),
 *   correctText/chosenText (reasoning types only), points, maxPoints,
 *   isCorrect, remarks, gradingStatus (null on stale-backend rows),
 *   criteriaResults (stored snapshot or null), rubric (live rubric or null)
 */
export function mapAnswerRows(rows) {
  return rows.map((row) => {
    const base = {
      id: row.questionId,
      type: row.questionType,
      text: row.questionText,
      points: row.points,
      maxPoints: row.maxPoints,
      isCorrect: row.isCorrect,
      remarks: row.remarks,
      gradingStatus: row.gradingStatus ?? null,
      criteriaResults: row.criteriaResults ?? null,
      rubric: row.rubric ?? null,
    };

    if (isReasoningQuestionType(row.questionType)) {
      return {
        ...base,
        options: null,
        correctIndex: null,
        chosenIndex: null,
        correctText: row.correctAnswer,
        // Server stores "" for unanswered free-text; normalize to null so
        // the view renders it as skipped (amber) like MC/TF nulls.
        chosenText: row.chosenAnswer || null,
      };
    }

    if (row.questionType === "true-false") {
      return {
        ...base,
        options: null, // modal synthesizes ["True", "False"]
        correctIndex: boolIndex(row.correctAnswer),
        chosenIndex: boolIndex(row.chosenAnswer),
        correctText: null,
        chosenText: null,
      };
    }

    return {
      ...base,
      options: row.options ?? [],
      correctIndex: letterIndex(row.correctAnswer),
      chosenIndex: letterIndex(row.chosenAnswer),
      correctText: null,
      chosenText: null,
    };
  });
}
