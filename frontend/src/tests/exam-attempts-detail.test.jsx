import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, within, fireEvent, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AuthContext } from "../app/providers/AuthProvider";
import { ThemeProvider } from "../app/providers/ThemeProvider";
import { ExamAttemptsPage } from "../features/exam-attempts/pages/ExamAttemptsPage";
import { examAttemptsApi } from "../features/exam-attempts/api/examAttempts.api.js";
import { ApiError } from "../lib/api.js";
import {
  MOCK_ATTEMPTS,
  MOCK_EXAMS,
  MOCK_STUDENTS,
} from "../features/exam-attempts/lib/mockData.js";
import { mapAnswerRows } from "../features/exam-attempts/lib/attemptQuestions.js";
import {
  buildGradingDrafts,
  buildGradingPayload,
  isDraftIncomplete,
  previewQuestionPoints,
} from "../features/exam-attempts/lib/detailedGrading.js";
import { formatSubmittedAt } from "../features/exam-attempts/lib/format.js";

// The page's exam/list queries and the detail view's query all go through
// the API module — mock it so the detail-view tests drive the real list UI
// and the real fetch-on-select flow against inline API-shaped fixture rows.
vi.mock("../features/exam-attempts/api/examAttempts.api.js", () => ({
  examAttemptsApi: {
    examDetails: vi.fn(),
    attemptList: vi.fn(),
    attemptDetail: vi.fn(),
    saveDetailedGrading: vi.fn(),
  },
}));

/* ------------------------------------------------------------------ *
   mapAnswerRows — pure, so every mapping invariant that could        *
   silently corrupt the detail view is asserted here directly.          *
 * ------------------------------------------------------------------ */

const MCQ_ROW = {
  questionId: 7,
  questionText: "What is 2 + 2?",
  questionType: "multiple-choice",
  options: ["3", "4", "5", "6"],
  chosenAnswer: "c",
  correctAnswer: "b",
  isCorrect: false,
  points: 0,
  maxPoints: 1,
  remarks: null,
};

const TF_ROW = {
  questionId: 8,
  questionText: "The sky is green.",
  questionType: "true-false",
  options: [],
  chosenAnswer: "true",
  correctAnswer: "true",
  isCorrect: true,
  points: 1,
  maxPoints: 1,
  remarks: null,
};

const SHORT_ROW = {
  questionId: 9,
  questionText: "Name the capital of France.",
  questionType: "short-answer",
  options: [],
  chosenAnswer: "an answer",
  correctAnswer: "the expected answer",
  isCorrect: true,
  points: 7,
  maxPoints: 10,
  remarks: "Include only the city name.",
};

describe("mapAnswerRows", () => {
  it("maps MCQ letters to option indexes and passes row fields through", () => {
    const [q] = mapAnswerRows([MCQ_ROW]);
    expect(q).toEqual({
      id: 7,
      type: "multiple-choice",
      text: "What is 2 + 2?",
      options: ["3", "4", "5", "6"],
      correctIndex: 1, // 'b'
      chosenIndex: 2, // 'c'
      correctText: null,
      chosenText: null,
      points: 0,
      maxPoints: 1,
      isCorrect: false,
      remarks: null,
      gradingStatus: null,
      criteriaResults: null,
      rubric: null,
    });
  });

  it("maps a null MCQ chosen answer to a skipped index", () => {
    const [q] = mapAnswerRows([{ ...MCQ_ROW, chosenAnswer: null }]);
    expect(q.chosenIndex).toBeNull();
    expect(q.correctIndex).toBe(1); // correct answer still resolves
  });

  it("treats unexpected MCQ values (indexOf -1) as null", () => {
    const [q] = mapAnswerRows([
      { ...MCQ_ROW, correctAnswer: "e", chosenAnswer: "x" },
    ]);
    expect(q.correctIndex).toBeNull();
    expect(q.chosenIndex).toBeNull();
  });

  it("maps true-false answers to 0/1 with nulls kept skipped", () => {
    const [trueRow] = mapAnswerRows([TF_ROW]);
    expect(trueRow).toMatchObject({
      options: null, // the view synthesizes ["True", "False"]
      correctIndex: 0,
      chosenIndex: 0,
      correctText: null,
      chosenText: null,
      maxPoints: 1,
    });

    const [falseRow] = mapAnswerRows([
      { ...TF_ROW, correctAnswer: "false", chosenAnswer: "false" },
    ]);
    expect(falseRow.correctIndex).toBe(1);
    expect(falseRow.chosenIndex).toBe(1);

    const [skipped] = mapAnswerRows([{ ...TF_ROW, chosenAnswer: null }]);
    expect(skipped.chosenIndex).toBeNull();
  });

  it("passes short-answer text through, including the skipped null", () => {
    const [q] = mapAnswerRows([SHORT_ROW]);
    expect(q).toEqual({
      id: 9,
      type: "short-answer",
      text: "Name the capital of France.",
      options: null,
      correctIndex: null,
      chosenIndex: null,
      correctText: "the expected answer",
      chosenText: "an answer",
      points: 7,
      maxPoints: 10,
      isCorrect: true,
      remarks: "Include only the city name.",
      gradingStatus: null,
      criteriaResults: null,
      rubric: null,
    });

    const [skipped] = mapAnswerRows([{ ...SHORT_ROW, chosenAnswer: null }]);
    expect(skipped.chosenText).toBeNull();
    expect(skipped.correctText).toBe("the expected answer");
  });

  it("maps every row in order", () => {
    const mapped = mapAnswerRows([MCQ_ROW, TF_ROW, SHORT_ROW]);
    expect(mapped.map((q) => q.id)).toEqual([7, 8, 9]);
  });

  it("passes grading fields through for the detailed grading view", () => {
    const criteriaResults = [
      { criterion_id: "c1", name: "Accuracy", weight: 60, level: "complete", reason: "Fully met." },
      { criterion_id: "c2", name: "Reasoning", weight: 40, level: "partly_wrong", reason: "Thin explanation." },
    ];
    const rubric = [
      { id: "c1", name: "Accuracy", description: "Factually correct.", weight: 60 },
      { id: "c2", name: "Reasoning", description: "Explains why.", weight: 40 },
    ];
    const [q] = mapAnswerRows([
      { ...SHORT_ROW, gradingStatus: "graded", criteriaResults, rubric },
    ]);

    expect(q.gradingStatus).toBe("graded");
    expect(q.criteriaResults).toEqual(criteriaResults);
    expect(q.rubric).toEqual(rubric);
  });

  it("passes a failed row's null criteria and live rubric through", () => {
    const rubric = [
      { id: "c1", name: "Correct answer", description: "The correct term.", weight: 100 },
    ];
    const [q] = mapAnswerRows([
      {
        ...SHORT_ROW,
        points: null,
        gradingStatus: "failed",
        criteriaResults: null,
        rubric,
      },
    ]);

    expect(q.points).toBeNull();
    expect(q.gradingStatus).toBe("failed");
    expect(q.criteriaResults).toBeNull();
    expect(q.rubric).toEqual(rubric);
  });
});

