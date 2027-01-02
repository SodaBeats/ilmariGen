// Characterization test for the student quiz submit payload (plan.md §0.4.1).
// It locks the contract that StudentQuizPage.handleQuizSubmit passes to the
// student-quiz API — { questions, answers, quiz, attemptId } — so the Phase 2
// service extraction / useMutation conversion can't silently change the
// request body the backend receives.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, renderHook, act, screen, waitFor, fireEvent } from "@testing-library/react";
import { MemoryRouter, Routes, Route, useLocation, useParams } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { StudentQuizPage } from "../features/student-quiz/pages/StudentQuizPage";
import { AuthContext } from "../app/providers/AuthProvider";
import { ThemeProvider } from "../app/providers/ThemeProvider";
import { studentQuizApi } from "../features/student-quiz/api/studentQuiz.api";
import { useSubmitStudentQuiz } from "../features/student-quiz/api/mutations.js";
import { studentDashboardKeys } from "../lib/queryKeys.js";
import {
  progressKey,
  timerKey,
  loadProgress,
} from "../features/student-quiz/lib/attemptStorage";

vi.mock("../features/student-quiz/api/studentQuiz.api", () => ({
  studentQuizApi: {
    fetch: vi.fn(),
    submit: vi.fn(),
    deleteAttempt: vi.fn(),
    fetchSummary: vi.fn(),
  },
}));

const QUIZ_TOKEN = "TOKEN1";

const quiz = { id: "quiz-1", title: "Fixture Quiz", maxAttempts: 3 };
const questions = [
  {
    id: "question-1",
    questionText: "Which option is Beta?",
    questionType: "multiple-choice",
    optionA: "Alpha",
    optionB: "Beta",
    optionC: "Gamma",
    optionD: "Delta",
    // 0 so StudentTimeLimit starts no interval and never auto-submits
    timeLimit: 0,
  },
];
const attemptId = "att-1";

const logout = vi.fn();

// Stands in for ResultsPage so this file tests only the navigation contract
// (destination + router state), not the results rendering itself — which
// lives in results-page.test.jsx.
function ResultsProbe() {
  const { quizToken } = useParams();
  const location = useLocation();
  return (
    <div>{`results:${quizToken}:${JSON.stringify(location.state ?? null)}`}</div>
  );
}

function renderStudentQuizPage() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const authValue = {
    logout,
    token: "test-token",
    userInfo: { role: "student" },
    loading: false,
  };

  return render(
    <ThemeProvider>
      <AuthContext.Provider value={authValue}>
        <QueryClientProvider client={queryClient}>
          <MemoryRouter initialEntries={[`/student/quiz/${QUIZ_TOKEN}`]}>
            <Routes>
              <Route
                path="/student/quiz/:quizToken"
                element={<StudentQuizPage />}
              />
              <Route path="/student" element={<div>student home</div>} />
              <Route
                path="/student/results/:quizToken"
                element={<ResultsProbe />}
              />
            </Routes>
          </MemoryRouter>
        </QueryClientProvider>
      </AuthContext.Provider>
    </ThemeProvider>,
  );
}

beforeEach(() => {
  sessionStorage.clear();
  logout.mockReset();
  studentQuizApi.fetch.mockResolvedValue({
    quiz,
    questions,
    attemptId,
    totalAttempts: 0,
  });
  studentQuizApi.submit.mockResolvedValue({ success: true });
  studentQuizApi.deleteAttempt.mockResolvedValue({ success: true });
});

afterEach(() => {
  sessionStorage.clear();
});

