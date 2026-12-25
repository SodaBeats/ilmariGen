/* Student attempt reads (Phase 2.3). */

import { useCallback, useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { attemptKeys } from "../../../lib/queryKeys.js";
import { studentQuizApi } from "./studentQuiz.api.js";

export function useStudentQuiz(quizToken) {
  return useQuery({
    queryKey: attemptKeys.quiz(quizToken),
    queryFn: () => studentQuizApi.fetch(quizToken),
    enabled: Boolean(quizToken),
    // Keep the in-progress attempt from refetching itself mid-quiz.
    refetchOnReconnect: false,
  });
}

// Grading runs inside the submit request, so right after submitting the
// attempt is still 'in-progress'. Poll until it leaves that state (or we
// hit the timeout window), then hand the final state to the results page.
const SUMMARY_POLL_INTERVAL_MS = 3000;
const SUMMARY_TIMEOUT_MS = 120_000;

// Student results page: score + generated attempt remarks.
// Returns the query plus { timedOut, restart } for the wait/timeout UX.
export function useStudentQuizSummary(quizToken, attemptId) {
  const startedAtRef = useRef(null);
  const [timedOut, setTimedOut] = useState(false);

  // Stamp the grading-window start outside render (react-hooks/purity:
  // Date.now() is impure). Declared before useQuery so every interval /
  // timeout callback below sees a non-null stamp.
  useEffect(() => {
    startedAtRef.current ??= Date.now();
  }, []);

  const query = useQuery({
    queryKey: attemptKeys.summary(quizToken, attemptId),
    queryFn: () => studentQuizApi.fetchSummary(quizToken, attemptId),
    enabled: Boolean(quizToken && attemptId),
    refetchInterval: (q) => {
      if (timedOut) return false;
      // stop asking for good once the grading window has passed
      if (
        startedAtRef.current !== null &&
        Date.now() - startedAtRef.current >= SUMMARY_TIMEOUT_MS
      )
        return false;
      // terminal states stop the poll
      const status = q.state.data?.status;
      if (status && status !== "in-progress") return false;
      // hard failure with nothing to show → the page renders ErrorState;
      // a blip that left data behind keeps polling (it may recover)
      if (q.state.status === "error" && !q.state.data) return false;
      return SUMMARY_POLL_INTERVAL_MS;
    },
  });

  // Arm the give-up timer only while grading is actually still running.
  useEffect(() => {
    if (timedOut || query.data?.status !== "in-progress") return;
    if (startedAtRef.current === null) return;
    const remaining = SUMMARY_TIMEOUT_MS - (Date.now() - startedAtRef.current);
    if (remaining <= 0) {
      setTimedOut(true);
      return;
    }
    const timer = setTimeout(() => setTimedOut(true), remaining);
    return () => clearTimeout(timer);
  }, [query.data?.status, timedOut]);

  // Timeout state's "Check again" button: fresh window, fresh poll.
  const restart = useCallback(() => {
    startedAtRef.current = Date.now();
    setTimedOut(false);
    query.refetch();
  }, [query]);

  return { ...query, timedOut, restart };
}