/* ------------------------------------------------------------------ *
   AttemptDetailView — inline in the attempts panel: a list-row click *
   swaps the panel to the detail (fetch-on-select) and the header     *
   arrow returns to the list. Rows are buttons: single-attempt rows   *
   carry the student name, rows inside a multi-attempt box carry only *
   score + date.                                                       *
 * ------------------------------------------------------------------ */

// Inline API-shaped fixture rows for the detail endpoint (6 questions:
// 3 MCQ — correct/wrong/skipped, 1 T/F correct, 2 short-answer — partial
// with remarks and skipped). Every row click resolves these.
const DETAIL_ROWS = [
  {
    questionId: 1,
    questionText: "What is 2 + 2?",
    questionType: "multiple-choice",
    options: ["3", "4", "5", "6"],
    chosenAnswer: "b",
    correctAnswer: "b",
    isCorrect: true,
    points: 1,
    maxPoints: 1,
    remarks: "Clean answer.",
  },
  {
    questionId: 2,
    questionText: "Which planet is the largest?",
    questionType: "multiple-choice",
    options: ["Mars", "Earth", "Jupiter", "Venus"],
    chosenAnswer: "a",
    correctAnswer: "c",
    isCorrect: false,
    points: 0,
    maxPoints: 1,
    remarks: null,
  },
  {
    questionId: 3,
    questionText: "What does H2O stand for?",
    questionType: "multiple-choice",
    options: ["Water", "Salt", "Acid", "Base"],
    chosenAnswer: null,
    correctAnswer: "a",
    isCorrect: false,
    points: 0,
    maxPoints: 1,
    remarks: null,
  },
  {
    questionId: 4,
    questionText: "The sky is green.",
    questionType: "true-false",
    options: [],
    chosenAnswer: "false",
    correctAnswer: "false",
    isCorrect: true,
    points: 1,
    maxPoints: 1,
    remarks: null,
  },
  {
    questionId: 5,
    questionText: "Name the capital of France.",
    questionType: "short-answer",
    options: [],
    chosenAnswer: "Paris, France",
    correctAnswer: "Paris",
    isCorrect: true,
    points: 7,
    maxPoints: 10,
    remarks: "Include only the city name.",
  },
  {
    questionId: 6,
    questionText: "Explain photosynthesis briefly.",
    questionType: "short-answer",
    options: [],
    chosenAnswer: null,
    correctAnswer: "Plants convert light into chemical energy",
    isCorrect: false,
    points: 0,
    maxPoints: 10,
    remarks: null,
  },
];

const BRIAN_ATTEMPT = MOCK_ATTEMPTS["1"].find((a) => a.id === 1003);
const ALICE_ATTEMPT = MOCK_ATTEMPTS["1"].find((a) => a.id === 1002); // 22/25, in her box

// Plain-text teacher-facing summary, as produced by the current prompt
// (labeled sections, no markdown).
const SUMMARY =
  "Strengths: Multiplication facts.\nGaps: Fraction equivalence.\nSuggested next steps: Review fraction comparison exercises.";

beforeEach(() => {
  examAttemptsApi.examDetails.mockImplementation(async (quizId) => {
    const exam = MOCK_EXAMS[String(quizId)];
    if (!exam) throw new ApiError("Quiz not found", { status: 404 });
    return exam;
  });
  examAttemptsApi.attemptList.mockImplementation(async (quizId) => {
    const exam = MOCK_EXAMS[String(quizId)];
    if (!exam) throw new ApiError("Quiz not found", { status: 404 });
    const attempts = MOCK_ATTEMPTS[String(quizId)] ?? [];
    const withAttempts = new Set(attempts.map((attempt) => attempt.studentId));
    return {
      attempts,
      students: MOCK_STUDENTS.filter((student) => withAttempts.has(student.id)),
    };
  });
  examAttemptsApi.attemptDetail.mockResolvedValue({
    questions: DETAIL_ROWS,
    attemptRemarks: SUMMARY,
  });
  examAttemptsApi.saveDetailedGrading.mockResolvedValue({
    attempt: null,
    questions: [],
  });
});

// The page reads quizId from route params, so render it under a real Route
// plus a QueryClient (queries must not retry in tests); ThemeProvider backs
// the topbar's ThemeToggle.
const renderAt = (quizId) =>
  render(
    <ThemeProvider>
      <QueryClientProvider
        client={
          new QueryClient({ defaultOptions: { queries: { retry: false } } })
        }
      >
        <AuthContext.Provider
          value={{ token: "token", userInfo: { role: "teacher" }, logout: vi.fn() }}
        >
          <MemoryRouter initialEntries={[`/teacher/quizzes/${quizId}/attempts`]}>
            <Routes>
              <Route
                path="/teacher/quizzes/:quizId/attempts"
                element={<ExamAttemptsPage />}
              />
            </Routes>
          </MemoryRouter>
        </AuthContext.Provider>
      </QueryClientProvider>
    </ThemeProvider>,
  );

