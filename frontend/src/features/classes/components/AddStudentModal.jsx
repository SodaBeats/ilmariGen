// src/features/classes/components/AddStudentModal.jsx
import { useEffect, useState } from "react";
import toast from "react-hot-toast";
import { Modal } from "../../../components/ui/Modal";
import { Spinner } from "../../../components/ui/Spinner";
import { useStudentLookup } from "../api/queries.js";

export function AddStudentModal({
  selectedClass,
  onClose,
  onSubmit,
  isSubmitting,
  setIsSubmitting,
}) {
  const [searchText, setSearchText] = useState("");
  const [selectedStudent, setSelectedStudent] = useState(null);
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [dropdownOpen, setDropdownOpen] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(searchText.trim());
    }, 500);

    return () => clearTimeout(timer);
  }, [searchText]);

  const searchReady = searchText.trim().length >= 2;
  const searchIsStale = searchText.trim() !== debouncedSearch;
  const {
    data: students = [],
    isFetching,
    error: searchError,
  } = useStudentLookup(selectedClass?.id, debouncedSearch, {
    enabled: searchReady,
  });

  const searchPending =
    isFetching || (searchReady && searchIsStale) || (searchReady && !debouncedSearch);

  const handleSearchChange = (event) => {
    setSearchText(event.target.value);
    setSelectedStudent(null);
    setDropdownOpen(true);
  };

  const handleSelect = (student) => {
    if (student.alreadyInClass) return;
    setSelectedStudent(student);
    setSearchText(student.name);
    setDropdownOpen(false);
  };

  const handleSubmit = async () => {
    if (!selectedStudent) {
      toast.error("Please select a student");
      return;
    }
    if (selectedStudent.alreadyInClass) {
      toast.error("Student is already in this class");
      return;
    }

    try {
      setIsSubmitting(true);
      await onSubmit({ email: selectedStudent.email });
      setIsSubmitting(false);
      onClose();
      setSearchText("");
      setSelectedStudent(null);
      toast.success("Student added!");
    } catch (error) {
      console.error(`Student addition error: ${error}`);
      setIsSubmitting(false);
    }
  };

  const showResults =
    dropdownOpen && searchReady && !searchIsStale && Boolean(debouncedSearch);

  return (
    <Modal
      onClose={onClose}
      overlayClassName="px-4"
      panelClassName="modal-panel border border-muted w-[420px] max-w-full relative"
      closeOnBackdropClick={false}
      overlayChild={
        isSubmitting && (
          <div className="absolute inset-0 z-60 flex items-center justify-center bg-modalback/70 rounded-lg">
            <div className="flex flex-col items-center gap-3">
              <Spinner size="lg" />
              <div className="text-sm text-muted">Adding...</div>
            </div>
          </div>
        )
      }
    >
      <div className="flex items-center justify-between px-5 py-4 bg-darkslate rounded-t-lg border-b border-muted/30">
        <h2 className="text-sm font-display font-semibold text-inkondark truncate pr-2">
          Add student to {selectedClass?.name}
        </h2>
        <button
          onClick={onClose}
          className="text-red-500 hover:text-red-700 text-xl leading-none border-none flex-shrink-0"
        >
          ×
        </button>
      </div>

      <div className="px-5 py-4 flex flex-col gap-4">
        <div className="flex flex-col gap-1.5">
          <label className="text-xs font-medium text-inkondark">
            Student name or email
          </label>
          <div className="relative">
            <input
              type="search"
              value={searchText}
              onChange={handleSearchChange}
              onFocus={() => setDropdownOpen(Boolean(searchReady))}
              disabled={isSubmitting}
              placeholder="Search students..."
              autoComplete="off"
              className="input-well w-full px-3 py-2 text-inkondark transition-all"
            />

            {showResults && (
              <div className="absolute z-20 mt-1 w-full max-h-64 overflow-y-auto rounded-md border border-muted/30 bg-surface shadow-lg">
                {searchPending ? (
                  <div className="px-3 py-3 text-xs text-muted">Searching...</div>
                ) : searchError ? (
                  <div className="px-3 py-3 text-xs text-red-600">
                    Unable to search students
                  </div>
                ) : students.length === 0 ? (
                  <div className="px-3 py-3 text-xs text-muted">No students found</div>
                ) : (
                  students.map((student) => (
                    <button
                      type="button"
                      key={student.id}
                      onClick={() => handleSelect(student)}
                      disabled={student.alreadyInClass}
                      className="w-full flex items-center gap-3 px-3 py-2 text-left hover:bg-darkslate disabled:opacity-60 disabled:cursor-not-allowed"
                    >
                      <span className="w-9 h-9 rounded-full bg-white flex items-center justify-center text-ccdiblue flex-shrink-0">
                        <svg
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="1.8"
                          className="w-5 h-5"
                          aria-hidden="true"
                        >
                          <path d="M20 21a8 8 0 0 0-16 0" />
                          <circle cx="12" cy="7" r="4" />
                        </svg>
                      </span>
                      <span className="min-w-0">
                        <span className="block text-sm font-medium text-inkondark truncate">
                          {student.name}
                        </span>
                        <span className="block text-xs text-muted truncate">
                          {student.email}
                        </span>
                        {student.alreadyInClass && (
                          <span className="block text-xs text-red-500">
                            Already in class
                          </span>
                        )}
                      </span>
                    </button>
                  ))
                )}
              </div>
            )}
          </div>
          {searchText.trim().length === 1 && (
            <div className="text-xs text-muted">Enter at least 2 characters</div>
          )}
        </div>
      </div>

      <div className="flex justify-end gap-2 px-5 py-4">
        <button
          onClick={onClose}
          className="btn-secondary py-2 text-sm disabled:opacity-60 disabled:cursor-not-allowed"
          disabled={isSubmitting}
        >
          Cancel
        </button>
        <button
          onClick={handleSubmit}
          className="btn-primary py-2 text-sm transition-all disabled:opacity-60 disabled:cursor-not-allowed hover:bg-green-600 hover:-translate-y-0.5 active:translate-y-0.5"
          disabled={isSubmitting || !selectedStudent}
        >
          Add student
        </button>
      </div>
    </Modal>
  );
}