describe("StudentQuizPage submit", () => {
  it("sends { questions, answers, quiz, attemptId } and clears progress on success", async () => {
    renderStudentQuizPage();

    await screen.findByText("Which option is Beta?");
    fireEvent.click(screen.getByRole("button", { name: /Beta/ }));

    // progress was persisted to sessionStorage when the answer was selected
    expect(loadProgress(QUIZ_TOKEN).answers).toEqual({ "question-1": "b" });

    fireEvent.click(screen.getByRole("button", { name: "Submit Quiz" }));
    fireEvent.click(await screen.findByRole("button", { name: "Submit quiz" }));

    await waitFor(() =>
      expect(studentQuizApi.submit).toHaveBeenCalledTimes(1),
    );

    expect(studentQuizApi.submit.mock.calls[0][0]).toEqual({
      questions,
      answers: { "question-1": "b" },
      quiz,
      attemptId,
    });

    // success side effects: navigation + storage cleanup
    await screen.findByText("student home");
    expect(sessionStorage.getItem(progressKey(QUIZ_TOKEN))).toBeNull();
    expect(
      sessionStorage.getItem(timerKey(attemptId, "question-1")),
    ).toBeNull();
  });

  it("does not submit when the unanswered-questions confirm is cancelled", async () => {
    renderStudentQuizPage();
    await screen.findByText("Which option is Beta?");

    // no answer selected → 1 unanswered → confirm dialog must appear
    fireEvent.click(screen.getByRole("button", { name: "Submit Quiz" }));

    expect(
      await screen.findByText(
        "You have 1 unanswered question(s). Submit anyway?",
      ),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    // still on the quiz page, service untouched
    expect(screen.queryByText("student home")).not.toBeInTheDocument();
    expect(studentQuizApi.submit).not.toHaveBeenCalled();
  });
});

describe("StudentQuizPage navigation", () => {
  it("sets Previous and Next boundaries from the selected question", async () => {
    studentQuizApi.fetch.mockResolvedValue({
      quiz,
      questions: [
        { ...questions[0], id: "question-1", timeLimit: 0 },
        {
          ...questions[0],
          id: "question-2",
          questionText: "Second question",
          timeLimit: 0,
        },
      ],
      attemptId,
      totalAttempts: 0,
    });

    renderStudentQuizPage();

    await screen.findByText("Which option is Beta?");
    expect(screen.getByRole("button", { name: "← Previous" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Next →" })).toBeEnabled();

    fireEvent.click(screen.getByRole("button", { name: "Next →" }));

    expect(await screen.findByText("Second question")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "← Previous" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Next →" })).toBeDisabled();
  });

  it("disables Previous when the previous question has no time left", async () => {
    const twoQuestions = [
      { ...questions[0], id: "question-1", timeLimit: 30 },
      {
        ...questions[0],
        id: "question-2",
        questionText: "Second question",
        timeLimit: 30,
      },
    ];
    studentQuizApi.fetch.mockResolvedValue({
      quiz,
      questions: twoQuestions,
      attemptId,
      totalAttempts: 0,
    });
    saveProgressInTest(twoQuestions);

    expect(await screen.findByText("Second question")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "← Previous" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Next →" })).toBeDisabled();
  });
});

describe("StudentQuizPage summary redirect (show_student_summary)", () => {
  const submitThroughDialog = async () => {
    fireEvent.click(screen.getByRole("button", { name: "Submit Quiz" }));
    fireEvent.click(await screen.findByRole("button", { name: "Submit quiz" }));
  };

  it("navigates to the results page with the attempt id when the flag is on", async () => {
    studentQuizApi.fetch.mockResolvedValue({
      quiz: { ...quiz, misc: { show_student_summary: true } },
      questions,
      attemptId,
      totalAttempts: 0,
    });

    renderStudentQuizPage();
    await screen.findByText("Which option is Beta?");
    fireEvent.click(screen.getByRole("button", { name: /Beta/ }));
    await submitThroughDialog();

    expect(
      await screen.findByText(
        `results:${QUIZ_TOKEN}:${JSON.stringify({ attemptId })}`,
      ),
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(studentQuizApi.submit).toHaveBeenCalledTimes(1),
    );
  });

  it("keeps going to /student when the flag is off or absent", async () => {
    renderStudentQuizPage();
    await screen.findByText("Which option is Beta?");
    fireEvent.click(screen.getByRole("button", { name: /Beta/ }));
    await submitThroughDialog();

    expect(await screen.findByText("student home")).toBeInTheDocument();
  });

  it("Submit & Exit goes to /student even when the flag is on", async () => {
    studentQuizApi.fetch.mockResolvedValue({
      quiz: { ...quiz, misc: { show_student_summary: true } },
      questions,
      attemptId,
      totalAttempts: 0,
    });

    renderStudentQuizPage();
    await screen.findByText("Which option is Beta?");

    // back-navigation warning → Submit & Exit (the "student is leaving" path)
    window.dispatchEvent(new PopStateEvent("popstate"));
    fireEvent.click(
      await screen.findByRole("button", { name: "Submit & Exit" }),
    );

    expect(await screen.findByText("student home")).toBeInTheDocument();
    expect(
      screen.queryByText(new RegExp(`results:${QUIZ_TOKEN}`)),
    ).not.toBeInTheDocument();
    await waitFor(() =>
      expect(studentQuizApi.submit).toHaveBeenCalledTimes(1),
    );
  });
});

describe("useSubmitStudentQuiz dashboard invalidation", () => {
  const dashboardQuery = (tab) => studentDashboardKeys.list({ tab, page: 1 });

  function setup() {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    for (const tab of ["todo", "completed"]) {
      queryClient.setQueryData(dashboardQuery(tab), {
        items: [],
        total: 0,
        page: 1,
        totalPages: 1,
      });
    }
    const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries");
    const wrapper = ({ children }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    );
    const { result } = renderHook(() => useSubmitStudentQuiz(), { wrapper });
    return { queryClient, invalidateSpy, result };
  }

  it("invalidates the student dashboard queries on submit success", async () => {
    const { queryClient, invalidateSpy, result } = setup();

    await act(async () => {
      await result.current.mutateAsync({});
    });

    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: studentDashboardKeys.all,
    });
    expect(
      queryClient.getQueryState(dashboardQuery("todo"))?.isInvalidated,
    ).toBe(true);
    expect(
      queryClient.getQueryState(dashboardQuery("completed"))?.isInvalidated,
    ).toBe(true);
  });

  it("still invalidates when submit fails (flagged needs-review server-side)", async () => {
    studentQuizApi.submit.mockRejectedValueOnce(new Error("flagged"));
    const { queryClient, invalidateSpy, result } = setup();

    await act(async () => {
      await expect(result.current.mutateAsync({})).rejects.toThrow("flagged");
    });

    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: studentDashboardKeys.all,
    });
    expect(
      queryClient.getQueryState(dashboardQuery("todo"))?.isInvalidated,
    ).toBe(true);
  });
});

function saveProgressInTest(twoQuestions) {
  sessionStorage.setItem(
    progressKey(QUIZ_TOKEN),
    JSON.stringify({
      answers: {},
      selectedQuestionIndex: 1,
      answeredQuestions: [],
    }),
  );
  sessionStorage.setItem(
    timerKey(attemptId, twoQuestions[0].id),
    String(Date.now() - 31_000),
  );

  return renderStudentQuizPage();
}