describe("AttemptDetailView", () => {
  // No dialog anymore: the detail lives in the attempts panel as a
  // labelled region wrapping the header arrow + question cards.
  const detailRegion = () =>
    screen.getByRole("region", { name: "Attempt details" });

  it("does not fetch detail until a row is clicked, then fetches that attempt", async () => {
    renderAt("1");
    expect(await screen.findByText("4 students • 6 attempts")).toBeInTheDocument();
    expect(examAttemptsApi.attemptDetail).not.toHaveBeenCalled();

    fireEvent.click(
      await screen.findByRole("button", { name: /Brian Okafor/ }),
    );

    expect(examAttemptsApi.attemptDetail).toHaveBeenCalledTimes(1);
    expect(examAttemptsApi.attemptDetail).toHaveBeenCalledWith("1", 1003);
  });

  it("opens from a single-attempt row with the header and full breakdown", async () => {
    renderAt("1");
    fireEvent.click(
      await screen.findByRole("button", { name: /Brian Okafor/ }),
    );

    const panel = detailRegion();
    // The panel swaps to the detail — the list row (and any dialog) is gone.
    expect(screen.queryByRole("button", { name: /Brian Okafor/ })).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(
      within(panel).getByRole("heading", { level: 2, name: "Brian Okafor" }),
    ).toBeInTheDocument();
    // Header: raw/max score + submission date (same Intl format as rows).
    expect(
      within(panel).getByText(
        `${BRIAN_ATTEMPT.rawScore}/${BRIAN_ATTEMPT.maxPossibleScore} • ${formatSubmittedAt(BRIAN_ATTEMPT.submittedAt)}`,
      ),
    ).toBeInTheDocument();

    // All 6 fixture questions, badges from points/maxPoints:
    // 2× "1/1" (MCQ correct + T/F correct), 2× "0/1" (wrong + skipped),
    // "7/10" (partial short-answer), "0/10" (skipped short-answer).
    expect(await within(panel).findAllByRole("article")).toHaveLength(6);
    expect(within(panel).getAllByText("1/1")).toHaveLength(2);
    expect(within(panel).getAllByText("0/1")).toHaveLength(2);
    expect(within(panel).getAllByText("7/10")).toHaveLength(1);
    expect(within(panel).getAllByText("0/10")).toHaveLength(1);
    // Skipped answers keep the amber "Skipped" line.
    expect(within(panel).getAllByText("Skipped")).toHaveLength(2);
  });

  it("renders — in the points badge when points is null (failed answer)", async () => {
    examAttemptsApi.attemptDetail.mockResolvedValue({
      questions: [{ ...SHORT_ROW, points: null, maxPoints: 5 }],
      attemptRemarks: SUMMARY,
    });

    renderAt("1");
    fireEvent.click(
      await screen.findByRole("button", { name: /Brian Okafor/ }),
    );
    const panel = detailRegion();
    expect(await within(panel).findAllByRole("article")).toHaveLength(1);

    // The badge shows — alone: no "null/5" and no coerced "0/5".
    expect(within(panel).getByText("—")).toBeInTheDocument();
    expect(within(panel).queryByText("null/5")).toBeNull();
    expect(within(panel).queryByText("0/5")).toBeNull();
    expect(within(panel).queryByText("—/5")).toBeNull();
  });

  it("labels every question type and lists options only where they exist", async () => {
    renderAt("1");
    fireEvent.click(
      await screen.findByRole("button", { name: /Brian Okafor/ }),
    );
    const panel = detailRegion();
    await within(panel).findAllByRole("article");

    expect(within(panel).getAllByText("Multiple choice")).toHaveLength(3);
    expect(within(panel).getAllByText("True/False")).toHaveLength(1);
    expect(within(panel).getAllByText("Short answer")).toHaveLength(2);

    // 4 option lists (3 MCQ × 4 items + 1 T/F × 2 items); short-answer
    // cards show the expected answer text instead of options.
    const lists = within(panel).getAllByRole("list");
    expect(lists).toHaveLength(4);
    const sizes = lists.map((list) => within(list).getAllByRole("listitem").length);
    expect(sizes.filter((n) => n === 4)).toHaveLength(3);
    expect(sizes.filter((n) => n === 2)).toHaveLength(1);
    expect(
      within(panel).getByText("Plants convert light into chemical energy"),
    ).toBeInTheDocument();
  });

  it("shows a remarks line only for questions that have remarks", async () => {
    renderAt("1");
    fireEvent.click(
      await screen.findByRole("button", { name: /Brian Okafor/ }),
    );
    const panel = detailRegion();
    await within(panel).findAllByRole("article");

    expect(within(panel).getAllByText(/^Remarks:/)).toHaveLength(2);
    expect(within(panel).getByText("Clean answer.")).toBeInTheDocument();
    expect(
      within(panel).getByText("Include only the city name."),
    ).toBeInTheDocument();
  });

  it("opens the specific attempt from a row inside a multi-attempt box", async () => {
    renderAt("1");
    // Box rows carry score + date only; the student name header is inert.
    fireEvent.click(
      await screen.findByRole("button", {
        name: new RegExp(`${ALICE_ATTEMPT.rawScore}/${ALICE_ATTEMPT.maxPossibleScore}`),
      }),
    );

    const panel = detailRegion();
    expect(
      within(panel).getByRole("heading", { level: 2, name: "Alice Nguyen" }),
    ).toBeInTheDocument();
    expect(
      within(panel).getByText(
        `${ALICE_ATTEMPT.rawScore}/${ALICE_ATTEMPT.maxPossibleScore} • ${formatSubmittedAt(ALICE_ATTEMPT.submittedAt)}`,
      ),
    ).toBeInTheDocument();
    // Her older 18/25 attempt stays out of this view.
    expect(within(panel).queryByText(/18\/25/)).toBeNull();
    expect(await within(panel).findAllByRole("article")).toHaveLength(6);
  });

  it("returns to the list from the arrow, then opens another attempt", async () => {
    renderAt("1");
    fireEvent.click(
      await screen.findByRole("button", { name: /Brian Okafor/ }),
    );
    const panel = detailRegion();
    // Focus lands on the arrow so the view is reachable without a mouse.
    expect(
      document.activeElement,
    ).toBe(within(panel).getByRole("button", { name: "Back to attempts list" }));

    fireEvent.click(
      within(panel).getByRole("button", { name: "Back to attempts list" }),
    );

    expect(screen.queryByRole("region", { name: "Attempt details" })).toBeNull();
    // Focus returns to the list container, not <body>.
    expect(document.activeElement).toHaveAttribute("tabindex", "-1");
    // The attempts list survives the round trip untouched.
    expect(screen.getByText("4 students • 6 attempts")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /Brian Okafor/ }),
    ).toBeInTheDocument();

    // A different attempt opens from the restored list.
    fireEvent.click(
      screen.getByRole("button", {
        name: new RegExp(`${ALICE_ATTEMPT.rawScore}/${ALICE_ATTEMPT.maxPossibleScore}`),
      }),
    );
    expect(
      within(detailRegion()).getByRole("heading", {
        level: 2,
        name: "Alice Nguyen",
      }),
    ).toBeInTheDocument();
    expect(await within(detailRegion()).findAllByRole("article")).toHaveLength(6);
  });

  it("shows a spinner in the body while the detail is loading", async () => {
    examAttemptsApi.attemptDetail.mockReturnValue(new Promise(() => {}));

    renderAt("1");
    fireEvent.click(
      await screen.findByRole("button", { name: /Brian Okafor/ }),
    );

    const panel = detailRegion();
    // Header renders immediately from the clicked list row; body waits.
    expect(
      within(panel).getByRole("heading", { level: 2, name: "Brian Okafor" }),
    ).toBeInTheDocument();
    expect(panel.querySelector(".animate-spin")).not.toBeNull();
    expect(within(panel).queryAllByRole("article")).toHaveLength(0);
    // The arrow stays available during loading.
    expect(
      within(panel).getByRole("button", { name: "Back to attempts list" }),
    ).toBeInTheDocument();
  });

  it("shows the server error message when the detail fetch fails", async () => {
    examAttemptsApi.attemptDetail.mockRejectedValue(
      new ApiError("Attempt not found", { status: 404 }),
    );

    renderAt("1");
    fireEvent.click(
      await screen.findByRole("button", { name: /Brian Okafor/ }),
    );

    const panel = detailRegion();
    expect(
      await within(panel).findByText("Attempt not found"),
    ).toBeInTheDocument();
    expect(within(panel).queryAllByRole("article")).toHaveLength(0);

    // Back still works from the error state.
    fireEvent.click(
      within(panel).getByRole("button", { name: "Back to attempts list" }),
    );
    expect(screen.queryByRole("region", { name: "Attempt details" })).toBeNull();
  });

  it("shows an empty state when the attempt has no answer rows", async () => {
    examAttemptsApi.attemptDetail.mockResolvedValue({
      questions: [],
      attemptRemarks: SUMMARY,
    });

    renderAt("1");
    fireEvent.click(
      await screen.findByRole("button", { name: /Brian Okafor/ }),
    );

    expect(
      await screen.findByText("No answers recorded for this attempt"),
    ).toBeInTheDocument();
    expect(screen.queryAllByRole("article")).toHaveLength(0);
  });

  /* ---- tab logic: default, swap, empty-summary detection, reset ---- */

  it("shows both tabs and opens on the detail tab", async () => {
    renderAt("1");
    fireEvent.click(
      await screen.findByRole("button", { name: /Brian Okafor/ }),
    );
    const panel = detailRegion();
    await within(panel).findAllByRole("article");

    expect(
      within(panel).getByRole("button", { name: "Detailed attempt view" }),
    ).toHaveAttribute("aria-pressed", "true");
    expect(
      within(panel).getByRole("button", { name: "Attempt summary" }),
    ).toHaveAttribute("aria-pressed", "false");
    // The summary stays out of sight until its tab is picked.
    expect(within(panel).queryByText(/Strengths:/)).toBeNull();
  });

  it("swaps to the summary tab and back, showing the summary verbatim", async () => {
    renderAt("1");
    fireEvent.click(
      await screen.findByRole("button", { name: /Brian Okafor/ }),
    );
    const panel = detailRegion();
    await within(panel).findAllByRole("article");

    const detailTab = within(panel).getByRole("button", {
      name: "Detailed attempt view",
    });
    const summaryTab = within(panel).getByRole("button", {
      name: "Attempt summary",
    });
    fireEvent.click(summaryTab);

    expect(summaryTab).toHaveAttribute("aria-pressed", "true");
    expect(detailTab).toHaveAttribute("aria-pressed", "false");
    // Tabs are exclusive: the card list never coexists with the summary.
    expect(within(panel).queryAllByRole("article")).toHaveLength(0);
    // Verbatim passthrough — labels and line breaks intact, no processing.
    const summary = within(panel).getByText(/Strengths:/);
    expect(summary.textContent).toBe(SUMMARY);

    // …and back to the cards.
    fireEvent.click(detailTab);
    expect(await within(panel).findAllByRole("article")).toHaveLength(6);
  });

  it.each([
    ["null (older rows)", null],
    ["an empty string", ""],
    ["the 'none' column default", "none"],
    ["the submit fallback", "Summary Unavailable"],
    ["mixed case with padding", "  None  "],
  ])(
    "shows the empty state when the summary is %s",
    async (_desc, attemptRemarks) => {
      examAttemptsApi.attemptDetail.mockResolvedValue({
        questions: DETAIL_ROWS,
        attemptRemarks,
      });

      renderAt("1");
      fireEvent.click(
        await screen.findByRole("button", { name: /Brian Okafor/ }),
      );
      const panel = detailRegion();
      await within(panel).findAllByRole("article");
      fireEvent.click(
        within(panel).getByRole("button", { name: "Attempt summary" }),
      );

      expect(
        within(panel).getByText("No summary available for this attempt"),
      ).toBeInTheDocument();
      expect(within(panel).queryByText(/Strengths:/)).toBeNull();
    },
  );

  it("resets to the detail tab when the same attempt is reopened", async () => {
    renderAt("1");
    fireEvent.click(
      await screen.findByRole("button", { name: /Brian Okafor/ }),
    );
    let panel = detailRegion();
    await within(panel).findAllByRole("article");

    fireEvent.click(
      within(panel).getByRole("button", { name: "Attempt summary" }),
    );
    expect(within(panel).getByText(/Strengths:/)).toBeInTheDocument();

    // Leave and reopen: tab state must not survive the round trip.
    fireEvent.click(
      within(panel).getByRole("button", { name: "Back to attempts list" }),
    );
    fireEvent.click(
      await screen.findByRole("button", { name: /Brian Okafor/ }),
    );
    panel = detailRegion();

    expect(
      within(panel).getByRole("button", { name: "Detailed attempt view" }),
    ).toHaveAttribute("aria-pressed", "true");
    expect(within(panel).queryByText(/Strengths:/)).toBeNull();
    expect(await within(panel).findAllByRole("article")).toHaveLength(6);
  });

  it("renders a legacy markdown summary verbatim (no parser, by design)", async () => {
    const legacy =
      "### What You Did Great\n- Strong recall of multiplication facts";
    examAttemptsApi.attemptDetail.mockResolvedValue({
      questions: DETAIL_ROWS,
      attemptRemarks: legacy,
    });

    renderAt("1");
    fireEvent.click(
      await screen.findByRole("button", { name: /Brian Okafor/ }),
    );
    const panel = detailRegion();
    await within(panel).findAllByRole("article");
    fireEvent.click(
      within(panel).getByRole("button", { name: "Attempt summary" }),
    );

    const summary = within(panel).getByText(/What You Did Great/);
    expect(summary.textContent).toBe(legacy);
  });
});

