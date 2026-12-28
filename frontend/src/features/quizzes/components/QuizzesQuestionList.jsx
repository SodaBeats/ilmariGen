// QuizQuestionsList.jsx
import React, { useEffect } from "react";
import { Spinner } from "../../../components/ui/Spinner";
import { EmptyState } from "../../../components/ui/EmptyState";
import { isReasoningQuestionType } from "../../../lib/questionTypes.js";
import {
  gradingForType,
  validateQuestionGrading,
} from "../../../lib/gradingDefaults.js";
import { RubricEditor } from "./RubricEditor.jsx";

const inputClass =
  "w-full bg-darkslate rounded-md p-2.5 sm:p-3 text-sm text-inkondark border border-muted/30 focus:outline-none focus:border-accent focus:ring-2 focus:ring-accent/30 transition-all font-body";
const labelClass = "block text-sm font-medium text-inkondark mb-2 font-body";

export const QuestionList = ({
  isFetching,
  questions,
  onUpdateQuestion,
  selectedQuiz,
  editingQuestion,
  setEditingQuestion,
  attemptsExist,
}) => {
  const lockedInputClass = attemptsExist
    ? "opacity-50 cursor-not-allowed"
    : "";

  useEffect(() => {
    setEditingQuestion(null);
  }, [selectedQuiz, setEditingQuestion]);

  // Handle opening the editor
  const handleEditClick = (question) => {
    // Deep-clone the rubric too: a shallow clone would let editor
    // keystrokes mutate the cached list row before save/cancel.
    setEditingQuestion({
      ...question,
      rubric: Array.isArray(question.rubric)
        ? question.rubric.map((criterion) => ({ ...criterion }))
        : (question.rubric ?? null),
    });
  };

  const gradingError = editingQuestion
    ? validateQuestionGrading(
        editingQuestion.questionType,
        editingQuestion.maxPoints,
        editingQuestion.rubric,
      )
    : null;

  if (isFetching) {
    return (
      <div className="flex-1 min-w-0 h-full w-full flex items-center justify-center font-body ml-0 p-3">
        <div className="w-full h-full rounded-lg bg-surface flex items-center justify-center border border-accent">
          <div className="flex flex-col items-center gap-3 text-inkondark">
            <Spinner />
            <span className="text-sm">Loading questions...</span>
          </div>
        </div>
      </div>
    );
  }

  // If we are editing, show the Editor View
  if (editingQuestion) {
    return (
      <div className="flex-1 min-w-0 h-full w-full flex flex-col ml-0 p-3 font-body">
        <div className="flex-1 rounded-lg bg-surface border border-accent p-4 sm:p-6 overflow-y-auto">
          <div className="flex items-center mb-6">
            <button
              onClick={() => setEditingQuestion(null)}
              className="text-muted hover:text-inkondark mr-4 transition-colors"
            >
              ←
            </button>
            <h3 className="text-lg sm:text-xl font-display font-bold text-inkondark">
              Edit question
            </h3>
          </div>

          <div className="space-y-6 max-w-2xl">
            {/* Question Text */}
            <div>
              <label htmlFor="question-text" className={labelClass}>
                Question text
              </label>
              <textarea
                id="question-text"
                className={`${inputClass} resize-none ${lockedInputClass}`}
                rows="3"
                value={editingQuestion.questionText}
                onChange={(e) =>
                  setEditingQuestion({
                    ...editingQuestion,
                    questionText: e.target.value,
                  })
                }
                disabled={attemptsExist}
              />
            </div>

            {/* Question Type */}
            <div>
              <label className={labelClass}>Type</label>
              <select
                className={`${inputClass} ${lockedInputClass}`}
                value={editingQuestion.questionType}
                onChange={(e) => {
                  const questionType = e.target.value;
                  const entry = gradingForType(
                    selectedQuiz.gradingDefaults,
                    questionType,
                  );
                  setEditingQuestion({
                    ...editingQuestion,
                    questionType,
                    maxPoints: entry.max_points,
                    rubric: entry.rubric,
                  });
                }}
                disabled={attemptsExist}
              >
                <option value="multiple-choice">Multiple choice</option>
                <option value="true-false">True / False</option>
                <option value="short-answer">Short answer</option>
                {/* Labels verbatim from QuestionForm so both editor
                    selects read identically. */}
                <option value="general-open-ended-objective">
                  Open ended (Objective)
                </option>
                <option value="code-explain-open-ended-objective">
                  Code Explanation - Open Ended (Objective)
                </option>
                <option value="code-output-predict-open-ended-objective">
                  Code Output Prediction - Open Ended (Objective)
                </option>
              </select>
            </div>

            {/* Options A-D (Only if Multiple Choice) */}
            {editingQuestion.questionType === "multiple-choice" && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {["A", "B", "C", "D"].map((letter) => (
                  <div key={letter}>
                    <label className="block text-xs font-medium text-muted mb-1 font-body">
                      Option {letter}
                    </label>
                    <input
                      type="text"
                      className={`${inputClass} ${lockedInputClass}`}
                      value={editingQuestion[`option${letter}`] || ""}
                      onChange={(e) =>
                        setEditingQuestion({
                          ...editingQuestion,
                          [`option${letter}`]: e.target.value,
                        })
                      }
                      disabled={attemptsExist}
                    />
                  </div>
                ))}
              </div>
            )}

            {/* Correct Answer */}
            {editingQuestion.questionType === "multiple-choice" ? (
              <div>
                <label className={labelClass}>Correct answer</label>
                <select
                  value={editingQuestion.correctAnswer}
                  onChange={(e) =>
                    setEditingQuestion({
                      ...editingQuestion,
                      correctAnswer: e.target.value,
                    })
                  }
                  className={`${inputClass} ${lockedInputClass}`}
                  disabled={attemptsExist}
                >
                  <option value="">Select correct answer...</option>
                  <option value="a">A</option>
                  <option value="b">B</option>
                  <option value="c">C</option>
                  <option value="d">D</option>
                </select>
              </div>
            ) : editingQuestion.questionType === "true-false" ? (
              <div>
                <label className={labelClass}>Correct answer</label>
                <select
                  value={editingQuestion.correctAnswer}
                  onChange={(e) =>
                    setEditingQuestion({
                      ...editingQuestion,
                      correctAnswer: e.target.value,
                    })
                  }
                  className={`${inputClass} ${lockedInputClass}`}
                  disabled={attemptsExist}
                >
                  <option value="">Select correct answer...</option>
                  <option value="true">True</option>
                  <option value="false">False</option>
                </select>
              </div>
            ) : (
              <div>
                <label className={labelClass}>Correct answer</label>
                {/* Same treatment as QuestionForm's reference-answer field:
                    multi-sentence model answers don't fit a one-line input. */}
                <textarea
                  value={editingQuestion.correctAnswer || ""}
                  onChange={(e) =>
                    setEditingQuestion({
                      ...editingQuestion,
                      correctAnswer: e.target.value,
                    })
                  }
                  className={`${inputClass} h-24 resize-none ${lockedInputClass}`}
                  disabled={attemptsExist}
                  placeholder="Enter the reference answer..."
                />
              </div>
            )}

            {/* Max points (all types) */}
            <div>
              <label htmlFor="question-max-points" className={labelClass}>
                Max points
              </label>
              <input
                id="question-max-points"
                type="number"
                min="1"
                step="1"
                className={`${inputClass} ${lockedInputClass}`}
                value={editingQuestion.maxPoints ?? ""}
                disabled={attemptsExist}
                onChange={(e) =>
                  setEditingQuestion({
                    ...editingQuestion,
                    maxPoints: Number(e.target.value),
                  })
                }
              />
            </div>

            {/* Rubric (reasoning types only) */}
            {isReasoningQuestionType(editingQuestion.questionType) && (
              <RubricEditor
                questionType={editingQuestion.questionType}
                value={editingQuestion.rubric ?? []}
                disabled={attemptsExist}
                onChange={(rubric) =>
                  setEditingQuestion({ ...editingQuestion, rubric })
                }
              />
            )}

            <button
              onClick={() => onUpdateQuestion(selectedQuiz.id, editingQuestion)}
              className="w-full font-display font-bold bg-accept text-inkondark hover:bg-green-600 py-3 rounded-md transition-all mt-4 hover:-translate-y-0.5 active:translate-y-0.5 disabled:cursor-not-allowed disabled:bg-muted disabled:text-ink disabled:hover:bg-muted disabled:hover:translate-y-0 disabled:active:translate-y-0"
              disabled={attemptsExist || Boolean(gradingError)}
            >
              Save changes
            </button>
          </div>
        </div>
      </div>
    );
  }

  // --- List View
  return (
    <div className="flex-1 min-w-0 h-full w-full flex flex-col font-body ml-0 p-3">
      <div className="flex-1 flex flex-col rounded-lg bg-surface overflow-hidden border border-accent">
        <div className="p-4 bg-specialsurface border-b border-muted/20">
          <h3 className="text-base font-display font-semibold text-inkondark">
            Questions
          </h3>
        </div>

        <div className="flex-1 p-4 overflow-y-auto">
          {questions?.length > 0 ? (
            <div className="space-y-2">
              {questions.map((question, index) => (
                <div
                  key={question.id}
                  onClick={() => handleEditClick(question)} // TRIGGER THE EDIT MODE
                  className={`p-3 rounded-md cursor-pointer transition-all group bg-darkslate hover:bg-darkslate/70 border border-muted/20 ${attemptsExist ? "opacity-60" : ""}`}
                >
                  <div className="flex justify-between items-center gap-3">
                    <div className="flex-1 min-w-0 text-sm text-inkondark truncate">
                      <span className="font-semibold text-accent">
                        Q{index + 1}:
                      </span>{" "}
                      {question.questionText}
                    </div>
                    <span className="text-xs text-muted opacity-0 group-hover:opacity-100 transition-opacity flex-shrink-0 hidden sm:inline">
                      {attemptsExist ? "View" : "Edit →"}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="flex items-center justify-center h-full">
              <EmptyState message="No questions yet" className="text-sm" />
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
