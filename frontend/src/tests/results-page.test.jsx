// ResultsPage state machine: redirect without attempt context, the polling
// "grading" state, terminal states (completed / needs-review), the error
// state, and the 2-minute timeout → "Check again" retry.
//
// The summary endpoint is mocked at the studentQuiz.api layer so the real
// polling hook (queries.js) runs against it. Does NOT import AppRoutes —
// per AGENTS.md, AppRoutes-based tests must stay consolidated.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, act } from "@testing-library/react";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { ResultsPage } from "../features/student-quiz/pages/ResultsPage";
import { AuthContext } from "../app/providers/AuthProvider";
import { ThemeProvider } from "../app/providers/ThemeProvider";
import { studentQuizApi } from "../features/student-quiz/api/studentQuiz.api";

vi.mock("../features/student-quiz/api/studentQuiz.api", () => ({
  studentQuizApi: {
    fetchSummary: vi.fn(),
  },
}));

const QUIZ_TOKEN = "TOKEN1";
const ATTEMPT_ID = "att-1";

function renderResultsPage(state) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const authValue = {
    logout: vi.fn(),
    token: "test-token",
    userInfo: { role: "student" },
    loading: false,
  };

  return render(
    <ThemeProvider>
      <AuthContext.Provider value={authValue}>
        <QueryClientProvider client={queryClient}>
          <MemoryRouter
            initialEntries={[
              { pathname: `/student/results/${QUIZ_TOKEN}`, state },
            ]}
          >
            <Routes>
              <Route
                path="/student/results/:quizToken"
                element={<ResultsPage />}
              />
              <Route path="/student" element={<div>student home</div>} />
            </Routes>
          </MemoryRouter>
        </QueryClientProvider>
      </AuthContext.Provider>
    </ThemeProvider>,
  );
}

beforeEach(() => {
  studentQuizApi.fetchSummary.mockReset();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("ResultsPage navigation guard", () => {
  it("redirects to /student when there is no attempt context (bookmark/refresh)", async () => {
    renderResultsPage(undefined);

    expect(await screen.findByText("student home")).toBeInTheDocument();
    expect(studentQuizApi.fetchSummary).not.toHaveBeenCalled();
  });
});

describe("ResultsPage grading states", () => {
  it("polls the summary with the attempt id and shows the grading state", async () => {
    studentQuizApi.fetchSummary.mockResolvedValue({
      status: "in-progress",
      score: null,
      summary: null,
    });

    renderResultsPage({ attemptId: ATTEMPT_ID });

    expect(await screen.findByText(/Grading your attempt/)).toBeInTheDocument();
    expect(studentQuizApi.fetchSummary).toHaveBeenCalledWith(
      QUIZ_TOKEN,
      ATTEMPT_ID,
    );
  });

  it("shows the score box and remarks once the attempt is completed", async () => {
    studentQuizApi.fetchSummary.mockResolvedValue({
      status: "completed",
      score: { earned: 7, total: 10 },
      summary: "Solid fundamentals.",
    });

    renderResultsPage({ attemptId: ATTEMPT_ID });

    expect(await screen.findByText("7 / 10")).toBeInTheDocument();
    expect(screen.getByText("Solid fundamentals.")).toBeInTheDocument();
    expect(screen.queryByText(/Grading your attempt/)).not.toBeInTheDocument();
  });

  it("shows the needs-review message with NO score", async () => {
    studentQuizApi.fetchSummary.mockResolvedValue({
      status: "needs-review",
      score: null,
      summary: null,
    });

    renderResultsPage({ attemptId: ATTEMPT_ID });

    expect(await screen.findByText("Needs manual grading")).toBeInTheDocument();
    expect(screen.queryByText("Your score")).not.toBeInTheDocument();
    expect(screen.queryByText(/Grading your attempt/)).not.toBeInTheDocument();
  });

  it("shows the error state when the summary cannot load", async () => {
    studentQuizApi.fetchSummary.mockRejectedValue(
      new Error("Failed to fetch summary"),
    );

    renderResultsPage({ attemptId: ATTEMPT_ID });

    expect(
      await screen.findByText("Failed to fetch summary"),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Grading your attempt/)).not.toBeInTheDocument();
  });
});

describe("ResultsPage timeout", () => {
  it("gives up after the grading window and retries on 'Check again'", async () => {
    vi.useFakeTimers();
    studentQuizApi.fetchSummary.mockResolvedValue({
      status: "in-progress",
      score: null,
      summary: null,
    });

    renderResultsPage({ attemptId: ATTEMPT_ID });

    // flush the initial fetch (no findBy — RTL's waitFor fights fake timers)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(screen.getByText(/Grading your attempt/)).toBeInTheDocument();

    // blow past the 2-minute window (interval polls ride along)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(121_000);
    });

    expect(screen.getByText("Still grading")).toBeInTheDocument();
    const before = studentQuizApi.fetchSummary.mock.calls.length;
    expect(before).toBeGreaterThan(1);

    // restart: fresh window, fresh poll, back to the grading state
    fireEvent.click(screen.getByRole("button", { name: "Check again" }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(studentQuizApi.fetchSummary.mock.calls.length).toBe(before + 1);
    expect(screen.getByText(/Grading your attempt/)).toBeInTheDocument();
  });
});
