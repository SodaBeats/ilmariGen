// StudentDashboardPage wired to GET /api/student/dashboard: the api module
// is mocked at the api layer (studentDashboardApi.fetchDashboard) so the
// real hook + page run against it; one test exercises the real api mapping
// against a stubbed fetch. Renders the page directly with ThemeProvider +
// AuthContext + MemoryRouter — does NOT import AppRoutes, per AGENTS.md.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AuthContext } from "../app/providers/AuthProvider";
import { ThemeProvider } from "../app/providers/ThemeProvider";
import { configureApiClient } from "../lib/api.js";
import { StudentDashboardPage } from "../features/student-dashboard/pages/StudentDashboardPage";
import { studentDashboardApi } from "../features/student-dashboard/api/studentDashboard.api.js";

const DAY_MS = 24 * 60 * 60 * 1000;
const future = (days = 5) => new Date(Date.now() + days * DAY_MS).toISOString();
const past = (days = 5) => new Date(Date.now() - days * DAY_MS).toISOString();

// Post-mapping shape (what fetchDashboard returns / StudentQuizCard eats).
function makeQuiz(overrides = {}) {
  return {
    id: 1,
    title: "Algebra Quiz",
    shareToken: "token-1",
    className: "Grade 10 - Rizal",
    subject: "Algebra",
    teacherName: "Mr. Santos",
    dueDate: future(),
    questionCount: 20,
    attemptsUsed: 0,
    maxAttempts: 2,
    lastAttemptAt: null,
    hasInProgressAttempt: false,
    score: null,
    rawScore: null,
    maxPossibleScore: null,
    ...overrides,
  };
}

function pageOf(items, { page = 1, totalPages = 1, total = items.length } = {}) {
  return { items, total, page, totalPages };
}

const todoPage1 = pageOf(
  [
    makeQuiz({ id: 1, title: "Todo Alpha", shareToken: "token-alpha" }),
    makeQuiz({ id: 2, title: "Todo Beta", shareToken: "token-beta" }),
  ],
  { total: 3, totalPages: 2 },
);
const todoPage2 = pageOf(
  [makeQuiz({ id: 3, title: "Todo Gamma", shareToken: "token-gamma" })],
  { page: 2, total: 3, totalPages: 2 },
);
const completedPage = pageOf([
  makeQuiz({
    id: 4,
    title: "Completed Scored",
    attemptsUsed: 1,
    score: 85,
    rawScore: 17,
    maxPossibleScore: 20,
    lastAttemptAt: past(1),
  }),
  makeQuiz({
    id: 5,
    title: "Completed Needs Review",
    attemptsUsed: 1,
    score: null,
    rawScore: null,
    maxPossibleScore: null,
    lastAttemptAt: past(2),
  }),
]);
const missedPage = pageOf([
  makeQuiz({ id: 6, title: "Missed Quiz", dueDate: past() }),
]);

function defaultImpl({ tab, page }) {
  if (tab === "todo") return Promise.resolve(page === 2 ? todoPage2 : todoPage1);
  if (tab === "completed") return Promise.resolve(completedPage);
  return Promise.resolve(missedPage);
}

const renderPage = () =>
  render(
    <ThemeProvider>
      <QueryClientProvider
        client={
          new QueryClient({ defaultOptions: { queries: { retry: false } } })
        }
      >
        <AuthContext.Provider
          value={{
            logout: vi.fn(),
            userInfo: {
              first_name: "Juan",
              last_name: "Dela Cruz",
              role: "student",
            },
          }}
        >
          <MemoryRouter initialEntries={["/student"]}>
            <StudentDashboardPage />
          </MemoryRouter>
        </AuthContext.Provider>
      </QueryClientProvider>
    </ThemeProvider>,
  );

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("studentDashboardApi.fetchDashboard", () => {
  it("maps quizTitle to title and requests tab/page", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          items: [
            {
              id: 4,
              quizTitle: "Completed Scored",
              shareToken: "token-4",
              className: "Grade 10 - Rizal",
              subject: "Algebra",
              teacherName: "Mr. Santos",
              dueDate: "2027-01-10T10:00:00.000Z",
              questionCount: 20,
              attemptsUsed: 1,
              maxAttempts: 5,
              lastAttemptAt: "2027-01-01T10:00:00.000Z",
              hasInProgressAttempt: false,
              score: 85,
              rawScore: 17,
              maxPossibleScore: 20,
            },
          ],
          total: 3,
          page: 2,
          totalPages: 3,
        }),
        { status: 200 },
      ),
    );
    vi.stubGlobal("fetch", fetchMock);
    configureApiClient({
      getAccessToken: () => "test-token",
      refresh: async () => null,
      onUnauthorized: () => {},
    });
    vi.spyOn(console, "error").mockImplementation(() => {});

    const result = await studentDashboardApi.fetchDashboard({
      tab: "completed",
      page: 2,
    });

    expect(fetchMock.mock.calls[0][0]).toBe(
      "http://localhost:3000/api/student/dashboard?tab=completed&page=2",
    );
    expect(result).toEqual({
      items: [
        makeQuiz({
          id: 4,
          title: "Completed Scored",
          shareToken: "token-4",
          dueDate: "2027-01-10T10:00:00.000Z",
          attemptsUsed: 1,
          maxAttempts: 5,
          lastAttemptAt: "2027-01-01T10:00:00.000Z",
          score: 85,
          rawScore: 17,
          maxPossibleScore: 20,
        }),
      ],
      total: 3,
      page: 2,
      totalPages: 3,
    });
  });
});

