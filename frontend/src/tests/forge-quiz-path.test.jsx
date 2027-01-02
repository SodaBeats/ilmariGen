import { useState } from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { MemoryRouter, Routes, Route, useLocation } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ForgeQuizAction } from "../features/quizzes/components/ForgeQuizAction";
import { QuizzesList } from "../features/quizzes/components/QuizzesList";
import { GradingDefaultsEditor } from "../features/quizzes/components/GradingDefaultsEditor";
import { RubricEditor } from "../features/quizzes/components/RubricEditor";
import {
  APP_GRADING_DEFAULTS,
  cloneGradingDefaults,
  gradingDefaultsExceeds100,
} from "../lib/gradingDefaults.js";
import { quizzesApi } from "../features/quizzes/api/quizzes.api.js";

// The forge flow runs the real mutation hooks against these two spies.
vi.mock("../features/quizzes/api/quizzes.api.js", () => ({
  quizzesApi: { create: vi.fn() },
}));
vi.mock("../features/classes/api/queries.js", () => ({
  useClasses: vi.fn(() => ({ data: [], isFetching: false, error: null })),
}));

// Both components keyed off the old /teacher path (the dashboard owns it now)
// — this guards the move to /teacher/exam-workstation.

const queryClient = () =>
  new QueryClient({ defaultOptions: { queries: { retry: false } } });

function LocationProbe() {
  const location = useLocation();
  return (
    <>
      <span data-testid="path">{location.pathname}</span>
      <span data-testid="state">{JSON.stringify(location.state ?? {})}</span>
    </>
  );
}

const SIDEBAR_PROPS = {
  isFetching: false,
  isError: false,
  quizzes: [{ id: 1, quizTitle: "Sample quiz", questionCount: 3 }],
  setSelectedQuizId: vi.fn(),
  selectedQuizId: null,
  onDeleteQuiz: vi.fn(),
};

describe("ForgeQuizAction — pathname gate", () => {
  const renderAt = (path) =>
    render(
      <QueryClientProvider client={queryClient()}>
        <MemoryRouter initialEntries={[path]}>
          <ForgeQuizAction selectedFile={null} setQuizMetadata={vi.fn()} />
        </MemoryRouter>
      </QueryClientProvider>,
    );

  it("shows the forge button on the exam workstation route", () => {
    renderAt("/teacher/exam-workstation");
    expect(
      screen.getByRole("button", { name: "Forge quiz" }),
    ).toBeInTheDocument();
  });

  it("hides it everywhere else (including the new /teacher dashboard)", () => {
    renderAt("/teacher");
    expect(
      screen.queryByRole("button", { name: "Forge quiz" }),
    ).toBeNull();
  });
});

describe("QuizzesList — create-quiz navigation", () => {
  it("sends Create new quiz to the exam workstation with the open-modal state", () => {
    render(
      <QueryClientProvider client={queryClient()}>
        <MemoryRouter initialEntries={["/teacher/quizzes"]}>
          <Routes>
            <Route
              path="*"
              element={
                <>
                  <QuizzesList {...SIDEBAR_PROPS} />
                  <LocationProbe />
                </>
              }
            />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: "+ Create new quiz" }));

    expect(screen.getByTestId("path").textContent).toBe(
      "/teacher/exam-workstation",
    );
    expect(screen.getByTestId("state").textContent).toBe(
      JSON.stringify({ openForgeQuizModal: true }),
    );
  });
});

describe("QuizzesList — pagination controls", () => {
  const renderSidebar = (props) =>
    render(
      <QueryClientProvider client={queryClient()}>
        <MemoryRouter initialEntries={["/teacher/quizzes"]}>
          <QuizzesList {...SIDEBAR_PROPS} {...props} />
        </MemoryRouter>
      </QueryClientProvider>,
    );

  it("stays hidden while everything fits on one page", () => {
    renderSidebar({ page: 0, totalQuizzes: 5 });

    expect(screen.queryByTitle("Next page")).toBeNull();
    expect(screen.queryByTitle("Previous page")).toBeNull();
  });

  it("enables Next, disables Prev on page 1, and fires onNextPage", () => {
    const onNextPage = vi.fn();
    renderSidebar({
      page: 0,
      totalQuizzes: 12,
      quizzes: SIDEBAR_PROPS.quizzes,
      onNextPage,
    });

    expect(screen.getByText("Page 1")).toBeInTheDocument();
    expect(screen.getByTitle("Previous page")).toBeDisabled();
    expect(screen.getByTitle("Next page")).toBeEnabled();

    fireEvent.click(screen.getByTitle("Next page"));
    expect(onNextPage).toHaveBeenCalledTimes(1);
  });

  it("keeps Prev reachable and disables Next when stranded on a later page", () => {
    const onPrevPage = vi.fn();
    renderSidebar({
      page: 2,
      totalQuizzes: 10, // both remaining items on page 3 were deleted
      quizzes: [],
      onPrevPage,
    });

    expect(screen.getByText("Page 3")).toBeInTheDocument();
    expect(screen.getByTitle("Previous page")).toBeEnabled();
    expect(screen.getByTitle("Next page")).toBeDisabled();

    fireEvent.click(screen.getByTitle("Previous page"));
    expect(onPrevPage).toHaveBeenCalledTimes(1);
  });
});

