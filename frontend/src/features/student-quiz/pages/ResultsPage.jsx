import { useContext } from "react";
import { useNavigate, useParams } from "react-router-dom";
import toast from "react-hot-toast";
import { AuthContext } from "../../../app/providers/AuthProvider";
import { Button } from "../../../components/ui/Button";
import { ErrorState } from "../../../components/ui/ErrorState";
import { Spinner } from "../../../components/ui/Spinner";
import { StudentTopbar } from "../components/StudentTopbar";
import { useStudentQuizSummary } from "../api/queries.js";

// Post-submission summary screen for quizzes with show_student_summary —
// the student lands here after submitting (redirect wiring is a later task).
// The summary endpoint is a STUB contract (see studentQuiz.api.js), so until
// the backend implements it this page renders its error state.
export function ResultsPage() {
  const { quizToken } = useParams();
  const { logout } = useContext(AuthContext);
  const navigate = useNavigate();
  const { data, isLoading, error } = useStudentQuizSummary(quizToken);

  const handleBack = () => navigate("/student");

  const handleLogout = async () => {
    try {
      await logout();
    } catch (err) {
      console.error(err);
      toast.error("Something went wrong while logging out");
    }
  };

  return (
    <div className="min-h-dvh flex flex-col bg-canvas text-inkondark">
      <StudentTopbar onLogout={handleLogout} />

      <main className="flex flex-1 items-center justify-center p-4">
        {/* Simple square holding the summary, loading, and error states */}
        <div className="w-full max-w-md aspect-square rounded-lg border border-muted/20 bg-specialsurface p-8 flex flex-col items-center justify-center gap-4 text-center overflow-y-auto">
          {isLoading && (
            <>
              <Spinner size="lg" />
              <p className="text-muted">Loading your results...</p>
            </>
          )}

          {!isLoading && error && (
            <ErrorState
              message={error?.message || "Failed to load your results"}
            />
          )}

          {!isLoading && !error && data && (
            <>
              <p className="font-displayAlt text-sm uppercase tracking-wide text-muted">
                Your score
              </p>
              <p className="font-display text-5xl font-bold">
                {data.score
                  ? `${data.score.earned} / ${data.score.total}`
                  : "—"}
              </p>
              <div className="w-full border-t border-muted/20 pt-4">
                {data.summary ? (
                  <p className="whitespace-pre-line text-sm leading-relaxed">
                    {data.summary}
                  </p>
                ) : (
                  <p className="text-sm text-muted">
                    No summary available for this attempt
                  </p>
                )}
              </div>
            </>
          )}
        </div>
      </main>

      <div className="flex justify-center gap-3 pb-8">
        <Button variant="primary" onClick={handleBack}>
          Back to Student Page
        </Button>
        <Button variant="danger" onClick={handleLogout}>
          Logout
        </Button>
      </div>
    </div>
  );
}
