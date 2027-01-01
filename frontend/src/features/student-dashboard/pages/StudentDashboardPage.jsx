import { useContext, useState } from "react";
import { useNavigate } from "react-router-dom";
import { AuthContext } from "../../../app/providers/AuthProvider";
import { Button } from "../../../components/ui/Button";
import { EmptyState } from "../../../components/ui/EmptyState";
import { Pagination } from "../../../components/ui/Pagination";
import { StudentDashboardLayout } from "../components/StudentDashboardLayout";
import { StudentQuizCard } from "../components/StudentQuizCard";
import { MOCK_QUIZZES } from "../lib/mockData";

const PAGE_SIZE = 10;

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

// A quiz sits in exactly one tab: any attempt → Completed; no attempts and
// not past due → To do; no attempts and past due → Missed.
function getQuizTab(quiz, now) {
  if (quiz.attemptsUsed > 0) return "completed";
  return new Date(quiz.dueDate) > now ? "todo" : "missed";
}

// To do: nearest due date first. Completed: most recent attempt first.
// Missed: most recently due first.
const SORTERS = {
  todo: (a, b) => new Date(a.dueDate) - new Date(b.dueDate),
  completed: (a, b) => new Date(b.lastAttemptAt) - new Date(a.lastAttemptAt),
  missed: (a, b) => new Date(b.dueDate) - new Date(a.dueDate),
};

export function StudentDashboardPage() {
  const { userInfo } = useContext(AuthContext);
  const navigate = useNavigate();
  const [tab, setTab] = useState("todo");
  const [page, setPage] = useState(1);

  // Switching tabs resets to page 1 (the AdminUsersPage pattern).
  const handleTab = (nextTab) => {
    setTab(nextTab);
    setPage(1);
  };

  const firstName = userInfo?.first_name || userInfo?.firstName || "";
  const lastName = userInfo?.last_name || userInfo?.lastName || "";
  const displayName = [firstName, lastName].filter(Boolean).join(" ");

  const now = new Date();
  const quizzes = MOCK_QUIZZES.filter((quiz) => getQuizTab(quiz, now) === tab).sort(
    SORTERS[tab],
  );
  const totalPages = Math.max(1, Math.ceil(quizzes.length / PAGE_SIZE));
  const pageQuizzes = quizzes.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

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

      {pageQuizzes.length > 0 ? (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4 lg:gap-6">
            {pageQuizzes.map((quiz) => (
              <StudentQuizCard key={quiz.id} quiz={quiz} now={now} />
            ))}
          </div>

          {totalPages > 1 && (
            <Pagination page={page} totalPages={totalPages} onPageChange={setPage} />
          )}
        </>
      ) : (
        <div className="rounded-lg bg-surface border border-muted/20 p-4">
          <EmptyState message={EMPTY_MESSAGES[tab]} />
        </div>
      )}
    </StudentDashboardLayout>
  );
}
