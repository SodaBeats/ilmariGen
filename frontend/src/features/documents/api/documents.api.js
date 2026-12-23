/* Document list/content/upload network calls (Phase 2.3). */

import {
  ApiError,
  apiFetch,
  apiRequest,
  getApiErrorMessage,
  parseApiBody,
} from "../../../lib/api.js";

// One page of the document picker. Exported so FileModal's pagination
// controls (visibility gate + Next-button math) use the same number the
// request does — they used to hard-code 5 in two places and drift.
export const DOCUMENTS_PAGE_SIZE = 7;

export const documentsApi = {
  // list(page, { search, type, sort }) — the picker's filters. Empty/blank
  // values are omitted so an unfiltered call sends exactly the old URL
  // shape (?limit=10&offset=0); `search` arrives pre-debounced and is trimmed
  // here so "bio " and "bio" share one cache entry.
  list(page = 0, filters = {}) {
    const params = new URLSearchParams();
    params.set("limit", String(DOCUMENTS_PAGE_SIZE));
    params.set("offset", String(page * DOCUMENTS_PAGE_SIZE));

    const search = (filters.search || "").trim();
    if (search) params.set("search", search);
    if (filters.type) params.set("type", filters.type);
    if (filters.sort) params.set("sort", filters.sort);

    return apiRequest(
      `/api/documents?${params}`,
      {},
      { fallbackMessage: "Failed to fetch documents" },
    );
  },

  listAll() {
    return apiRequest(
      "/api/documents",
      {},
      {
        fallbackMessage: "Failed to fetch documents",
      },
    );
  },

  content(id) {
    return apiRequest(
      `/api/documents/${id}`,
      {},
      {
        fallbackMessage: "Failed to load this file",
      },
    );
  },

  async download(id) {
    const response = await apiFetch(`/api/documents/${id}/download`);

    if (!response.ok) {
      const payload = await parseApiBody(response);
      throw new ApiError(
        getApiErrorMessage(payload, "Failed to download this file"),
        {
          status: response.status,
          payload,
        },
      );
    }

    return {
      blob: await response.blob(),
      mimeType:
        response.headers.get("content-type")?.split(";")[0].trim() || "",
    };
  },

  async upload(file) {
    const body = new FormData();
    body.append("file", file);

    let result;
    try {
      result = await apiRequest(
        "/api/upload",
        { method: "POST", body },
        { fallbackMessage: "Failed to upload file" },
      );
    } catch (error) {
      // 5xx / transport failures carry raw internals (e.g. the embedding
      // provider's connection error) — swap in a generic message for the
      // toast. status and payload are preserved so the caller's console.error
      // still logs the real cause; 4xx (validation, authz, rate limit) keeps
      // its specific message. apiFetch already logs transport errors itself.
      const failed = !(error instanceof ApiError) || error.status >= 500;
      if (failed) {
        throw new ApiError("Failed to upload file", {
          status: error instanceof ApiError ? error.status : 0,
          payload: error instanceof ApiError ? error.payload : null,
        });
      }
      throw error;
    }

    // /api/upload answers 200 even for a handled extraction failure.
    if (result?.success === false) {
      throw new ApiError(
        result.error || result.message || "Failed to upload file",
        {
          payload: result,
        },
      );
    }

    return result;
  },
};