/* ------------------------------------------------------------------ *
   Reasoning question types — the 3 new open-ended types render as    *
   free text (own fixtures; DETAIL_ROWS and its counts stay untouched). *
 * ------------------------------------------------------------------ */

// Inline API-shaped rows for the detail endpoint, one per new type,
// maxPoints 10 like short-answer. Row 3 is unanswered with the server's
// "" chosen_answer (not null) to pin the mapper's skipped normalization.
const REASONING_ROWS = [
  {
    questionId: 11,
    questionText: "Explain why the sky is blue in one sentence.",
    questionType: "general-open-ended-objective",
    options: [],
    chosenAnswer: "Rayleigh scattering of sunlight by air molecules.",
    correctAnswer: "Light scatters off air molecules (Rayleigh scattering).",
    isCorrect: true, // 8 ≥ 7 → correct, like short-answer
    points: 8,
    maxPoints: 10,
    remarks: "One clear sentence is enough.",
  },
  {
    questionId: 12,
    questionText: "Explain what this loop does: for (let i = 0; i < 3; i++).",
    questionType: "code-explain-open-ended-objective",
    options: [],
    chosenAnswer: "It prints numbers from 0 up to 2.",
    correctAnswer: "It iterates i = 0,1,2 and logs each value.",
    isCorrect: false, // 5 < 7 → below the correct threshold
    points: 5,
    maxPoints: 10,
    remarks: null,
  },
  {
    questionId: 13,
    questionText: "What does [1, 2, 3].map(x => x * 2) evaluate to?",
    questionType: "code-output-predict-open-ended-objective",
    options: [],
    chosenAnswer: "",
    correctAnswer: "[2, 4, 6]",
    isCorrect: false,
    points: 0,
    maxPoints: 10,
    remarks: null,
  },
];

