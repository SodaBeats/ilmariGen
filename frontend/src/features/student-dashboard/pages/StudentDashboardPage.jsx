import { useContext, useState } from "react";
import { useNavigate } from "react-router-dom";
import { AuthContext } from "../../../app/providers/AuthProvider";
import { Button } from "../../../components/ui/Button";
import { EmptyState } from "../../../components/ui/EmptyState";
import { ErrorState } from "../../../components/ui/ErrorState";
import { Pagination } from "../../../components/ui/Pagination";
import { Spinner } from "../../../components/ui/Spinner";
import { StudentDashboardLayout } from "../components/StudentDashboardLayout";
import { StudentQuizCard } from "../components/StudentQuizCard";
import { useStudentDashboardQuizzes } from "../api/queries.js";
import { useStartQuiz } from "../api/mutations.js";

const TABS = [
  { id: "todo", label: "To do" },
  { id: "completed", label: "Completed" },
  { id: "missed", label: "Missed" },
];

const EMPTY_MESSAGES = {
  todo: "No quizzes to do",
  completed: "No completed quizzes yet",
  missed: "No missed quizzes",
};

export function StudentDashboardPage() {
  const { userInfo } = useContext(AuthContext);
  const navigate = useNavigate();
  const [tab, setTab] = useState("todo");
  const [page, setPage] = useState(1);

  const { data, isPending, isError, refetch } = useStudentDashboardQuizzes({
    tab,
    page,
  });
  const startQuiz = useStartQuiz();

  // Cards hand back the whole quiz; the mutation POSTs its shareToken and
  // owns the toast/invalidate/navigate follow-up.
  const handleStart = (quiz) => startQuiz.mutate(quiz.shareToken);

  // Switching tabs resets to page 1 (the AdminUsersPage pattern).
  const handleTab = (nextTab) => {
    setTab(nextTab);
    setPage(1);
  };

  const firstName = userInfo?.first_name || userInfo?.firstName || "";
  const lastName = userInfo?.last_name || userInfo?.lastName || "";
  const displayName = [firstName, lastName].filter(Boolean).join(" ");

  const now = new Date();
  const quizzes = data?.items ?? [];

  return (
    <StudentDashboardLayout>
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <h1 className="text-xl font-display font-semibold text-inkondark">
          {displayName ? `Welcome, ${displayName}!` : "Welcome!"}
        </h1>
        <Button
          variant="primary"
          className="py-2 text-sm"
          onClick={() => navigate("/student/token")}
        >
          Input quiz token
        </Button>
      </div>

      {/* Tabs: switching resets the page (see handleTab). */}
      <div className="flex gap-1" role="tablist" aria-label="Quizzes">
        {TABS.map(({ id, label }) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            onClick={() => handleTab(id)}
            className={`rounded-md px-4 py-2 text-sm font-body transition-colors ${
              tab === id
                ? "bg-accent text-inkondark font-medium"
                : "text-muted hover:bg-mutedteal hover:text-inkondark"
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Body swaps by query state; header/tabs stay mounted. */}
      {isPending ? (
        <div className="flex items-center justify-center py-6">
          <Spinner />
        </div>
      ) : isError ? (
        <div className="flex flex-col items-center">
          <ErrorState message="Failed to load quizzes" />
          <Button
            variant="secondary"
            className="px-4 py-2 text-sm"
            onClick={() => refetch()}
          >
            Try again
          </Button>
        </div>
      ) : quizzes.length > 0 ? (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4 lg:gap-6">
            {quizzes.map((quiz) => (
              <StudentQuizCard
                key={quiz.id}
                quiz={quiz}
                now={now}
                onStart={handleStart}
                starting={startQuiz.isPending}
              />
            ))}
          </div>

          <Pagination
            page={data.page}
            totalPages={data.totalPages}
            onPageChange={setPage}
          />
        </>
      ) : (
        <div className="rounded-lg bg-surface border border-muted/20 p-4">
          <EmptyState message={EMPTY_MESSAGES[tab]} />
        </div>
      )}
    </StudentDashboardLayout>
  );
}
