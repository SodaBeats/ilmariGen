/* Document reads (Phase 2.3). */

import { useQuery } from "@tanstack/react-query";
import { docKeys } from "../../../lib/queryKeys.js";
import { documentsApi } from "./documents.api.js";

// filters = { search, type, sort } (see DocumentFilters). The key hashes
// structurally, so callers may pass a fresh object literal each render.
export function useDocuments(page = 0, filters = {}) {
  return useQuery({
    queryKey: docKeys.list({ page, ...filters }),
    queryFn: () => documentsApi.list(page, filters),
  });
}

export function useAllDocuments({ enabled = true } = {}) {
  return useQuery({
    queryKey: docKeys.allList,
    queryFn: documentsApi.listAll,
    enabled,
  });
}

export function useDocumentContent(id, { enabled = true } = {}) {
  return useQuery({
    queryKey: docKeys.content(id),
    queryFn: () => documentsApi.content(id),
    enabled: Boolean(id) && enabled,
  });
}

export function useDocumentDownload(id, { enabled = true } = {}) {
  return useQuery({
    queryKey: docKeys.download(id),
    queryFn: () => documentsApi.download(id),
    enabled: Boolean(id) && enabled,
  });
}