describe("reasoning question types (attempt detail)", () => {
  // Own detail payload so DETAIL_ROWS and every existing count stay as-is.
  beforeEach(() => {
    examAttemptsApi.attemptDetail.mockResolvedValue({
      questions: REASONING_ROWS,
      attemptRemarks: SUMMARY,
    });
  });

  const detailRegion = () =>
    screen.getByRole("region", { name: "Attempt details" });

  // Render the page, open Brian's single-attempt row, wait for the cards.
  async function openReasoningDetail() {
    renderAt("1");
    fireEvent.click(
      await screen.findByRole("button", { name: /Brian Okafor/ }),
    );
    const panel = detailRegion();
    await within(panel).findAllByRole("article");
    return panel;
  }

  /* ---- pure mapper ---- */

  it("maps all three new types to the free-text shape", () => {
    const mapped = mapAnswerRows(REASONING_ROWS);

    expect(mapped).toHaveLength(3);
    for (const q of mapped) {
      expect(q.options).toBeNull(); // no option list ever renders
      expect(q.correctIndex).toBeNull();
      expect(q.chosenIndex).toBeNull();
    }
    expect(mapped.map((q) => q.type)).toEqual([
      "general-open-ended-objective",
      "code-explain-open-ended-objective",
      "code-output-predict-open-ended-objective",
    ]);
    expect(mapped[0]).toMatchObject({
      correctText: REASONING_ROWS[0].correctAnswer,
      chosenText: REASONING_ROWS[0].chosenAnswer,
      points: 8,
      maxPoints: 10,
      isCorrect: true,
    });
    expect(mapped[1]).toMatchObject({
      correctText: REASONING_ROWS[1].correctAnswer,
      chosenText: REASONING_ROWS[1].chosenAnswer,
      isCorrect: false,
    });
  });

  it('normalizes an "" chosen answer to null (unanswered free-text)', () => {
    const [q] = mapAnswerRows([REASONING_ROWS[2]]);

    expect(q.chosenText).toBeNull();
    expect(q.correctText).toBe("[2, 4, 6]"); // correct answer still shows
    expect(q.chosenIndex).toBeNull();
  });

  /* ---- rendering ---- */

  it("labels each new type and renders text answers with x/10 badges", async () => {
    const panel = await openReasoningDetail();

    expect(within(panel).getAllByText("General open-ended")).toHaveLength(1);
    expect(within(panel).getAllByText("Code: explain")).toHaveLength(1);
    expect(within(panel).getAllByText("Code: predict output")).toHaveLength(1);

    // Free-text rows never render an option list.
    expect(within(panel).queryAllByRole("list")).toHaveLength(0);

    // Correct + answered text lines carry the actual strings.
    expect(
      within(panel).getByText("Light scatters off air molecules (Rayleigh scattering)."),
    ).toBeInTheDocument();
    expect(
      within(panel).getByText("Rayleigh scattering of sunlight by air molecules."),
    ).toBeInTheDocument();
    expect(
      within(panel).getByText("It prints numbers from 0 up to 2."),
    ).toBeInTheDocument();

    expect(within(panel).getAllByText("8/10")).toHaveLength(1);
    expect(within(panel).getAllByText("5/10")).toHaveLength(1);
    expect(within(panel).getAllByText("0/10")).toHaveLength(1);
  });

  it("shows a remarks line only for the row that has remarks", async () => {
    const panel = await openReasoningDetail();

    expect(within(panel).getAllByText(/^Remarks:/)).toHaveLength(1);
    expect(
      within(panel).getByText("One clear sentence is enough."),
    ).toBeInTheDocument();
  });
});

