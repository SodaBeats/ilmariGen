/* Detailed grading view — the third tab of AttemptDetailView. Lists every
   question of the attempt; rubric questions (stored snapshot, or failed
   rows scaffolded from the live rubric) are editable per criterion via a
   level dropdown + reason textarea, with a client-side points preview
   that mirrors the server formula. Nothing persists until Save changes
   fires one changed-only PUT; drafts live here and the parent keeps this
   view mounted (hidden) across tab switches so edits survive. */

import { useEffect, useMemo, useState } from "react";
import { Button } from "../../../components/ui/Button";
import { EmptyState } from "../../../components/ui/EmptyState";
import { isReasoningQuestionType } from "../../../lib/questionTypes.js";
import {
  LEVEL_OPTIONS,
  buildGradingDrafts,
  buildGradingPayload,
  criterionContribution,
  formatPoints,
  isDraftIncomplete,
  isQuestionDirty,
  previewQuestionPoints,
} from "../lib/detailedGrading.js";
import { useSaveDetailedGrading } from "../api/mutations.js";

const TYPE_LABELS = {
  "multiple-choice": "Multiple choice",
  "true-false": "True/False",
  "short-answer": "Short answer",
  "general-open-ended-objective": "General open-ended",
  "code-explain-open-ended-objective": "Code: explain",
  "code-output-predict-open-ended-objective": "Code: predict output",
};

const TF_OPTIONS = ["True", "False"];

const inputClass =
  "w-full bg-darkslate rounded-md px-3 py-2 text-sm text-inkondark placeholder:text-muted border border-muted/30 focus:outline-none focus:border-accent focus:ring-2 focus:ring-accent/30 transition disabled:opacity-50 disabled:cursor-not-allowed font-body";

