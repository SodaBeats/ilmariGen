// QuizListFilters.jsx — the filter popup for the quizzes sidebar header:
// a filter-icon button (Lucide) opening status / access / sort controls,
// modelled on the admin UsersTable kebab Dropdown and the loading/error/
// empty copy of ClassAccessDropdown. Panel width stays at w-52 so it fits
// inside the w-64 sidebar card, whose lg:overflow-hidden would otherwise
// clip a wider panel anchored to the button.
import { Filter } from "lucide-react";
import { Dropdown } from "../../../components/ui/Dropdown";

const STATUS_OPTIONS = [
  { value: "", label: "All" },
  { value: "published", label: "Published" },
  { value: "draft", label: "Draft" },
];

const SORT_OPTIONS = [
  { value: "newest", label: "Newest" },
  { value: "oldest", label: "Oldest" },
];

const OPTION_LABEL_CLASS =
  "flex items-center gap-2 px-3 py-2 text-sm text-inkondark hover:bg-muted/10 cursor-pointer";
const OPTION_INPUT_CLASS =
  "h-4 w-4 shrink-0 cursor-pointer border-muted/20 bg-surface text-accent focus:ring-accent";
const GROUP_HEADING_CLASS =
  "px-3 pt-3 pb-1 text-xs font-semibold uppercase tracking-widest text-muted";

export function QuizListFilters({
  status = "",
  access = [],
  sort = "newest",
  hasActiveFilters = false,
  userClasses,
  isFetchingClasses,
  classFetchError,
  onStatusChange,
  onAccessChange,
  onSortChange,
  onClearFilters,
}) {
  const handleToggleClass = (classId) => {
    onAccessChange?.(
      access.includes(classId)
        ? access.filter((id) => id !== classId)
        : [...access, classId],
    );
  };

  return (
    <Dropdown className="relative shrink-0">
      {({ open, toggle }) => (
        <>
          <button
            type="button"
            onClick={toggle}
            aria-label="Filter examinations"
            aria-expanded={open}
            className="relative rounded-md border border-muted/20 bg-surface px-2 py-2 text-inkondark hover:bg-muted/20 transition-colors"
          >
            <Filter size={18} className="shrink-0" aria-hidden="true" />
            {hasActiveFilters && (
              <span
                aria-hidden="true"
                className="absolute -right-1 -top-1 h-2 w-2 rounded-full bg-accent"
              />
            )}
          </button>
          {open && (
            <div className="absolute right-0 top-full z-20 mt-1 w-52 max-w-[calc(100vw-2rem)] rounded-md border border-muted/20 bg-specialsurface font-body text-sm">
              <div role="group" aria-label="Status">
                <h3 className={GROUP_HEADING_CLASS}>Status</h3>
                {STATUS_OPTIONS.map((option) => (
                  <label key={option.value || "all"} className={OPTION_LABEL_CLASS}>
                    <input
                      type="radio"
                      name="quiz-status"
                      value={option.value}
                      checked={status === option.value}
                      onChange={() => onStatusChange?.(option.value)}
                      className={OPTION_INPUT_CLASS}
                    />
                    <span>{option.label}</span>
                  </label>
                ))}
              </div>

              <div role="group" aria-label="Access">
                <h3 className={GROUP_HEADING_CLASS}>Access</h3>
                <div className="max-h-48 overflow-y-auto">
                  {isFetchingClasses ? (
                    <p className="px-3 py-2 text-muted text-sm">
                      Loading classes...
                    </p>
                  ) : classFetchError ? (
                    <p className="px-3 py-2 text-red-400 text-xs">
                      Unable to load classes.
                    </p>
                  ) : userClasses?.length ? (
                    userClasses.map((cls) => (
                      <label key={cls.id} className={OPTION_LABEL_CLASS}>
                        <input
                          type="checkbox"
                          name="quiz-access"
                          checked={access.includes(cls.id)}
                          onChange={() => handleToggleClass(cls.id)}
                          className={`${OPTION_INPUT_CLASS} rounded`}
                        />
                        <span className="truncate">{cls.name}</span>
                      </label>
                    ))
                  ) : (
                    <p className="px-3 py-2 text-muted text-sm">
                      No classes found.
                    </p>
                  )}
                </div>
              </div>

              <div role="group" aria-label="Sort">
                <h3 className={GROUP_HEADING_CLASS}>Sort</h3>
                {SORT_OPTIONS.map((option) => (
                  <label key={option.value} className={OPTION_LABEL_CLASS}>
                    <input
                      type="radio"
                      name="quiz-sort"
                      value={option.value}
                      checked={sort === option.value}
                      onChange={() => onSortChange?.(option.value)}
                      className={OPTION_INPUT_CLASS}
                    />
                    <span>{option.label}</span>
                  </label>
                ))}
              </div>

              <div className="mt-2 border-t border-muted/20 p-3">
                <button
                  type="button"
                  onClick={() => onClearFilters?.()}
                  disabled={!hasActiveFilters}
                  className="btn-secondary w-full py-2 text-sm disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  Clear
                </button>
              </div>
            </div>
          )}
        </>
      )}
    </Dropdown>
  );
}