describe("grading defaults mirror", () => {
  it("covers all 6 types with weights totalling 100 and null exact-match rubrics", () => {
    expect(Object.keys(APP_GRADING_DEFAULTS)).toHaveLength(6);
    expect(APP_GRADING_DEFAULTS["multiple-choice"]).toEqual({
      max_points: 1,
      rubric: null,
    });
    expect(APP_GRADING_DEFAULTS["true-false"]).toEqual({
      max_points: 1,
      rubric: null,
    });
    for (const entry of Object.values(APP_GRADING_DEFAULTS)) {
      if (entry.rubric === null) {
        expect(entry.max_points).toBe(1);
      } else {
        expect(entry.max_points).toBe(10);
        expect(entry.rubric.reduce((sum, c) => sum + c.weight, 0)).toBe(100);
        expect(new Set(entry.rubric.map((c) => c.id)).size).toBe(
          entry.rubric.length,
        );
      }
    }
  });
});

describe("RubricEditor", () => {
  const criteria = [
    { id: "c1", name: "Accuracy", description: "Correct.", weight: 60 },
    { id: "c3", name: "Clarity", description: "Clear.", weight: 40 },
  ];

  it("adds a criterion with the highest numeric id plus one (c4, not a duplicate c3)", () => {
    const onChange = vi.fn();
    render(
      <RubricEditor
        questionType="short-answer"
        value={criteria}
        onChange={onChange}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Add criterion" }));

    expect(onChange).toHaveBeenCalledWith([
      ...criteria,
      { id: "c4", name: "", description: "", weight: 0 },
    ]);
  });

  it("removes a criterion immutably", () => {
    const onChange = vi.fn();
    render(
      <RubricEditor
        questionType="short-answer"
        value={criteria}
        onChange={onChange}
      />,
    );

    fireEvent.click(screen.getAllByRole("button", { name: "Remove criterion" })[0]);

    expect(onChange).toHaveBeenCalledWith([criteria[1]]);
    expect(criteria).toHaveLength(2);
  });

  it("shows the live total and the total-100 error", () => {
    render(
      <RubricEditor
        questionType="short-answer"
        value={[
          { id: "c1", name: "Accuracy", description: "Correct.", weight: 60 },
          { id: "c2", name: "Clarity", description: "Clear.", weight: 30 },
        ]}
        onChange={vi.fn()}
      />,
    );

    expect(screen.getByText("Total: 90/100")).toBeInTheDocument();
    expect(
      screen.getByText("Criterion weights must total exactly 100"),
    ).toBeInTheDocument();
  });

  it("over 100: weight inputs get a red frame and an exceed subtext, generic total error is replaced", () => {
    render(
      <RubricEditor
        questionType="short-answer"
        value={[
          { id: "c1", name: "Accuracy", description: "Correct.", weight: 60 },
          { id: "c2", name: "Clarity", description: "Clear.", weight: 50 },
        ]}
        onChange={vi.fn()}
      />,
    );

    expect(screen.getByText("Total: 110/100")).toBeInTheDocument();
    for (const input of screen.getAllByLabelText("Weight")) {
      expect(input.className).toContain("border-red-400/60");
    }
    expect(
      screen.getAllByText(/Criteria weights exceed 100/),
    ).toHaveLength(2);
    expect(
      screen.queryByText("Criterion weights must total exactly 100"),
    ).toBeNull();
  });
});

describe("gradingDefaultsExceeds100", () => {
  it("is false for the app defaults and true once any rubric tops 100", () => {
    expect(
      gradingDefaultsExceeds100(cloneGradingDefaults(APP_GRADING_DEFAULTS)),
    ).toBe(false);

    const over = cloneGradingDefaults(APP_GRADING_DEFAULTS);
    const first = over["short-answer"].rubric?.[0];
    if (first) first.weight = 150;
    expect(gradingDefaultsExceeds100(over)).toBe(true);
    expect(gradingDefaultsExceeds100(null)).toBe(false);
  });
});

describe("GradingDefaultsEditor", () => {
  it("renders one collapsible section per question type", () => {
    render(
      <GradingDefaultsEditor
        value={cloneGradingDefaults(APP_GRADING_DEFAULTS)}
        onChange={vi.fn()}
      />,
    );

    for (const label of [
      "Multiple choice",
      "True/False",
      "Short answer",
      "Open ended (Objective)",
      "Code Explanation - Open Ended (Objective)",
      "Code Output Prediction - Open Ended (Objective)",
    ]) {
      expect(screen.getByText(label)).toBeInTheDocument();
    }
  });

  it("multiple-choice section has max points but no rubric fields", () => {
    render(
      <GradingDefaultsEditor
        value={cloneGradingDefaults(APP_GRADING_DEFAULTS)}
        onChange={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /Multiple choice/ }));

    expect(screen.getByLabelText("Max points")).toHaveValue(1);
    expect(screen.queryByLabelText("Name")).toBeNull();
    expect(screen.queryByLabelText("Weight")).toBeNull();
  });

  it("reasoning section edits max points immutably", () => {
    const value = cloneGradingDefaults(APP_GRADING_DEFAULTS);
    const onChange = vi.fn();
    render(
      <GradingDefaultsEditor value={value} onChange={onChange} />,
    );

    fireEvent.click(screen.getByRole("button", { name: /Short answer/ }));
    expect(screen.getByLabelText("Max points")).toHaveValue(10);
    expect(screen.getByLabelText("Name")).toHaveValue("Correct answer");

    fireEvent.change(screen.getByLabelText("Max points"), {
      target: { value: "7" },
    });

    expect(onChange).toHaveBeenCalledWith({
      ...value,
      "short-answer": { ...value["short-answer"], max_points: 7 },
    });
    expect(value["short-answer"].max_points).toBe(10);
  });

  it("allows intermediate over-100 edits without snapping back to defaults", () => {
    function StatefulEditor() {
      const [value, setValue] = useState(() =>
        cloneGradingDefaults(APP_GRADING_DEFAULTS),
      );
      return (
        <GradingDefaultsEditor value={value} onChange={setValue} />
      );
    }
    render(<StatefulEditor />);

    fireEvent.click(screen.getByRole("button", { name: /Short answer/ }));
    fireEvent.change(screen.getByLabelText("Weight"), {
      target: { value: "150" },
    });

    // The edited (invalid) value stays in the field instead of resetting
    // to the default 100, and the exceed UI shows.
    expect(screen.getByLabelText("Weight")).toHaveValue(150);
    expect(screen.getByLabelText("Weight").className).toContain(
      "border-red-400/60",
    );
    expect(screen.getByText(/Criteria weights exceed 100/)).toBeInTheDocument();
  });
});

