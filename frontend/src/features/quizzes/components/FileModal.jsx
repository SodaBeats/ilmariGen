// src/features/quizzes/components/FileModal.jsx
import { useDocuments } from "../../documents/api/queries.js";
import { DOCUMENTS_PAGE_SIZE } from "../../documents/api/documents.api.js";
import { Modal } from "../../../components/ui/Modal";
import { EmptyState } from "../../../components/ui/EmptyState";
import { ErrorState } from "../../../components/ui/ErrorState";

// Shared by all three panel states (loading / error / main) so the width
// can't drift between them. Wider than the old `w-96`: the filter row needs
// room for search + two selects + Clear on a single line.
const PANEL_CLASS =
  "modal-panel border-2 border-muted w-[34rem] max-w-[calc(100vw-2rem)] max-h-[80vh] overflow-y-auto p-6";

// ------------------------------------------------------------------------------------
// SUB COMPONENT: File picker/upload modal
// -------------------------------------------------------------------------------------
export function FileModal({
  closeFileModal,
  handleSelectDocument,
  fetchMoreDocuments,
  fetchPreviousDocuments,
  isUploading,
  selectedFileId,
  page,
  filters,
  queryFilters,
  onSearchChange,
  onTypeChange,
  onSortChange,
  onClearFilters,
}) {
  const { data, isFetching, isPending, error } = useDocuments(
    page,
    queryFilters,
  );

  const totalDocuments = data?.totalDocuments || data?.total || 0;
  const rows = data?.documents?.length || 0;
  const filtersActive = Boolean(queryFilters.search || queryFilters.type);

  // Full-panel states only while there is nothing to show yet: once `data`
  // exists the list stays mounted through refetches, so the search input
  // never unmounts (and loses focus / typed text) mid-typing.
  if (error && !data) {
    return (
      <Modal onClose={closeFileModal} panelClassName={PANEL_CLASS}>
        <div className="flex justify-between items-center mb-4">
          <h2 className="text-xl font-display font-semibold text-inkondark">
            My Documents
          </h2>
          <button
            onClick={closeFileModal}
            className="text-red-500 hover:text-red-700 text-2xl leading-none"
          >
            ×
          </button>
        </div>
        <div className="space-y-2 mb-6">
          <ErrorState message="Something went wrong while fetching documents" />
        </div>
      </Modal>
    );
  }

  if (isPending || !data) {
    return (
      <Modal onClose={closeFileModal} panelClassName={PANEL_CLASS}>
        <div className="flex justify-between items-center mb-4">
          <h2 className="text-xl font-display font-semibold text-inkondark">
            My Documents
          </h2>
          <button
            onClick={closeFileModal}
            className="text-red-500 hover:text-red-700 text-2xl leading-none"
          >
            ×
          </button>
        </div>
        <div className="space-y-2 mb-6">
          <p className="text-muted text-center py-4">Fetching...</p>
        </div>
      </Modal>
    );
  }

  return (
    <Modal onClose={closeFileModal} panelClassName={PANEL_CLASS}>
      <div className="flex justify-between items-center mb-4">
        <h2 className="text-xl font-display font-semibold text-inkondark">
          My Documents
        </h2>
        <button
          onClick={closeFileModal}
          className="text-red-500 hover:text-red-700 text-2xl leading-none"
        >
          ×
        </button>
      </div>

      {/* Filter row: search on the left, type/sort/Clear on the right */}
      <div className="flex items-center gap-2 mb-4">
        <input
          type="search"
          value={filters.search}
          onChange={(event) => onSearchChange(event.target.value)}
          placeholder="Search documents…"
          aria-label="Search documents"
          className="input-well min-w-0 flex-1 px-3 py-2 text-inkondark"
        />
        <select
          value={filters.type}
          onChange={(event) => onTypeChange(event.target.value)}
          aria-label="Filter by file type"
          className="input-well px-2 py-2 text-inkondark"
        >
          <option value="">All types</option>
          <option value="pdf">PDF</option>
          <option value="docx">DOCX</option>
        </select>
        <select
          value={filters.sort}
          onChange={(event) => onSortChange(event.target.value)}
          aria-label="Sort documents"
          className="input-well px-2 py-2 text-inkondark"
        >
          <option value="newest">Newest</option>
          <option value="oldest">Oldest</option>
        </select>
        <button
          onClick={onClearFilters}
          disabled={!filtersActive}
          className="btn-secondary px-3 py-2 text-xs disabled:opacity-50 disabled:cursor-not-allowed"
          title="Clear filters"
        >
          Clear
        </button>
      </div>

      {/* Refetch feedback: the list (and the search input) stay mounted */}
      {isFetching && (
        <p role="status" className="text-muted text-xs mb-2">
          Updating…
        </p>
      )}
      {error && (
        <p className="text-red-400 text-xs mb-2">{error.message}</p>
      )}

      <div className="space-y-2 mb-6">
        {rows > 0 ? (
          data.documents.map((doc) => (
            <div
              key={doc.id}
              onClick={() => handleSelectDocument(doc)}
              className={`p-1.5 rounded-md text-xs cursor-pointer transition-all truncate ${
                selectedFileId === doc.id
                  ? "bg-accent text-inkondark font-semibold "
                  : "hover:bg-muted/20 text-inkondark border border-muted/20"
              }`}
            >
              <span className="truncate">
                {doc.title || `Document ${doc.id}` || "Untitled"}
              </span>
            </div>
          ))
        ) : (
          <EmptyState
            message={
              filtersActive
                ? "No documents match your filters"
                : "No documents found"
            }
          />
        )}
      </div>

      {/* Pagination Controls. `totalDocuments` is the UNFILTERED count, so a
          filtered page can hold fewer than a full page of rows while the
          total still says there's more — a short page means the end. */}
      {totalDocuments > DOCUMENTS_PAGE_SIZE && (
        <div className="flex items-center justify-center gap-4 mb-4 pt-4">
          <button
            onClick={fetchPreviousDocuments}
            disabled={page === 0}
            className="btn-secondary py-2"
            title="Previous page"
          >
            ← Prev
          </button>
          <span className="text-muted text-sm">Page {page + 1}</span>
          <button
            onClick={fetchMoreDocuments}
            disabled={
              rows < DOCUMENTS_PAGE_SIZE ||
              page * DOCUMENTS_PAGE_SIZE + rows >= totalDocuments
            }
            className="btn-secondary py-2"
            title="Next page"
          >
            Next →
          </button>
        </div>
      )}

      <div className="pt-4">
        <button
          onClick={() => document.getElementById("file-upload").click()}
          disabled={isUploading}
          className="w-full btn-primary py-2 transition-all disabled:opacity-50 disabled:cursor-not-allowed hover:-translate-y-0.5 active:translate-y-0.5"
        >
          {isUploading ? "Uploading..." : "Upload new document"}
        </button>
      </div>
    </Modal>
  );
}
