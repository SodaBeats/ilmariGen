/* Attempt detail — full question-by-question breakdown of one attempt,
   rendered inline in place of the attempts list (it replaced the old
   detail modal). The body fetches the attempt's answers on mount
   (useAttemptDetail) and maps them to the view shape with mapAnswerRows;
   the header carries the student/score from the clicked list row plus the
   arrow button that returns to the list. Three tabs sit under the header:
   the per-question cards (default), the detailed grading view (manual
   rubric re-grading, kept mounted-but-hidden so unsaved drafts survive
   tab switches), and the attempt summary (attempt_remarks as plain text).
   Loading / error / empty bodies render in the panel's scrollable area,
   so the arrow stays reachable while the detail is in flight or fails. */

import { useEffect, useMemo, useRef, useState } from "react";
import { Spinner } from "../../../components/ui/Spinner";
import { ErrorState } from "../../../components/ui/ErrorState";
import { EmptyState } from "../../../components/ui/EmptyState";
import { ConfirmDialog } from "../../../components/ui/ConfirmDialog";
import { isReasoningQuestionType } from "../../../lib/questionTypes.js";
import { formatSubmittedAt } from "../lib/format.js";
import { mapAnswerRows } from "../lib/attemptQuestions.js";
import { useAttemptDetail } from "../api/queries.js";
import { AttemptDetailTabs } from "./AttemptDetailTabs";
import { DetailedGradingView } from "./DetailedGradingView";
import { StudentAvatar } from "./StudentAvatar";

function BackIcon() {
  return (
    <svg
      className="w-4 h-4"
      fill="none"
      viewBox="0 0 24 24"
      stroke="currentColor"
      strokeWidth={2}
      aria-hidden="true"
    >
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M19 12H5m0 0l6-6m-6 6l6 6"
      />
    </svg>
  );
}

const TYPE_LABELS = {
  "multiple-choice": "Multiple choice",
  "true-false": "True/False",
  "short-answer": "Short answer",
  "general-open-ended-objective": "General open-ended",
  "code-explain-open-ended-objective": "Code: explain",
  "code-output-predict-open-ended-objective": "Code: predict output",
};

// T/F rows carry no options from the API — synthesized here (MCQ options
// come from the row; free-text reasoning rows render none).
const TF_OPTIONS = ["True", "False"];

// No usable summary: null (older rows), the 'none' column default, the
// 'Summary Unavailable' submit fallback, or blank — trimmed + lowercase.
function isMissingSummary(remarks) {
  if (remarks == null) return true;
  const normalized = remarks.trim().toLowerCase();
  return (
    normalized === "" ||
    normalized === "none" ||
    normalized === "summary unavailable"
  );
}

function QuestionCard({ question }) {
  const isFreeText = isReasoningQuestionType(question.type);
  const options =
    question.type === "true-false" ? TF_OPTIONS : question.options;
  const isSkipped = isFreeText
    ? question.chosenText == null
    : question.chosenIndex == null;
  const correct = isFreeText
    ? question.correctText
    : options[question.correctIndex];
  const answered = isFreeText
    ? (question.chosenText ?? "Skipped")
    : isSkipped
      ? "Skipped"
      : options[question.chosenIndex];

  return (
    <article className="rounded-md bg-darkslate border border-muted/20 p-3">
      <div className="flex items-start justify-between gap-3">
        <p className="text-sm text-inkondark">{question.text}</p>
        <div className="flex items-center gap-1.5 shrink-0">
          <span className="text-[11px] px-1.5 py-0.5 rounded-md bg-muted/15 border border-muted/20 text-muted">
            {TYPE_LABELS[question.type]}
          </span>
          <span
            className={`text-xs font-semibold px-1.5 py-0.5 rounded-md tabular-nums ${
              question.isCorrect
                ? "bg-green-900/50 text-green-300"
                : "bg-red-900/50 text-red-300"
            }`}
          >
            {question.points == null
              ? "—"
              : `${question.points}/${question.maxPoints}`}
          </span>
        </div>
      </div>

      {!isFreeText && (
        <ul className="mt-2 space-y-1">
          {options.map((option, i) => {
            const isCorrect = i === question.correctIndex;
            const isChosen = i === question.chosenIndex;
            const tone = isCorrect
              ? "text-accept"
              : isChosen
                ? "text-red-300"
                : "text-muted";
            return (
              <li
                key={option}
                className={`flex items-center gap-2 text-xs ${tone}`}
              >
                {question.type === "multiple-choice" && (
                  <span className="w-4 shrink-0 font-medium">{"ABCD"[i]}.</span>
                )}
                <span>{option}</span>
                {isCorrect && <span aria-label="correct answer">✓</span>}
                {isChosen && !isCorrect && (
                  <span aria-label="student answer">✗</span>
                )}
              </li>
            );
          })}
        </ul>
      )}

      <p className="mt-2 text-xs text-muted">
        Correct:{" "}
        <span className="text-accept">
          {correct || "No reference answer provided"}
        </span>
      </p>

      <p className="mt-1 text-xs text-muted">
        Answered: <span className="text-inkondark">{answered}</span>
      </p>

      {question.remarks && (
        <p className="mt-1.5 text-xs text-muted">
          Remarks: <span className="text-inkondark">{question.remarks}</span>
        </p>
      )}
    </article>
  );
}

