/* Student-dashboard reads. The hook owns the cache key so no component
   does; call sites inherit the global query defaults (no per-call
   staleTime / refetchOnWindowFocus overrides). */

import { useQuery } from "@tanstack/react-query";
import { studentDashboardKeys } from "../../../lib/queryKeys.js";
import { studentDashboardApi } from "./studentDashboard.api.js";

/** One tab of the student's dashboard, server-paginated (`tab`, `page`). */
export function useStudentDashboardQuizzes({ tab, page }) {
  return useQuery({
    queryKey: studentDashboardKeys.list({ tab, page }),
    queryFn: () => studentDashboardApi.fetchDashboard({ tab, page }),
  });
}
