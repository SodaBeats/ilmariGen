import { lazy, Suspense } from "react";
import { Routes, Route, Outlet } from "react-router-dom";
import { QuizMakerPage } from "../features/quizzes/pages/QuizMakerPage";
import { DashboardPage } from "../features/dashboard/pages/DashboardPage";
import { LoginPage } from "../features/auth/pages/LoginPage";
import { QuizzesPage } from "../features/quizzes/pages/QuizzesPage";
import { StudentTokenPage } from "../features/student-quiz/pages/StudentTokenPage";
import { StudentDashboardPage } from "../features/student-dashboard/pages/StudentDashboardPage";
import { StudentQuizPage } from "../features/student-quiz/pages/StudentQuizPage";
import { ResultsPage } from "../features/student-quiz/pages/ResultsPage";
import { ClassesPage } from "../features/classes/pages/ClassesPage";
import { ExamAttemptsPage } from "../features/exam-attempts/pages/ExamAttemptsPage";
import { AdminDashboardPage } from "../features/admin/pages/AdminDashboardPage";
import { AdminUsersPage } from "../features/admin/pages/AdminUsersPage";
import { AdminExamsPage } from "../features/admin/pages/AdminExamsPage";
import { Spinner } from "../components/ui/Spinner";
import { ErrorPage } from "./ErrorPage";
import { AwaitingVerificationPage } from "./AwaitingVerificationPage";
import { RouteError } from "./RouteError";
import { RootRedirector } from "./guards/RootRedirector";
import { RequireRole } from "./guards/RequireRole";
import { RequireVerified } from "./guards/RequireVerified";

// Phase 5.2: the results dashboard is the only chart.js consumer — lazy-load
// it so chart.js stays out of the initial bundle. The page has a named export,
// so map it to `default` for React.lazy.
const QuizResultDashboard = lazy(() =>
  import("../features/quizzes/pages/QuizResultDashboard").then((m) => ({
    default: m.QuizResultDashboard,
  })),
);

// Route table (Phase 3 step 2, behavior pass in step 3): the guards are one
// RequireRole keyed by role — logged out → /login with state.from, wrong
// role → that role's home. Teacher branches add RequireVerified inside it:
// unverified teachers → /awaiting-verification. The parent layout route
// attaches a single errorElement for the whole tree.
export function AppRoutes() {
  return (
    <Routes>
      <Route element={<Outlet />} errorElement={<RouteError />}>
        <Route path="/" element={<RootRedirector />} />

        {/* Teacher home is the dashboard. The exam workstation (the former
            /teacher) moved to /teacher/exam-workstation — ForgeQuizAction's
            pathname checks and QuizzesList's forge-modal navigations key
            off that path. */}
        <Route
          path="/teacher"
          element={
            <RequireRole role="teacher">
              <RequireVerified>
                <DashboardPage />
              </RequireVerified>
            </RequireRole>
          }
        />
        <Route
          path="/teacher/exam-workstation"
          element={
            <RequireRole role="teacher">
              <RequireVerified>
                <QuizMakerPage />
              </RequireVerified>
            </RequireRole>
          }
        />
        <Route
          path="/teacher/quizzes"
          element={
            <RequireRole role="teacher">
              <RequireVerified>
                <QuizzesPage />
              </RequireVerified>
            </RequireRole>
          }
        />
        <Route
          path="/teacher/quizzes/:quizId"
          element={
            <RequireRole role="teacher">
              <RequireVerified>
                {/* Matches the dashboard's own h-screen bg-canvas root */}
                <Suspense
                  fallback={
                    <div className="flex h-screen items-center justify-center bg-canvas">
                      <Spinner />
                    </div>
                  }
                >
                  <QuizResultDashboard />
                </Suspense>
              </RequireVerified>
            </RequireRole>
          }
        />
        {/* Exam attempts for one quiz — exam + list come from the API (the
            detail modal still runs off the mock generator until its phase).
            Ranked above the bare :quizId route by specificity regardless of
            order. */}
        <Route
          path="/teacher/quizzes/:quizId/attempts"
          element={
            <RequireRole role="teacher">
              <RequireVerified>
                <ExamAttemptsPage />
              </RequireVerified>
            </RequireRole>
          }
        />
        <Route
          path="/teacher/classes"
          element={
            <RequireRole role="teacher">
              <RequireVerified>
                <ClassesPage />
              </RequireVerified>
            </RequireRole>
          }
        />
        {/* Unverified teachers park here (RequireVerified sends them).
            RequireRole keeps logged-out visitors (→ /login with state.from)
            and other roles (→ their own home) out; a teacher who is already
            verified is bounced back to /teacher by the page itself. */}
        <Route
          path="/awaiting-verification"
          element={
            <RequireRole role="teacher">
              <AwaitingVerificationPage />
            </RequireRole>
          }
        />
        {/* Student home is the dashboard now; the token-entry page moved to
            /student/token (the dashboard's "Input quiz token" button sends
            students there). The student-home path stays /student, so
            RequireRole/RootRedirector/LoginPage redirects are unchanged. */}
        <Route
          path="/student"
          element={
            <RequireRole role="student">
              <StudentDashboardPage />
            </RequireRole>
          }
        />
        <Route
          path="/student/token"
          element={
            <RequireRole role="student">
              <StudentTokenPage />
            </RequireRole>
          }
        />
        <Route
          path="/student/quiz/:quizToken"
          element={
            <RequireRole role="student">
              <StudentQuizPage />
            </RequireRole>
          }
        />
        {/* Post-submission summary (show_student_summary). More specific
            than /student, same :quizToken param as the quiz route. */}
        <Route
          path="/student/results/:quizToken"
          element={
            <RequireRole role="student">
              <ResultsPage />
            </RequireRole>
          }
        />
        {/* Admin panel — three sections under /admin, all behind the same
            RequireRole keyed by role="admin" (admin home = /admin). */}
        <Route
          path="/admin"
          element={
            <RequireRole role="admin">
              <AdminDashboardPage />
            </RequireRole>
          }
        />
        <Route
          path="/admin/users"
          element={
            <RequireRole role="admin">
              <AdminUsersPage />
            </RequireRole>
          }
        />
        <Route
          path="/admin/exams"
          element={
            <RequireRole role="admin">
              <AdminExamsPage />
            </RequireRole>
          }
        />
        <Route path="/login" element={<LoginPage />} />
        <Route path="/error" element={<ErrorPage />} />
      </Route>
    </Routes>
  );
}
