/* Student-dashboard writes. Mirrors StudentTokenPage's submit handling:
   this flow owns its toasts, so it opts out of the global mutation-error
   toast (meta.skipGlobalError) rather than surfacing the failure twice. */

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import toast from "react-hot-toast";
import { studentDashboardKeys } from "../../../lib/queryKeys.js";
import { studentDashboardApi } from "./studentDashboard.api.js";

/** Start/Retake a quiz by shareToken: POSTs quiz-access (creates the
    attempt row), then navigates to the quiz page. On failure the student
    stays on the dashboard and sees the server's message. */
export function useStartQuiz() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  return useMutation({
    mutationFn: (shareToken) => studentDashboardApi.startQuiz(shareToken),
    meta: { skipGlobalError: true },
    onSuccess: (data) => {
      toast.success("Quiz found! Starting...");
      queryClient.invalidateQueries({
        queryKey: studentDashboardKeys.all,
      });
      navigate(`/student/quiz/${data.shareToken}`);
    },
    onError: (error) => {
      toast.error(error.message || "Something went wrong");
    },
  });
}