export function AttemptDetailView({
  attempt,
  student,
  quizId,
  attemptId,
  onBack,
  onAttemptSaved,
}) {
  const backRef = useRef(null);
  const [activeTab, setActiveTab] = useState("detail");
  // The grading view mounts on first visit to its tab, then stays mounted
  // (hidden) so drafts survive tab switches — but never-opened attempts
  // don't carry a second copy of every question in the DOM.
  const [gradingOpened, setGradingOpened] = useState(false);
  const [gradingDirty, setGradingDirty] = useState(false);
  const [confirmDiscardOpen, setConfirmDiscardOpen] = useState(false);
  const detailQuery = useAttemptDetail(quizId, attemptId);

  // Memoized so the grading view's draft-reset effect only fires when the
  // loaded data actually changes (post-save refetch), not on local edits.
  const mappedQuestions = useMemo(
    () =>
      detailQuery.data ? mapAnswerRows(detailQuery.data.questions) : [],
    [detailQuery.data],
  );

  // Land keyboard focus on the arrow so the view can be left without a mouse.
  useEffect(() => {
    backRef.current?.focus();
  }, []);

  const handleBack = () => {
    if (gradingDirty) {
      setConfirmDiscardOpen(true);
    } else {
      onBack();
    }
  };

  let sideBody;
  if (detailQuery.isPending) {
    sideBody = (
      <div className="flex items-center justify-center py-10">
        <Spinner />
      </div>
    );
  } else if (detailQuery.isError) {
    sideBody = (
      <div className="flex items-center justify-center py-10">
        <ErrorState
          message={
            detailQuery.error?.message ||
            "Something went wrong. Please try again."
          }
        />
      </div>
    );
  } else if (activeTab === "summary") {
    const summary = detailQuery.data.attemptRemarks;
    sideBody = isMissingSummary(summary) ? (
      <EmptyState message="No summary available for this attempt" />
    ) : (
      <p className="text-sm leading-relaxed text-inkondark whitespace-pre-line">
        {summary}
      </p>
    );
  } else {
    sideBody =
      mappedQuestions.length === 0 ? (
        <EmptyState message="No answers recorded for this attempt" />
      ) : (
        <div className="space-y-3">
          {mappedQuestions.map((question) => (
            <QuestionCard key={question.id} question={question} />
          ))}
        </div>
      );
  }

  return (
    <div
      role="region"
      aria-label="Attempt details"
      className="flex-1 flex flex-col min-h-0"
    >
      {/* Header — score/date/student come from the clicked list row. */}
      <header className="shrink-0 flex items-start gap-3 p-3 sm:p-4 bg-specialsurface border-b border-muted/20">
        <button
          ref={backRef}
          type="button"
          onClick={handleBack}
          aria-label="Back to attempts list"
          className="shrink-0 w-8 h-8 rounded-md flex items-center justify-center text-muted hover:text-inkondark hover:bg-muted/10 transition-colors"
        >
          <BackIcon />
        </button>
        <StudentAvatar name={student.name} />
        <div className="min-w-0">
          <h2 className="font-display font-bold text-inkondark truncate">
            {student.name}
          </h2>
          <p className="text-xs text-muted mt-0.5">
            {attempt.status === "needs-review"
              ? "Needs manual grading"
              : `${attempt.rawScore}/${attempt.maxPossibleScore}`}{" "}
            • {formatSubmittedAt(attempt.submittedAt)}
          </p>
        </div>
      </header>

      <AttemptDetailTabs
        activeTab={activeTab}
        onChange={(tab) => {
          setActiveTab(tab);
          if (tab === "grading") setGradingOpened(true);
        }}
      />

      {/* Scrollable body. The grading view stays mounted (hidden) across
          tab switches so unsaved drafts survive; loading/error replace
          both bodies. */}
      <div className="flex-1 min-h-0 flex flex-col">
        {detailQuery.isPending || detailQuery.isError ? (
          <div className="flex-1 min-h-0 overflow-y-auto p-3">{sideBody}</div>
        ) : (
          <>
            <div
              className={
                activeTab === "grading"
                  ? "hidden"
                  : "flex-1 min-h-0 overflow-y-auto p-3"
              }
            >
              {sideBody}
            </div>
            {gradingOpened && (
              <DetailedGradingView
                className={
                  activeTab === "grading" ? "flex flex-col flex-1 min-h-0" : "hidden"
                }
                quizId={quizId}
                attemptId={attemptId}
                questions={mappedQuestions}
                attemptStatus={detailQuery.data?.attemptStatus ?? null}
                onDirtyChange={setGradingDirty}
                onAttemptSaved={(totals) => onAttemptSaved?.(attemptId, totals)}
              />
            )}
          </>
        )}
      </div>

      <ConfirmDialog
        open={confirmDiscardOpen}
        title="Discard unsaved grading changes?"
        message="You have modified rubric grades that have not been saved. If you leave now, those changes will be lost."
        confirmLabel="Discard changes"
        cancelLabel="Keep editing"
        onConfirm={() => {
          setConfirmDiscardOpen(false);
          onBack();
        }}
        onCancel={() => setConfirmDiscardOpen(false)}
      />
    </div>
  );
}