describe("ForgeQuizAction — grading defaults flow", () => {
  beforeEach(() => {
    quizzesApi.create.mockReset();
  });

  const openForgeModal = (setQuizMetadata) => {
    render(
      <QueryClientProvider client={queryClient()}>
        <MemoryRouter initialEntries={["/teacher/exam-workstation"]}>
          <ForgeQuizAction
            selectedFile={{ name: "Probe Quiz" }}
            setQuizMetadata={setQuizMetadata}
          />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Forge quiz" }));
    fireEvent.change(document.querySelector('input[type="datetime-local"]'), {
      target: { value: "2030-01-01T00:00" },
    });
  };

  it("blocks creation when a rubric total is invalid", () => {
    openForgeModal(vi.fn());

    fireEvent.click(screen.getByRole("button", { name: /Short answer/ }));
    fireEvent.change(screen.getByLabelText("Weight"), {
      target: { value: "99" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Create quiz" }));

    expect(quizzesApi.create).not.toHaveBeenCalled();
  });

  it("disables Create quiz while weights exceed 100", () => {
    openForgeModal(vi.fn());

    fireEvent.click(screen.getByRole("button", { name: /Short answer/ }));
    fireEvent.change(screen.getByLabelText("Weight"), {
      target: { value: "150" },
    });

    expect(screen.getByLabelText("Weight")).toHaveValue(150);
    expect(
      screen.getByRole("button", { name: "Create quiz" }),
    ).toBeDisabled();
    expect(quizzesApi.create).not.toHaveBeenCalled();
  });

  it("sends the preseeded app grading defaults on create", async () => {
    const setQuizMetadata = vi.fn();
    quizzesApi.create.mockResolvedValue({
      quiz: { id: 99 },
      message: "Quiz Forged!",
    });
    openForgeModal(setQuizMetadata);

    fireEvent.click(screen.getByRole("button", { name: "Create quiz" }));

    await waitFor(() => expect(quizzesApi.create).toHaveBeenCalledTimes(1));
    expect(quizzesApi.create).toHaveBeenCalledWith(
      expect.objectContaining({
        quizTitle: "Probe Quiz",
        gradingDefaults: APP_GRADING_DEFAULTS,
      }),
    );
    expect(setQuizMetadata).toHaveBeenCalledWith({ id: 99 });
  });
});
