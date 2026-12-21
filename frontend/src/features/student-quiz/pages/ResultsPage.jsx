import { useContext } from "react";
import { Navigate, useLocation, useNavigate, useParams } from "react-router-dom";
import toast from "react-hot-toast";
import { AuthContext } from "../../../app/providers/AuthProvider";
import { Button } from "../../../components/ui/Button";
import { ErrorState } from "../../../components/ui/ErrorState";
import { Spinner } from "../../../components/ui/Spinner";
import { StudentTopbar } from "../components/StudentTopbar";
import { useStudentQuizSummary } from "../api/queries.js";

// Post-submission summary screen for quizzes with show_student_summary.
// StudentQuizPage lands here immediately after submitting (attemptId rides
// in router state) while grading is still running inside the submit
// request — this page polls the summary endpoint until the attempt leaves
// 'in-progress', then shows the score + remarks.
export function ResultsPage() {
  const { quizToken } = useParams();
  const location = useLocation();
  const { logout } = useContext(AuthContext);
  const navigate = useNavigate();

  // Direct visit (bookmark / refresh / flag-off) has no attempt context.
  const attemptId = location.state?.attemptId;

  const { data, error, timedOut, restart } = useStudentQuizSummary(
    quizToken,
    attemptId,
  );

  const status = data?.status;
  const grading = !status || status === "in-progress";

  const handleBack = () => navigate("/student");

  const handleLogout = async () => {
    try {
      await logout();
    } catch (err) {
      console.error(err);
      toast.error("Something went wrong while logging out");
    }
  };

  if (!attemptId) {
    return <Navigate to="/student" replace />;
  }

  return (
    <div className="min-h-dvh flex flex-col bg-canvas text-inkondark">
      <StudentTopbar onLogout={handleLogout} />

      <main className="flex flex-1 items-center justify-center p-4">
        {/* Simple square holding the grading, summary, and error states.
            Exactly one state renders — first matching branch wins. */}
        <div className="w-full max-w-md aspect-square rounded-lg border border-muted/20 bg-specialsurface p-8 flex flex-col items-center justify-center gap-4 text-center overflow-y-auto">
          {!data && error ? (
            /* nothing fetched yet and the request failed */
            <ErrorState
              message={error?.message || "Failed to load your results"}
            />
          ) : grading ? (
            timedOut ? (
              /* grading window expired with the attempt still in progress */
              <>
                <p className="font-displayAlt text-sm uppercase tracking-wide text-muted">
                  Still grading
                </p>
                <p className="text-sm text-muted">
                  Grading is taking longer than expected. You can keep waiting
                  or check again.
                </p>
                <Button variant="primary" onClick={restart}>
                  Check again
                </Button>
              </>
            ) : (
              /* grading still running (first load or polling) */
              <>
                <Spinner size="lg" />
                <p className="text-muted">
                  Grading your attempt...
                  <br />
                  Your results will appear here shortly.
                </p>
              </>
            )
          ) : status === "needs-review" ? (
            /* grading failed on the server — the teacher must grade manually */
            <>
              <p className="font-displayAlt text-sm uppercase tracking-wide text-muted">
                Needs manual grading
              </p>
              <p className="text-sm text-muted">
                Automated grading didn't finish for this attempt. Your teacher
                will review it — your score will be available once it's graded.
              </p>
            </>
          ) : status === "completed" ? (
            /* finished: score box + attempt remarks */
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
          ) : null}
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