function GradingQuestionCard({ draft, canEdit, onCriterionChange }) {
  const question = draft.question;
  const isFreeText = isReasoningQuestionType(question.type);
  const options =
    question.type === "true-false" ? TF_OPTIONS : question.options;
  const isSkipped = isFreeText
    ? question.chosenText == null
    : question.chosenIndex == null;
  const correct = isFreeText
    ? question.correctText
    : options?.[question.correctIndex];
  const answered = isFreeText
    ? (question.chosenText ?? "Skipped")
    : isSkipped
      ? "Skipped"
      : options?.[question.chosenIndex];

  const preview = previewQuestionPoints(draft);
  const isRubric =
    draft.kind === "rubric-graded" || draft.kind === "rubric-fresh";
  const badgeText =
    preview == null ? "—" : `${formatPoints(preview)}/${question.maxPoints}`;

  const [expanded, setExpanded] = useState(false);

  return (
    <article className="rounded-md bg-darkslate border border-muted/20 p-3">
      <div className="flex items-start justify-between gap-3">
        <p className="text-sm text-inkondark">{question.text}</p>
        <div className="flex items-center gap-1.5 shrink-0">
          <span className="text-[11px] px-1.5 py-0.5 rounded-md bg-muted/15 border border-muted/20 text-muted">
            {TYPE_LABELS[question.type] ?? question.type}
          </span>
          <span
            className={`text-xs font-semibold px-1.5 py-0.5 rounded-md tabular-nums ${
              isRubric
                ? "bg-muted/15 border border-muted/20 text-inkondark"
                : question.isCorrect
                  ? "bg-green-900/50 text-green-300"
                  : "bg-red-900/50 text-red-300"
            }`}
          >
            {badgeText}
          </span>
          <button
            type="button"
            onClick={() => setExpanded((value) => !value)}
            aria-expanded={expanded}
            aria-label={expanded ? "Collapse question" : "Expand question"}
            className="w-7 h-7 rounded-md flex items-center justify-center text-muted hover:text-inkondark hover:bg-muted/10 transition-colors"
          >
            <svg
              className={`w-4 h-4 transition-transform ${expanded ? "rotate-180" : ""}`}
              viewBox="0 0 20 20"
              fill="none"
              stroke="currentColor"
              strokeWidth={2}
              aria-hidden="true"
            >
              <path
                d="M5 7l5 5 5-5"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </button>
        </div>
      </div>

      {expanded && (
        <>
          <p className="mt-2 text-xs text-muted">
            Correct:{" "}
            <span className="text-accept">
              {correct || "No reference answer provided"}
            </span>
          </p>
          <p className="mt-1 text-xs text-muted">
            Answered: <span className="text-inkondark">{answered}</span>
          </p>

          {draft.kind === "pending" && (
            <p className="mt-2 text-xs text-muted">
              Grading in progress — this answer cannot be edited yet.
            </p>
          )}

          {draft.kind === "readonly" && question.remarks && (
            <p className="mt-1.5 text-xs text-muted">
              Remarks:{" "}
              <span className="text-inkondark">{question.remarks}</span>
            </p>
          )}

          {isRubric && (
            <ul className="mt-3 space-y-3">
              {draft.criteria.map((criterion) => {
                const contribution = criterionContribution(
                  criterion,
                  question.maxPoints,
                );
                const levelId = `grading-${draft.questionId}-${criterion.criterion_id}-level`;
                return (
                  <li
                    key={criterion.criterion_id}
                    className="rounded-md border border-muted/20 bg-specialsurface p-3 space-y-2"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-inkondark">
                          {criterion.name}{" "}
                          <span className="text-muted font-normal">
                            ({criterion.weight}%)
                          </span>
                        </p>
                        {criterion.description && (
                          <p className="text-xs text-muted mt-0.5">
                            {criterion.description}
                          </p>
                        )}
                      </div>
                      <span className="text-xs text-muted shrink-0 tabular-nums">
                        {contribution == null
                          ? "—"
                          : `${formatPoints(contribution)} pts`}
                      </span>
                    </div>
                    <div>
                      <label
                        htmlFor={levelId}
                        className="block text-xs font-medium text-muted mb-1"
                      >
                        Level
                      </label>
                      <select
                        id={levelId}
                        aria-label={`Level for ${criterion.name}`}
                        className={inputClass}
                        value={criterion.level ?? ""}
                        disabled={!canEdit}
                        onChange={(event) =>
                          onCriterionChange(
                            draft.questionId,
                            criterion.criterion_id,
                            "level",
                            event.target.value || null,
                          )
                        }
                      >
                        <option value="">Select level</option>
                        {LEVEL_OPTIONS.map((option) => (
                          <option key={option.value} value={option.value}>
                            {option.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <textarea
                      aria-label={`Reason for ${criterion.name}`}
                      className={inputClass}
                      rows={2}
                      placeholder="Reason (optional)"
                      value={criterion.reason}
                      disabled={!canEdit}
                      onChange={(event) =>
                        onCriterionChange(
                          draft.questionId,
                          criterion.criterion_id,
                          "reason",
                          event.target.value,
                        )
                      }
                    />
                  </li>
                );
              })}
            </ul>
          )}

          {isDraftIncomplete(draft) && (
            <p className="mt-2 text-xs text-muted">
              Select a level for every criterion to save this answer.
            </p>
          )}
        </>
      )}
    </article>
  );
}

export function DetailedGradingView({
  quizId,
  attemptId,
  questions,
  attemptStatus,
  onDirtyChange,
  onAttemptSaved,
  className,
}) {
  const [drafts, setDrafts] = useState(() => buildGradingDrafts(questions));
  const saveMutation = useSaveDetailedGrading();

  // Rebuild drafts when the loaded rows change (post-save refetch). The
  // parent memoizes `questions`, so this does not fire on local edits.
  useEffect(() => {
    setDrafts(buildGradingDrafts(questions));
  }, [questions]);

  const canEdit =
    attemptStatus === "completed" || attemptStatus === "needs-review";
  const dirty = useMemo(() => drafts.some(isQuestionDirty), [drafts]);
  const incomplete = drafts.some(isDraftIncomplete);

  useEffect(() => {
    onDirtyChange?.(dirty);
  }, [dirty, onDirtyChange]);

  const updateCriterion = (questionId, criterionId, field, value) => {
    setDrafts((previous) =>
      previous.map((draft) =>
        draft.questionId !== questionId
          ? draft
          : {
              ...draft,
              criteria: draft.criteria.map((criterion) =>
                criterion.criterion_id === criterionId
                  ? { ...criterion, [field]: value }
                  : criterion,
              ),
            },
      ),
    );
    if (saveMutation.isError) saveMutation.reset();
  };

  const handleReset = () => {
    setDrafts(buildGradingDrafts(questions));
    saveMutation.reset();
  };

  const handleSave = () => {
    const payload = buildGradingPayload(drafts);
    if (payload.length === 0) return;
    saveMutation.mutate(
      { quizId, attemptId, questions: payload },
      {
        onSuccess: (result) => onAttemptSaved?.(result?.attempt),
      },
    );
  };

  const saveDisabled =
    !canEdit || !dirty || incomplete || saveMutation.isPending;

  return (
    <section className={className} aria-label="Detailed grading">
      <div className="flex-1 min-h-0 overflow-y-auto p-3">
        {drafts.length === 0 ? (
          <EmptyState message="No answers recorded for this attempt" />
        ) : (
          <div className="space-y-3">
            {drafts.map((draft) => (
              <GradingQuestionCard
                key={draft.questionId}
                draft={draft}
                canEdit={canEdit}
                onCriterionChange={updateCriterion}
              />
            ))}
          </div>
        )}
      </div>
      <div className="shrink-0 border-t border-muted/20 bg-specialsurface p-3 flex flex-wrap items-center gap-2">
        {saveMutation.isError && (
          <p role="alert" className="text-sm text-red-300 mr-auto">
            {saveMutation.error?.message ||
              "Failed to save grading changes. Please try again."}
          </p>
        )}
        {incomplete && !saveMutation.isError && (
          <p className="text-xs text-muted mr-auto">
            Select a level for every criterion before saving.
          </p>
        )}
        <Button
          variant="secondary"
          className="py-2 text-sm ml-auto"
          onClick={handleReset}
          disabled={!dirty || saveMutation.isPending}
        >
          Reset
        </Button>
        <Button
          variant="primary"
          className="py-2 text-sm"
          onClick={handleSave}
          disabled={saveDisabled}
        >
          {saveMutation.isPending ? "Saving…" : "Save changes"}
        </Button>
      </div>
    </section>
  );
}