/* ------------------------------------------------------------------ *
 * detailedGrading — pure draft/preview/payload helpers                *
 * ------------------------------------------------------------------ */

const GEN_RUBRIC_FIX = [
  { id: "c1", name: "Accuracy", description: "Factually correct.", weight: 60 },
  { id: "c2", name: "Reasoning", description: "Explains why.", weight: 40 },
];
const EXPLAIN_RUBRIC_FIX = [
  { id: "c1", name: "Accuracy", description: "Describes behavior correctly.", weight: 50 },
  { id: "c2", name: "Coverage", description: "Covers key steps.", weight: 50 },
];

const GRADING_ROWS = [
  {
    questionId: 21,
    questionText: "Pick option B.",
    questionType: "multiple-choice",
    options: ["A", "B", "C", "D"],
    chosenAnswer: "b",
    correctAnswer: "b",
    isCorrect: true,
    points: 1,
    maxPoints: 1,
    remarks: null,
    gradingStatus: "graded",
    criteriaResults: null,
    rubric: null,
  },
  {
    questionId: 22,
    questionText: "What is a closure and why is it useful?",
    questionType: "general-open-ended-objective",
    options: [],
    chosenAnswer: "A closure captures scope.",
    correctAnswer: "A closure is a function bundled with its lexical scope.",
    isCorrect: true,
    points: 7.6,
    maxPoints: 10,
    remarks: "Thin explanation.",
    gradingStatus: "graded",
    criteriaResults: [
      { criterion_id: "c1", name: "Accuracy", weight: 60, level: "complete", reason: "Fully met." },
      { criterion_id: "c2", name: "Reasoning", weight: 40, level: "partly_wrong", reason: "Thin explanation." },
    ],
    rubric: GEN_RUBRIC_FIX,
  },
  {
    questionId: 23,
    questionText: "Name the keyword used to inherit a class.",
    questionType: "short-answer",
    options: [],
    chosenAnswer: "inherits",
    correctAnswer: "extends",
    isCorrect: false,
    points: null,
    maxPoints: 10,
    remarks: null,
    gradingStatus: "failed",
    criteriaResults: null,
    rubric: [
      { id: "c1", name: "Correct answer", description: "The correct term.", weight: 100 },
    ],
  },
  {
    questionId: 24,
    questionText: "Explain what this snippet does.",
    questionType: "code-explain-open-ended-objective",
    options: [],
    chosenAnswer: "It loops.",
    correctAnswer: "It maps each element to itself plus one, producing [2].",
    isCorrect: false,
    points: null,
    maxPoints: 10,
    remarks: null,
    gradingStatus: "failed",
    criteriaResults: null,
    rubric: EXPLAIN_RUBRIC_FIX,
  },
];

const gradingDrafts = () => buildGradingDrafts(mapAnswerRows(GRADING_ROWS));

describe("detailedGrading helpers", () => {
  it("classifies rows and joins live descriptions onto stored criteria", () => {
    const drafts = gradingDrafts();

    expect(drafts.map((d) => d.kind)).toEqual([
      "readonly",
      "rubric-graded",
      "rubric-fresh",
      "rubric-fresh",
    ]);
    expect(drafts[1].criteria.map((c) => c.description)).toEqual([
      "Factually correct.",
      "Explains why.",
    ]);
    expect(drafts[2].criteria).toEqual([
      {
        criterion_id: "c1",
        name: "Correct answer",
        weight: 100,
        description: "The correct term.",
        level: null,
        reason: "",
      },
    ]);
  });

  it("previews points with server rounding (33/33/34, max 3 → 2.6)", () => {
    const row = {
      ...GRADING_ROWS[1],
      maxPoints: 3,
      rubric: [
        { id: "c1", name: "A", description: "a", weight: 33 },
        { id: "c2", name: "B", description: "b", weight: 33 },
        { id: "c3", name: "C", description: "c", weight: 34 },
      ],
      criteriaResults: [
        { criterion_id: "c1", name: "A", weight: 33, level: "minor_gaps", reason: "r" },
        { criterion_id: "c2", name: "B", weight: 33, level: "complete", reason: "r" },
        { criterion_id: "c3", name: "C", weight: 34, level: "correct_but_lacking", reason: "r" },
      ],
    };
    const [draft] = buildGradingDrafts(mapAnswerRows([row]));

    expect(previewQuestionPoints(draft)).toBe(2.6);
  });

  it("applies the zero gate in preview (first criterion unrelated ⇒ 0)", () => {
    const drafts = gradingDrafts();
    drafts[1].criteria[0].level = "unrelated";

    expect(previewQuestionPoints(drafts[1])).toBe(0);
  });

  it("marks a started-but-unfinished fresh answer incomplete and excludes it from the payload", () => {
    const drafts = gradingDrafts();
    drafts[3].criteria[0].level = "complete";

    expect(isDraftIncomplete(drafts[3])).toBe(true);
    expect(previewQuestionPoints(drafts[3])).toBeNull();
    expect(buildGradingPayload([drafts[3]])).toEqual([]);
  });

  it("builds a changed-only payload with full criteria per changed question and trimmed reasons", () => {
    const drafts = gradingDrafts();
    drafts[1].criteria[1].reason = "  Edited reason.  "; // reason-only change
    drafts[2].criteria[0].level = "complete";
    drafts[2].criteria[0].reason = "  Correct term.  ";

    expect(buildGradingPayload(drafts)).toEqual([
      {
        questionId: 22,
        criteria: [
          { criterion_id: "c1", level: "complete", reason: "Fully met." },
          { criterion_id: "c2", level: "partly_wrong", reason: "Edited reason." },
        ],
      },
      {
        questionId: 23,
        criteria: [{ criterion_id: "c1", level: "complete", reason: "Correct term." }],
      },
    ]);
  });
});

