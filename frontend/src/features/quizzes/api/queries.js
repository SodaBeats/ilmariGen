/* Quiz reads (Phase 2.3). Hooks own the cache keys so no component does. */

import { useQuery } from "@tanstack/react-query";
import { quizKeys, tokenUsageKeys } from "../../../lib/queryKeys.js";
import { quizzesApi } from "./quizzes.api.js";
import { tokenUsageApi } from "./tokenUsage.api.js";

/** Unpaginated quiz list (quizzes page). */
export function useQuizzes() {
  return useQuery({
    queryKey: quizKeys.list(),
    queryFn: quizzesApi.list,
  });
}

// filters = { search, status, access, sort } — APPLIED values only (the
// caller debounces the search). The key hashes structurally, so callers may
// pass a fresh object literal each render; with no filters the key (and the
// URL) are exactly what SelectQuizModal has always used.
export function usePagedQuizzes(page, filters = {}) {
  return useQuery({
    queryKey: quizKeys.list({ page, ...filters }),
    queryFn: () => quizzesApi.listPaged(page, filters),
  });
}

export function useQuizQuestions(quizId, { enabled = true } = {}) {
  return useQuery({
    queryKey: quizKeys.questions(quizId),
    queryFn: () => quizzesApi.questions(quizId),
    enabled: Boolean(quizId) && enabled,
  });
}

export function useQuizDashboard(quizId) {
  return useQuery({
    queryKey: quizKeys.dashboard(quizId),
    queryFn: () => quizzesApi.dashboard(quizId),
    enabled: Boolean(quizId),
    retry: false,
  });
}

/** Today's embedding/generation token budget for the current teacher. */
export function useTokenUsage() {
  return useQuery({
    queryKey: tokenUsageKeys.usage,
    queryFn: tokenUsageApi.get,
  });
}
