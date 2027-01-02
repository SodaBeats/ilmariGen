import { useState, useContext, useCallback, useEffect } from "react";
import {
  useParams,
  useNavigate,
  useBeforeUnload,
  Navigate,
} from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import toast from "react-hot-toast";
import { LoadingScreen } from "../../../components/layout/LoadingScreen";
import { AuthContext } from "../../../app/providers/AuthProvider";
import { StudentTopbar } from "../components/StudentTopbar";
import { StudentQuizWarnings } from "../components/StudentQuizWarnings";
import { StudentQuizStage } from "../components/StudentQuizStage";
import {
  useDeleteStudentQuizAttempt,
  useSubmitStudentQuiz,
} from "../api/mutations.js";
import { useStudentQuiz } from "../api/queries.js";
import { attemptKeys } from "../../../lib/queryKeys.js";
import {
  loadProgress,
  saveProgress,
  clearAttempt,
  markAttemptClosed,
  isAttemptClosed,
  getQuestionTimeRemainingMs,
} from "../lib/attemptStorage.js";

export function StudentQuizPage() {
  // ----------------------------------------------------------------
  // STATES AND FRIENDS
  // ----------------------------------------------------------------
  const { quizToken } = useParams();
  const { logout } = useContext(AuthContext);
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  // one read/parse of this attempt's saved progress seeds all three states
  const [initialProgress] = useState(() => loadProgress(quizToken));
  const [answers, setAnswers] = useState(initialProgress.answers);
  const [selectedQuestionIndex, setSelectedQuestionIndex] = useState(
    initialProgress.selectedQuestionIndex,
  );
  const [answeredQuestions, setAnsweredQuestions] = useState(
    initialProgress.answeredQuestions,
  );
  const [showExitWarning, setShowExitWarning] = useState(false);
  const [showLogoutWarning, setShowLogoutWarning] = useState(false);

  // Fetch quiz data
  const { data: quizData, isLoading, error } = useStudentQuiz(quizToken);

  // Extract quiz data for readability
  const quiz = quizData?.quiz;
  const questions = quizData?.questions;
  const attemptId = quizData?.attemptId;
  const attemptCount = quizData?.totalAttempts;
  const maxAttempts = quiz?.maxAttempts;
  const selectedQuestion = questions?.[selectedQuestionIndex] || null;

  // Intercept backward navigation: if navigating back, ask user to stay
  // or submit quiz before navigation
  useEffect(() => {
    window.history.pushState(null, "", window.location.href);

    const handlePopState = () => {
      window.history.pushState(null, "", window.location.href);
      setShowExitWarning(true);
    };

    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, []);

  // ----------------------------------------------------------
  // MUTATION FUNCTIONS
  // ----------------------------------------------------------
  const submitQuizMutation = useSubmitStudentQuiz();

  const deleteAttemptMutation = useDeleteStudentQuizAttempt();

  const handleQuestionSelect = (index) => {
    if (
      index < selectedQuestionIndex &&
      questions?.[index] &&
      getQuestionTimeRemainingMs({
        attemptId,
        questionId: questions[index].id,
        timeLimit: questions[index].timeLimit,
      }) <= 0
    ) {
      return;
    }

    setSelectedQuestionIndex(index);
    saveProgress(quizToken, {
      answers,
      selectedQuestionIndex: index,
      answeredQuestions,
    });
  };

  const handlePrev = () => {
    if (selectedQuestionIndex <= 0) return;

    const previousQuestion = questions[selectedQuestionIndex - 1];
    if (
      getQuestionTimeRemainingMs({
        attemptId,
        questionId: previousQuestion.id,
        timeLimit: previousQuestion.timeLimit,
      }) <= 0
    ) {
      return;
    }

    const nextIndex = selectedQuestionIndex - 1;
    setSelectedQuestionIndex(nextIndex);
    saveProgress(quizToken, {
      answers,
      selectedQuestionIndex: nextIndex,
      answeredQuestions,
    });
  };
  const handleNext = () => {
    if (!questions || selectedQuestionIndex >= questions.length - 1) return;

    const nextIndex = selectedQuestionIndex + 1;
    setSelectedQuestionIndex(nextIndex);
    saveProgress(quizToken, {
      answers,
      selectedQuestionIndex: nextIndex,
      answeredQuestions,
    });
  };

  const handleAnswerChange = (ans) => {
    const updatedAnswers = { ...answers, [selectedQuestion.id]: ans };
    const updatedAnsweredQuestions = new Set(answeredQuestions);
    updatedAnsweredQuestions.add(selectedQuestion.id);

    setAnswers(updatedAnswers);
    setAnsweredQuestions(updatedAnsweredQuestions);
    saveProgress(quizToken, {
      answers: updatedAnswers,
      selectedQuestionIndex,
      answeredQuestions: updatedAnsweredQuestions,
    });
  };

  // auto advance to next question when time runs out
  // auto submit if there is no next question
  const handleTimeout = () => {
    if (selectedQuestionIndex < questions.length - 1) {
      setSelectedQuestionIndex((prev) => prev + 1);
    } else {
      handleQuizSubmit();
    }
  };

  // warn before closing or refreshing tab
  useBeforeUnload(
    useCallback((e) => {
      e.preventDefault();
    }, []),
  );

  // src/pages/student/QuizAttempt.jsx (or wherever handleQuizSubmit lives)
  // showResults: false keeps the old "just leave" behavior for the exit /
  // logout warning paths — only the submit button and the timeout auto-submit
  // relocate to the results page when the quiz has show_student_summary.
  const handleQuizSubmit = async ({ showResults = true } = {}) => {
    toast.success("Attempt received!");
    const wantsSummary =
      showResults && quiz?.misc?.show_student_summary === true;
    markAttemptClosed(attemptId);
    navigate(
      wantsSummary ? `/student/results/${quizToken}` : "/student",
      wantsSummary
        ? { replace: true, state: { attemptId } }
        : { replace: true },
    );
    try {
      await submitQuizMutation.mutateAsync({
        questions,
        answers,
        quiz,
        attemptId,
      });
    } catch (error) {
      console.error(error);
      toast.error(
        "We couldn't submit your attempt. It was flagged for your teacher to review.",
      );
    } finally {
      clearAttempt({
        quizToken,
        attemptId,
        questionIds: questions.map((question) => question.id),
      });
      // Drop the cached in-progress payload so a later (re-)entry refetches
      // the backend state instead of resurrecting this attempt from cache
      queryClient.removeQueries({ queryKey: attemptKeys.quiz(quizToken) });
    }
  };

  const hasActiveQuizProgress = () => {
    const { answers: savedAnswers } = loadProgress(quizToken);

    return Boolean(
      attemptId ||
      Object.keys(savedAnswers).length > 0 ||
      answeredQuestions.size > 0,
    );
  };

  const deleteAttempt = () => {
    markAttemptClosed(attemptId);
    deleteAttemptMutation.mutate(quizToken, {
      onSuccess: () => {
        clearAttempt({
          quizToken,
          attemptId,
          questionIds: questions.map((question) => question.id),
        });
        navigate("/student");
      },
      onError: (deleteError) =>
        console.error("Failed delete attempt", deleteError),
    });
  };

  const handleLogout = async () => {
    if (hasActiveQuizProgress()) {
      return setShowLogoutWarning(true);
    }
    try {
      await logout();
    } catch (err) {
      console.error(err);
      toast.error("Something went wrong while logging out");
    }
  };

  const submitAndLogout = async () => {
    try {
      await handleQuizSubmit({ showResults: false });
      await logout();
    } catch (err) {
      console.error(err);
      toast.error("Something went wrong on submit and logout");
    }
  };

  // -------------------------------------------------------------------
  // ERROR BOUNDARIES
  // -------------------------------------------------------------------
  if (isLoading) {
    return <LoadingScreen fullScreen />;
  }

  if (submitQuizMutation.isPending) {
    return <LoadingScreen fullScreen message="Submitting your exam..." />;
  }

  if (error) {
    return (
      <div className="h-dvh flex items-center justify-center bg-canvas text-inkondark">
        <div className="text-center">
          <p className="text-red-400">{error?.message}</p>
          <button
            onClick={() => {
              deleteAttempt();
            }}
            className="mt-4 bg-accept text-inkondark hover:bg-green-600 font-display font-bold px-4 py-2 rounded-md transition-all hover:-translate-y-0.5 active:translate-y-0.5"
          >
            Back to Student Page
          </button>
        </div>
      </div>
    );
  }

  // Browser Back can land here again via the trap entries pushed above
  // (submit's `replace` cannot remove them). A legitimate entry always
  // has an open in-progress attempt — submitted or never-started attempts
  // bounce back to the dashboard instead of rendering the quiz again.
  if (!attemptId || isAttemptClosed(attemptId)) {
    return <Navigate to="/student" replace />;
  }

  return (
    <div className="min-h-dvh flex flex-col bg-canvas text-inkondark lg:h-dvh lg:min-h-0 lg:overflow-hidden">
      <StudentTopbar onLogout={handleLogout} />
      <StudentQuizWarnings
        showExitWarning={showExitWarning}
        setShowExitWarning={setShowExitWarning}
        onSubmitAndExit={() => {
          setShowExitWarning(false);
          handleQuizSubmit({ showResults: false });
        }}
        showLogoutWarning={showLogoutWarning}
        setShowLogoutWarning={setShowLogoutWarning}
        onSubmitAndLogout={() => {
          setShowLogoutWarning(false);
          submitAndLogout();
        }}
      />
      <StudentQuizStage
        questions={questions}
        onQuestionSelect={handleQuestionSelect}
        selectedQuestionIndex={selectedQuestionIndex}
        answeredQuestions={answeredQuestions}
        onQuizSubmit={handleQuizSubmit}
        selectedQuestion={selectedQuestion}
        onPrev={handlePrev}
        onNext={handleNext}
        answers={answers}
        onAnswerChange={handleAnswerChange}
        onTimeout={handleTimeout}
        attemptCount={attemptCount}
        maxAttempts={maxAttempts}
        attemptId={attemptId}
      />
    </div>
  );
}