/* ------------------------------------------------------------------ *
 * Detailed grading view tab — rendering, drafts, save, back-confirm   *
 * ------------------------------------------------------------------ */

describe("Detailed grading view tab", () => {
  beforeEach(() => {
    // Fresh object per call, like a real fetch: the post-save invalidation
    // refetch must produce a new data identity for drafts to rebuild.
    examAttemptsApi.attemptDetail.mockImplementation(async () => ({
      questions: GRADING_ROWS.map((row) => ({ ...row })),
      attemptRemarks: SUMMARY,
      attemptStatus: "completed",
    }));
    examAttemptsApi.saveDetailedGrading.mockResolvedValue({
      attempt: { id: 1003, status: "completed", rawScore: 18.6, maxPossibleScore: 21, score: 88 },
      questions: [],
    });
  });

  // jsdom does not apply Tailwind's `hidden`, so scope card queries to the
  // grading section element instead of counting the hidden detail-tab cards.
  const gradingCards = async (panel) => {
    await waitFor(() =>
      expect(
        panel.querySelector('section[aria-label="Detailed grading"]'),
      ).not.toBeNull(),
    );
    return within(
      panel.querySelector('section[aria-label="Detailed grading"]'),
    ).findAllByRole("article");
  };

  async function openGradingTab() {
    renderAt("1");
    fireEvent.click(await screen.findByRole("button", { name: /Brian Okafor/ }));
    const panel = screen.getByRole("region", { name: "Attempt details" });
    fireEvent.click(within(panel).getByRole("button", { name: "Detailed grading view" }));
    const cards = await gradingCards(panel);
    // Cards default to collapsed; expand them like a teacher would.
    for (const card of cards) {
      const expandButton = within(card).queryByRole("button", { name: "Expand question" });
      if (expandButton) fireEvent.click(expandButton);
    }
    return { panel, cards };
  }

  const cardWith = (cards, questionText) =>
    cards.find((card) => within(card).queryByText(questionText));

  it("renders all questions with reference answers and editable rubric rows; MC stays read-only", async () => {
    const { panel, cards } = await openGradingTab();
    expect(cards).toHaveLength(4);

    const genCard = cardWith(cards, "What is a closure and why is it useful?");
    expect(within(genCard).getByText("Factually correct.")).toBeInTheDocument();
    expect(within(genCard).getByText("Explains why.")).toBeInTheDocument();
    expect(within(genCard).getByText(/60%/)).toBeInTheDocument();
    expect(within(genCard).getByText("7.6/10")).toBeInTheDocument();
    expect(within(genCard).getByLabelText("Level for Accuracy")).toHaveValue("complete");
    expect(within(genCard).getByLabelText("Level for Reasoning")).toHaveValue("partly_wrong");
    expect(within(genCard).getByLabelText("Reason for Reasoning")).toHaveValue("Thin explanation.");
    // Reference + student answers are shown read-only.
    expect(
      within(genCard).getByText("A closure is a function bundled with its lexical scope."),
    ).toBeInTheDocument();
    expect(within(genCard).getByText("A closure captures scope.")).toBeInTheDocument();

    const mcCard = cardWith(cards, "Pick option B.");
    expect(within(mcCard).getByText("1/1")).toBeInTheDocument();
    expect(within(mcCard).queryAllByRole("combobox")).toHaveLength(0);

    const shortCard = cardWith(cards, "Name the keyword used to inherit a class.");
    expect(within(shortCard).getByLabelText("Level for Correct answer")).toHaveValue("");
    expect(within(shortCard).getByLabelText("Reason for Correct answer")).toHaveValue("");
    // Badge + per-criterion contribution both render — while unselected.
    expect(within(shortCard).getAllByText("—")).toHaveLength(2);

    expect(within(panel).getByRole("button", { name: "Save changes" })).toBeDisabled();
    expect(within(panel).getByRole("button", { name: "Reset" })).toBeDisabled();
  });

  it("level change updates the preview total and contribution, and enables Save", async () => {
    const { panel, cards } = await openGradingTab();
    const genCard = cardWith(cards, "What is a closure and why is it useful?");

    fireEvent.change(within(genCard).getByLabelText("Level for Reasoning"), {
      target: { value: "complete" },
    });

    expect(within(genCard).getByText("10/10")).toBeInTheDocument();
    expect(within(genCard).getByText("4 pts")).toBeInTheDocument();
    expect(within(panel).getByRole("button", { name: "Save changes" })).not.toBeDisabled();
  });

  it("zero gate: setting the first criterion unrelated previews 0", async () => {
    const { cards } = await openGradingTab();
    const genCard = cardWith(cards, "What is a closure and why is it useful?");

    fireEvent.change(within(genCard).getByLabelText("Level for Accuracy"), {
      target: { value: "unrelated" },
    });

    expect(within(genCard).getByText("0/10")).toBeInTheDocument();
    expect(within(genCard).getByText("0 pts")).toBeInTheDocument();
  });

  it("edits survive tab switches; Reset restores loaded values", async () => {
    const { panel, cards } = await openGradingTab();
    const genCard = cardWith(cards, "What is a closure and why is it useful?");
    const reasoningLevel = within(genCard).getByLabelText("Level for Reasoning");

    fireEvent.change(reasoningLevel, { target: { value: "complete" } });
    fireEvent.click(within(panel).getByRole("button", { name: "Detailed attempt view" }));
    fireEvent.click(within(panel).getByRole("button", { name: "Detailed grading view" }));

    const cardsAgain = await gradingCards(panel);
    const genAgain = cardWith(cardsAgain, "What is a closure and why is it useful?");
    expect(within(genAgain).getByLabelText("Level for Reasoning")).toHaveValue("complete");

    fireEvent.click(within(panel).getByRole("button", { name: "Reset" }));
    expect(within(genAgain).getByLabelText("Level for Reasoning")).toHaveValue("partly_wrong");
    expect(within(panel).getByRole("button", { name: "Save changes" })).toBeDisabled();
  });

  it("a started fresh answer blocks Save until every criterion has a level", async () => {
    const { panel, cards } = await openGradingTab();
    const explCard = cardWith(cards, "Explain what this snippet does.");
    const saveButton = within(panel).getByRole("button", { name: "Save changes" });

    fireEvent.change(within(explCard).getByLabelText("Level for Accuracy"), {
      target: { value: "complete" },
    });
    expect(saveButton).toBeDisabled();
    expect(
      within(panel).getByText("Select a level for every criterion before saving."),
    ).toBeInTheDocument();

    fireEvent.change(within(explCard).getByLabelText("Level for Coverage"), {
      target: { value: "minor_gaps" },
    });
    expect(saveButton).not.toBeDisabled();
  });

  it("Save PUTs only changed questions (full criteria each) and clears drafts after success", async () => {
    // Second fetch (post-save invalidation) returns the persisted rows,
    // like the real server: deep-changed data defeats structural sharing
    // and triggers the draft rebuild.
    let detailCalls = 0;
    examAttemptsApi.attemptDetail.mockImplementation(async () => {
      detailCalls += 1;
      if (detailCalls === 1) {
        return {
          questions: GRADING_ROWS.map((row) => ({ ...row })),
          attemptRemarks: SUMMARY,
          attemptStatus: "completed",
        };
      }
      return {
        questions: GRADING_ROWS.map((row) => {
          if (row.questionId === 22) {
            return {
              ...row,
              criteriaResults: [
                row.criteriaResults[0],
                { ...row.criteriaResults[1], reason: "Edited reason." },
              ],
            };
          }
          if (row.questionId === 23) {
            return {
              ...row,
              points: 10,
              isCorrect: true,
              gradingStatus: "graded",
              criteriaResults: [
                { criterion_id: "c1", name: "Correct answer", weight: 100, level: "complete", reason: "Correct term." },
              ],
            };
          }
          return { ...row };
        }),
        attemptRemarks: SUMMARY,
        attemptStatus: "completed",
      };
    });

    const { panel, cards } = await openGradingTab();
    const genCard = cardWith(cards, "What is a closure and why is it useful?");
    const shortCard = cardWith(cards, "Name the keyword used to inherit a class.");

    fireEvent.change(within(genCard).getByLabelText("Reason for Reasoning"), {
      target: { value: "Edited reason." },
    });
    fireEvent.change(within(shortCard).getByLabelText("Level for Correct answer"), {
      target: { value: "complete" },
    });
    fireEvent.change(within(shortCard).getByLabelText("Reason for Correct answer"), {
      target: { value: "  Correct term.  " },
    });

    fireEvent.click(within(panel).getByRole("button", { name: "Save changes" }));

    await waitFor(() =>
      expect(examAttemptsApi.saveDetailedGrading).toHaveBeenCalledTimes(1),
    );
    expect(examAttemptsApi.saveDetailedGrading).toHaveBeenCalledWith("1", 1003, [
      {
        questionId: 22,
        criteria: [
          { criterion_id: "c1", level: "complete", reason: "Fully met." },
          { criterion_id: "c2", level: "partly_wrong", reason: "Edited reason." },
        ],
      },
      {
        questionId: 23,
        criteria: [{ criterion_id: "c1", level: "complete", reason: "Correct term." }],
      },
    ]);

    // Refetch rebuilds drafts from loaded values → clean again.
    await waitFor(() =>
      expect(within(panel).getByRole("button", { name: "Save changes" })).toBeDisabled(),
    );
  });

  it("successful save updates the header snapshot with the server totals", async () => {
    const { panel, cards } = await openGradingTab();
    const genCard = cardWith(cards, "What is a closure and why is it useful?");

    fireEvent.change(within(genCard).getByLabelText("Level for Reasoning"), {
      target: { value: "complete" },
    });
    fireEvent.click(within(panel).getByRole("button", { name: "Save changes" }));

    expect(
      await within(panel).findByText(
        `18.6/21 • ${formatSubmittedAt(BRIAN_ATTEMPT.submittedAt)}`,
      ),
    ).toBeInTheDocument();
  });

  it("failed save keeps edits and shows the error", async () => {
    examAttemptsApi.saveDetailedGrading.mockRejectedValue(
      new ApiError("Failed to save grading changes", { status: 500 }),
    );
    const { panel, cards } = await openGradingTab();
    const genCard = cardWith(cards, "What is a closure and why is it useful?");
    const reasonBox = within(genCard).getByLabelText("Reason for Reasoning");

    fireEvent.change(reasonBox, { target: { value: "Edited reason." } });
    fireEvent.click(within(panel).getByRole("button", { name: "Save changes" }));

    expect(await within(panel).findByRole("alert")).toHaveTextContent(
      "Failed to save grading changes",
    );
    expect(reasonBox).toHaveValue("Edited reason.");
    expect(within(panel).getByRole("button", { name: "Save changes" })).not.toBeDisabled();
  });

  it("Back with unsaved edits asks for confirmation; cancel stays, confirm leaves", async () => {
    const { panel, cards } = await openGradingTab();
    const genCard = cardWith(cards, "What is a closure and why is it useful?");

    fireEvent.change(within(genCard).getByLabelText("Level for Reasoning"), {
      target: { value: "complete" },
    });

    fireEvent.click(within(panel).getByRole("button", { name: "Back to attempts list" }));
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
    expect(screen.getByText("Discard unsaved grading changes?")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Keep editing" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(within(panel).getByRole("heading", { level: 2, name: "Brian Okafor" })).toBeInTheDocument();

    fireEvent.click(within(panel).getByRole("button", { name: "Back to attempts list" }));
    fireEvent.click(await screen.findByRole("button", { name: "Discard changes" }));
    expect(await screen.findByRole("button", { name: /Brian Okafor/ })).toBeInTheDocument();
  });

  it("inputs stay disabled when the attempt status is missing (stale backend)", async () => {
    examAttemptsApi.attemptDetail.mockResolvedValue({
      questions: GRADING_ROWS,
      attemptRemarks: SUMMARY,
      attemptStatus: null,
    });
    const { cards } = await openGradingTab();
    const genCard = cardWith(cards, "What is a closure and why is it useful?");

    expect(within(genCard).getByLabelText("Level for Accuracy")).toBeDisabled();
    expect(within(genCard).getByLabelText("Reason for Accuracy")).toBeDisabled();
  });
});
