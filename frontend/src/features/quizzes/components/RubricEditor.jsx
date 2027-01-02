import {
  newCriterionId,
  rubricWeightTotal,
  validateQuestionGrading,
} from "../../../lib/gradingDefaults.js";

const inputClass =
  "w-full bg-darkslate rounded-md px-3 py-2 text-sm text-inkondark placeholder:text-muted border border-muted/30 focus:outline-none focus:border-accent focus:ring-2 focus:ring-accent/30 transition font-body";
const labelClass = "block text-sm font-medium mb-1.5 text-inkondark font-body";

export function RubricEditor({ value, onChange, disabled, questionType }) {
  const criteria = Array.isArray(value) ? value : [];
  const total = rubricWeightTotal(criteria);
  const exceeds100 = total > 100;
  // maxPoints is irrelevant to rubric messages here; 1 keeps the shared
  // helper focused on the rubric half of the validation.
  const error = validateQuestionGrading(questionType ?? "short-answer", 1, criteria);
  // Over-100 gets its own subtext (below); suppress the generic total error.
  const footerError = exceeds100 ? null : error;
  const weightInputClass = exceeds100
    ? inputClass
        .replace("border-muted/30", "border-red-400/60")
        .replace("focus:border-accent", "focus:border-red-400")
        .replace("focus:ring-accent/30", "focus:ring-red-400/30")
    : inputClass;

  const updateCriterion = (index, patch) => {
    onChange(
      criteria.map((criterion, i) =>
        i === index ? { ...criterion, ...patch } : criterion,
      ),
    );
  };

  return (
    <div className="space-y-3">
      {criteria.map((criterion, index) => (
        <div
          key={index}
          className="space-y-2 rounded-md border border-muted/30 p-3"
        >
          <div>
            <label
              htmlFor={`criterion-${index}-name`}
              className={labelClass}
            >
              Name
            </label>
            <input
              id={`criterion-${index}-name`}
              type="text"
              value={criterion.name ?? ""}
              disabled={disabled}
              onChange={(e) =>
                updateCriterion(index, { name: e.target.value })
              }
              className={inputClass}
            />
          </div>
          <div>
            <label
              htmlFor={`criterion-${index}-description`}
              className={labelClass}
            >
              Description
            </label>
            <textarea
              id={`criterion-${index}-description`}
              value={criterion.description ?? ""}
              disabled={disabled}
              onChange={(e) =>
                updateCriterion(index, { description: e.target.value })
              }
              className={`${inputClass} h-20 resize-none`}
            />
          </div>
          <div>
            <label
              htmlFor={`criterion-${index}-weight`}
              className={labelClass}
            >
              Weight
            </label>
            <input
              id={`criterion-${index}-weight`}
              type="number"
              min="1"
              step="1"
              value={criterion.weight ?? ""}
              disabled={disabled}
              onChange={(e) =>
                updateCriterion(index, { weight: Number(e.target.value) })
              }
              className={weightInputClass}
            />
            {exceeds100 && (
              <p className="mt-1 text-xs text-red-400">
                Criteria weights exceed 100 — please fix.
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={() =>
              onChange(criteria.filter((_, i) => i !== index))
            }
            disabled={disabled}
            className="btn-danger px-3 py-1.5 text-sm disabled:opacity-50 disabled:cursor-not-allowed"
          >
            Remove criterion
          </button>
        </div>
      ))}

      <button
        type="button"
        onClick={() =>
          onChange([
            ...criteria,
            { id: newCriterionId(criteria), name: "", description: "", weight: 0 },
          ])
        }
        disabled={disabled}
        className="btn-secondary px-3 py-1.5 text-sm font-display font-bold disabled:opacity-50 disabled:cursor-not-allowed"
      >
        Add criterion
      </button>

      <div className="flex items-center justify-between gap-3">
        <span className="text-sm text-muted">Total: {total}/100</span>
        {footerError && (
          <span role="alert" className="text-sm text-red-400 text-right">
            {footerError}
          </span>
        )}
      </div>
    </div>
  );
}
