/* Student attempt writes (Phase 2.3–2.4). */

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { studentDashboardKeys } from "../../../lib/queryKeys.js";
import { studentQuizApi } from "./studentQuiz.api.js";

export function useSubmitStudentQuiz() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (payload) => studentQuizApi.submit(payload),
    // Submission moves the quiz between dashboard tabs (todo → completed,
    // attemptsUsed/best score change) — and the flagged needs-review 500
    // still counts server-side, so invalidate on settle, not just success.
    // The student lands on /student (or results) before this settles, so
    // this also refreshes the already-mounted dashboard query.
    onSettled: () => {
      queryClient.invalidateQueries({
        queryKey: studentDashboardKeys.all,
      });
    },
  });
}

export function useDeleteStudentQuizAttempt() {
  return useMutation({
    mutationFn: (quizToken) => studentQuizApi.deleteAttempt(quizToken),
  });
}

export function useRequestQuizAccess() {
  return useMutation({
    mutationFn: (token) => studentQuizApi.requestAccess(token),
    // The token page shows a specific "used up all attempts" message.
    meta: { skipGlobalError: true },
  });
}
