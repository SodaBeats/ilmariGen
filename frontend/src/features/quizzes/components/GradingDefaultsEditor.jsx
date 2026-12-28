import { useState } from "react";
import { ALL_QUESTION_TYPES } from "../../../lib/questionTypes.js";
import {
  APP_GRADING_DEFAULTS,
  cloneGradingDefaults,
  requiresRubric,
} from "../../../lib/gradingDefaults.js";
import { RubricEditor } from "./RubricEditor.jsx";

const inputClass =
  "w-full bg-darkslate rounded-md px-3 py-2 text-sm text-inkondark placeholder:text-muted border border-muted/30 focus:outline-none focus:border-accent focus:ring-2 focus:ring-accent/30 transition font-body";
const labelClass = "block text-sm font-medium mb-1.5 text-inkondark font-body";

const TYPE_LABELS = {
  "multiple-choice": "Multiple choice",
  "true-false": "True/False",
  "short-answer": "Short answer",
  "general-open-ended-objective": "Open ended (Objective)",
  "code-explain-open-ended-objective":
    "Code Explanation - Open Ended (Objective)",
  "code-output-predict-open-ended-objective":
    "Code Output Prediction - Open Ended (Objective)",
};

export function GradingDefaultsEditor({ value, onChange, disabled }) {
  const [openType, setOpenType] = useState(null);

  const updateEntry = (questionType, entry) => {
    onChange({ ...value, [questionType]: entry });
  };

  return (
    <div className="space-y-2">
      {ALL_QUESTION_TYPES.map((questionType) => {
        // Show the stored entry as-is (falling back to app defaults only
        // when absent) — deliberately NOT the validating resolver. While
        // typing a new weight the total passes through invalid states
        // (≠100); resolving through validation would snap the inputs back
        // to the defaults mid-edit. Validity is gated at save time instead.
        const entry =
          value?.[questionType] ??
          cloneGradingDefaults(APP_GRADING_DEFAULTS)[questionType];
        const isOpen = openType === questionType;

        return (
          <div
            key={questionType}
            className="rounded-md border border-muted/30"
          >
            <button
              type="button"
              aria-expanded={isOpen}
              onClick={() => setOpenType(isOpen ? null : questionType)}
              className="flex w-full items-center justify-between px-3 py-2 text-left text-sm font-medium text-inkondark font-body"
            >
              <span>{TYPE_LABELS[questionType]}</span>
              <span aria-hidden="true">{isOpen ? "▾" : "▸"}</span>
            </button>

            {isOpen && (
              <div className="space-y-3 border-t border-muted/20 p-3">
                <div>
                  <label
                    htmlFor={`grading-${questionType}-max-points`}
                    className={labelClass}
                  >
                    Max points
                  </label>
                  <input
                    id={`grading-${questionType}-max-points`}
                    type="number"
                    min="1"
                    step="1"
                    value={
                      entry.max_points ??
                      APP_GRADING_DEFAULTS[questionType].max_points
                    }
                    disabled={disabled}
                    onChange={(e) =>
                      updateEntry(questionType, {
                        ...entry,
                        max_points: Number(e.target.value),
                      })
                    }
                    className={inputClass}
                  />
                </div>

                {requiresRubric(questionType) && (
                  <RubricEditor
                    questionType={questionType}
                    value={entry.rubric ?? []}
                    disabled={disabled}
                    onChange={(rubric) =>
                      updateEntry(questionType, { ...entry, rubric })
                    }
                  />
                )}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
