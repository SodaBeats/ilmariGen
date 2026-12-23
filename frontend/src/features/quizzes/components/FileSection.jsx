import { useState } from "react";
import { FileModal } from "./FileModal";
import { Spinner } from "../../../components/ui/Spinner";
import { ScrollingText } from "../../../components/ui/ScrollingText";
import { useDebounce } from "../../../hooks/useDebounce";

// Every close path lands here, so the modal always reopens at defaults
// (empty search, all types, newest first, page 0).
const DEFAULT_FILTERS = { search: "", type: "", sort: "newest" };

export function FileSection({
  uploadedFiles,
  setUploadedFiles,
  selectedFileId,
  setSelectedFileId,
  handleFileUpload,
  isUploading,
}) {
  const [showFileModal, setShowFileModal] = useState(false);
  const [filePage, setFilePage] = useState(0);
  // Raw filter state drives the inputs; the query runs on `queryFilters`
  // below (search debounced 400 ms so typing can't trip the 5 req/10 s
  // rate limiter on GET /api/documents).
  const [filters, setFilters] = useState(DEFAULT_FILTERS);
  const debouncedSearch = useDebounce(filters.search);

  const openFileModal = async () => {
    setShowFileModal(true);
  };

  const closeFileModal = () => {
    setShowFileModal(false);
    setFilePage(0);
    setFilters(DEFAULT_FILTERS);
  };

  // Any filter change starts the list over at page 0.
  const applyFilter = (patch) => {
    setFilters((prev) => ({ ...prev, ...patch }));
    setFilePage(0);
  };

  const clearFilters = () => {
    setFilters(DEFAULT_FILTERS);
    setFilePage(0);
  };

  // An empty input means "no search" immediately rather than after the
  // debounce — that way a close/clear (which resets `filters.search` to "")
  // never fires a request with the previous term during the hook's settling
  // tick; the debounced value only lags while the user is actually typing.
  const appliedSearch = filters.search.trim() ? debouncedSearch.trim() : "";
  const queryFilters = {
    search: appliedSearch,
    type: filters.type,
    sort: filters.sort,
  };

  const fetchMoreDocuments = () => {
    setFilePage(filePage + 1);
  };

  const fetchPreviousDocuments = () => {
    if (filePage > 0) {
      setFilePage(filePage - 1);
    }
  };

  const handleFileChange = (event) => {
    const file = event.target.files[0];
    if (file) {
      handleFileUpload(file);
      closeFileModal();
    }
  };

  const handleSelectDocument = async (doc) => {
    closeFileModal();
    setSelectedFileId(doc.id);
    setUploadedFiles((prev) =>
      prev.some((file) => file.id === doc.id)
        ? prev
        : [
            ...prev,
            {
              id: doc.id,
              name: doc.title || String(doc.id),
              nickname: doc.title || String(doc.id),
              type: doc.mimeType,
              content: null,
            },
          ],
    );
  };

  const handleFileDelete = async (fileId) => {
    setUploadedFiles((prev) => prev.filter((file) => file.id !== fileId));
    if (selectedFileId === fileId) {
      setSelectedFileId(null);
    }
  };

  return (
    <>
      <div className="h-[30%] rounded-lg p-2 overflow-y-auto bg-specialsurface border border-muted/20">
        <div className="flex flex-row items-center justify-between mb-3 pb-2 border-b border-muted/20">
          <div className="text-xs font-semibold text-inkondark uppercase tracking-wide">
            Files
          </div>
          <button
            onClick={openFileModal}
            title="Add file"
            className="w-6 h-6 flex items-center justify-center rounded-lg text-inkondark bg-accent font-bold leading-none transition-all hover:-translate-y-0.5 active:translate-y-0.5"
          >
            +
          </button>
        </div>
        {isUploading && (
          <div
            role="status"
            aria-live="polite"
            className="mb-2 flex items-center gap-2 rounded-md border border-accept/50 bg-darkslate px-2 py-1.5 text-xs text-inkondark"
          >
            <Spinner
              size="xs"
              tone="accent"
              className="shrink-0 motion-reduce:animate-none"
            />
            Uploading document...
          </div>
        )}
        <div className="space-y-0.5">
          {uploadedFiles.length > 0 ? (
            uploadedFiles.map((file) => (
              <div
                key={file.id}
                className={`py-0.5 px-2 rounded-md text-xs flex items-center justify-between group transition-all ${
                  selectedFileId === file.id
                    ? "bg-accent text-inkondark font-medium"
                    : "hover:bg-muted/20 text-inkondark border border-muted/20"
                }`}
              >
                <ScrollingText
                  text={file.name}
                  className="flex-1 cursor-pointer"
                  onClick={() => setSelectedFileId(file.id)}
                />
                <button
                  onClick={(event) => {
                    event.stopPropagation();
                    handleFileDelete(file.id);
                  }}
                  className={`ml-2 opacity-0 group-hover:opacity-100 transition-opacity flex-shrink-0 ${
                    selectedFileId === file.id
                      ? "text-inkondark hover:text-red-500"
                      : "text-red-400 hover:text-red-500"
                  }`}
                >
                  ✕
                </button>
              </div>
            ))
          ) : (
            <div className="text-muted text-sm">No file uploaded</div>
          )}
        </div>
      </div>
      <input
        type="file"
        id="file-upload"
        className="hidden"
        accept=".pdf,.docx"
        onChange={handleFileChange}
      />
      {showFileModal && (
        <FileModal
          closeFileModal={closeFileModal}
          handleSelectDocument={handleSelectDocument}
          fetchMoreDocuments={fetchMoreDocuments}
          fetchPreviousDocuments={fetchPreviousDocuments}
          isUploading={isUploading}
          selectedFileId={selectedFileId}
          page={filePage}
          filters={filters}
          queryFilters={queryFilters}
          onSearchChange={(value) => applyFilter({ search: value })}
          onTypeChange={(value) => applyFilter({ type: value })}
          onSortChange={(value) => applyFilter({ sort: value })}
          onClearFilters={clearFilters}
        />
      )}
    </>
  );
}