describe("StudentDashboardPage", () => {
  beforeEach(() => {
    vi.spyOn(studentDashboardApi, "fetchDashboard").mockImplementation(defaultImpl);
  });

  it("renders the returned items in order with the class line segments", async () => {
    renderPage();

    const alpha = await screen.findByText("Todo Alpha");
    const beta = screen.getByText("Todo Beta");
    expect(
      alpha.compareDocumentPosition(beta) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      screen.getAllByText("Grade 10 - Rizal · Algebra · Mr. Santos"),
    ).toHaveLength(2);
  });

  it("Next fetches page 2", async () => {
    renderPage();
    await screen.findByText("Todo Alpha");

    fireEvent.click(screen.getByRole("button", { name: "Next" }));

    expect(await screen.findByText("Todo Gamma")).toBeInTheDocument();
    expect(studentDashboardApi.fetchDashboard).toHaveBeenCalledWith({
      tab: "todo",
      page: 2,
    });
    expect(screen.getByText("Page 2 of 2")).toBeInTheDocument();
    expect(screen.queryByText("Todo Alpha")).toBeNull();
  });

  it("tab click from page 2 fetches the new tab at page 1", async () => {
    renderPage();
    await screen.findByText("Todo Alpha");
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(await screen.findByText("Todo Gamma")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("tab", { name: "Completed" }));

    expect(await screen.findByText("Completed Scored")).toBeInTheDocument();
    expect(studentDashboardApi.fetchDashboard).toHaveBeenCalledWith({
      tab: "completed",
      page: 1,
    });
    expect(screen.queryByText("Todo Gamma")).toBeNull();
  });

  it("shows a centered spinner while pending, header and tabs stay mounted", () => {
    studentDashboardApi.fetchDashboard.mockImplementation(
      () => new Promise(() => {}),
    );
    const { container } = renderPage();

    expect(container.querySelector(".animate-spin")).not.toBeNull();
    expect(screen.getByRole("tab", { name: "To do" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Completed" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Missed" })).toBeInTheDocument();
  });

  it("shows the error state and Try again refetches", async () => {
    studentDashboardApi.fetchDashboard
      .mockRejectedValueOnce(new Error("network down"))
      .mockImplementation(defaultImpl);
    renderPage();

    expect(await screen.findByText("Failed to load quizzes")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Try again" }));

    expect(await screen.findByText("Todo Alpha")).toBeInTheDocument();
    expect(studentDashboardApi.fetchDashboard).toHaveBeenCalledTimes(2);
  });

  it("shows the per-tab empty messages", async () => {
    studentDashboardApi.fetchDashboard.mockResolvedValue(pageOf([]));
    renderPage();

    expect(await screen.findByText("No quizzes to do")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("tab", { name: "Completed" }));
    expect(
      await screen.findByText("No completed quizzes yet"),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("tab", { name: "Missed" }));
    expect(await screen.findByText("No missed quizzes")).toBeInTheDocument();
  });

  it("disables Start for an in-progress attempt and leaves it enabled otherwise", async () => {
    studentDashboardApi.fetchDashboard.mockResolvedValue(
      pageOf([
        makeQuiz({
          id: 11,
          title: "In Progress Quiz",
          hasInProgressAttempt: true,
        }),
        makeQuiz({ id: 12, title: "Fresh Quiz", hasInProgressAttempt: false }),
      ]),
    );
    renderPage();
    await screen.findByText("Fresh Quiz");

    const starts = screen.getAllByRole("button", { name: "Start" });
    expect(starts).toHaveLength(2);
    expect(starts[0]).toBeDisabled();
    expect(starts[1]).not.toBeDisabled();
  });

  it("shows the best-score line only when score is non-null", async () => {
    studentDashboardApi.fetchDashboard.mockResolvedValue(completedPage);
    renderPage();

    expect(await screen.findByText("Completed Needs Review")).toBeInTheDocument();
    expect(screen.getByText("Completed Scored")).toBeInTheDocument();
    expect(screen.getByText("Best score: 85% (17/20)")).toBeInTheDocument();
    expect(screen.getAllByText(/Best score:/)).toHaveLength(1);
  });

  it("renders an anyone card's class line as the teacher only", async () => {
    studentDashboardApi.fetchDashboard.mockResolvedValue(
      pageOf([
        makeQuiz({
          id: 21,
          title: "Anyone Quiz",
          className: null,
          subject: null,
          teacherName: "Ms. Cruz",
        }),
      ]),
    );
    renderPage();

    expect(await screen.findByText("Anyone Quiz")).toBeInTheDocument();
    expect(screen.getByText("Ms. Cruz")).toBeInTheDocument();
    expect(screen.queryByText(/Grade 10 - Rizal/)).toBeNull();
  });
});
