/* Exam attempts page writes. Components import the hooks here, never the
   api module directly. */

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { attemptKeys } from "../../../lib/queryKeys.js";
import { examAttemptsApi } from "./examAttempts.api.js";

/** Save detailed-grading edits for one attempt. On success the detail and
    exam-list caches invalidate (drafts rebuild from the refetched detail;
    the caller syncs the header snapshot from the response totals). */
export function useSaveDetailedGrading() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ quizId, attemptId, questions }) =>
      examAttemptsApi.saveDetailedGrading(quizId, attemptId, questions),
    onSuccess: (_data, variables) => {
      queryClient.invalidateQueries({
        queryKey: attemptKeys.detail(variables.quizId, variables.attemptId),
      });
      queryClient.invalidateQueries({
        queryKey: attemptKeys.examList(variables.quizId),
      });
    },
  });
}
