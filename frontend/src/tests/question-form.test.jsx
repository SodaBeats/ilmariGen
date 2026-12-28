import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { QuestionForm } from "../features/quizzes/components/QuestionForm.jsx";
import { APP_GRADING_DEFAULTS } from "../lib/gradingDefaults.js";

const noop = () => {};

const baseQuestion = {
  questionText: "",
  questionType: "multiple-choice",
  optionA: "",
  optionB: "",
  optionC: "",
  optionD: "",
  correctAnswer: "",
  timeLimit: 60,
  maxPoints: 1,
  rubric: null,
};

function renderForm(question, setQuestion = noop, gradingDefaults) {
  return render(
    <QuestionForm
      question={question}
      setQuestion={setQuestion}
      onSubmit={noop}
      onCancel={noop}
      submitLabel="Done"
      gradingDefaults={gradingDefaults}
    />,
  );
}

// Labels in QuestionForm aren't associated via htmlFor, so locate the
// correct-answer control structurally: it lives in the label's parent block.
function correctAnswerControl() {
  return screen
    .getByText("Correct answer")
    .parentElement.querySelector("textarea, select");
}

function maxPointsControl() {
  return screen
    .getByText("Max points")
    .parentElement.querySelector("input");
}

describe("QuestionForm correct-answer inputs", () => {
  it.each([
    "short-answer",
    "general-open-ended-objective",
    "code-explain-open-ended-objective",
    "code-output-predict-open-ended-objective",
  ])("shows a reference-answer textarea for %s", (questionType) => {
    renderForm({
      ...baseQuestion,
      questionType,
      correctAnswer: "A closure bundles a function with its lexical scope.",
    });

    const control = correctAnswerControl();
    expect(control.tagName).toBe("TEXTAREA");
    expect(control.value).toBe(
      "A closure bundles a function with its lexical scope.",
    );
    expect(
      screen.getByPlaceholderText("Enter the reference answer..."),
    ).not.toBeNull();
    // Time limit must still render alongside the new field.
    expect(screen.getByPlaceholderText("Enter time in seconds")).not.toBeNull();
  });

  it("writes typed reference answers back through setQuestion", () => {
    const setQuestion = vi.fn();
    renderForm({ ...baseQuestion, questionType: "short-answer" }, setQuestion);

    fireEvent.change(
      screen.getByPlaceholderText("Enter the reference answer..."),
      { target: { value: "Any valid answer: it returns 42" } },
    );

    expect(setQuestion).toHaveBeenCalledWith(
      expect.objectContaining({
        correctAnswer: "Any valid answer: it returns 42",
      }),
    );
  });

  it("keeps the A-D select for multiple-choice", () => {
    renderForm({ ...baseQuestion, questionType: "multiple-choice" });

    const control = correctAnswerControl();
    expect(control.tagName).toBe("SELECT");
    expect(Array.from(control.options).map((o) => o.value)).toEqual([
      "",
      "a",
      "b",
      "c",
      "d",
    ]);
    expect(
      screen.queryByPlaceholderText("Enter the reference answer..."),
    ).toBeNull();
  });

  it("keeps the True/False select for true-false", () => {
    renderForm({ ...baseQuestion, questionType: "true-false" });

    const control = correctAnswerControl();
    expect(control.tagName).toBe("SELECT");
    expect(Array.from(control.options).map((o) => o.value)).toEqual([
      "",
      "true",
      "false",
    ]);
    expect(
      screen.queryByPlaceholderText("Enter the reference answer..."),
    ).toBeNull();
  });
});

describe("QuestionForm grading fields", () => {
  const ALL_TYPES = [
    "multiple-choice",
    "true-false",
    "short-answer",
    "general-open-ended-objective",
    "code-explain-open-ended-objective",
    "code-output-predict-open-ended-objective",
  ];

  it.each(ALL_TYPES)("shows a Max points input for %s", (questionType) => {
    renderForm({ ...baseQuestion, questionType, maxPoints: 4 });

    expect(maxPointsControl().value).toBe("4");
  });

  it.each([
    "short-answer",
    "general-open-ended-objective",
    "code-explain-open-ended-objective",
    "code-output-predict-open-ended-objective",
  ])("shows the rubric editor for %s", (questionType) => {
    renderForm({
      ...baseQuestion,
      questionType,
      maxPoints: 10,
      rubric: [
        { id: "c1", name: "Accuracy", description: "Correct.", weight: 100 },
      ],
    });

    expect(screen.getByLabelText("Name")).toHaveValue("Accuracy");
    expect(
      screen.getByRole("button", { name: "Add criterion" }),
    ).toBeInTheDocument();
  });

  it.each(["multiple-choice", "true-false"])(
    "hides the rubric editor for %s",
    (questionType) => {
      renderForm({ ...baseQuestion, questionType });

      expect(screen.queryByLabelText("Name")).toBeNull();
      expect(screen.queryByRole("button", { name: "Add criterion" })).toBeNull();
    },
  );

  it("resets maxPoints/rubric from the quiz defaults when the type changes", () => {
    const customRubric = [
      {
        id: "c1",
        name: "Custom criterion",
        description: "Custom description.",
        weight: 100,
      },
    ];
    const gradingDefaults = JSON.parse(
      JSON.stringify(APP_GRADING_DEFAULTS),
    );
    gradingDefaults["short-answer"] = { max_points: 5, rubric: customRubric };
    const setQuestion = vi.fn();
    const { container } = renderForm(
      { ...baseQuestion, questionType: "multiple-choice", maxPoints: 1 },
      setQuestion,
      gradingDefaults,
    );

    fireEvent.change(container.querySelector("select"), {
      target: { value: "short-answer" },
    });

    expect(setQuestion).toHaveBeenCalledTimes(1);
    const updated = setQuestion.mock.calls[0][0];
    expect(updated).toEqual(
      expect.objectContaining({
        questionType: "short-answer",
        maxPoints: 5,
        rubric: customRubric,
      }),
    );
    // Reset values are a copy, not a reference into the quiz defaults.
    expect(updated.rubric).not.toBe(customRubric);
  });

  it("writes max points and rubric edits back without mutating the original rubric", () => {
    const rubric = [
      { id: "c1", name: "Accuracy", description: "Correct.", weight: 100 },
    ];
    const setQuestion = vi.fn();
    renderForm(
      {
        ...baseQuestion,
        questionType: "short-answer",
        maxPoints: 9,
        rubric,
      },
      setQuestion,
    );

    fireEvent.change(maxPointsControl(), { target: { value: "7" } });
    expect(setQuestion).toHaveBeenCalledWith(
      expect.objectContaining({ maxPoints: 7 }),
    );

    setQuestion.mockClear();
    fireEvent.change(screen.getByLabelText("Name"), {
      target: { value: "Precision" },
    });
    const updated = setQuestion.mock.calls[0][0];
    expect(updated.rubric[0].name).toBe("Precision");
    expect(rubric[0].name).toBe("Accuracy");
  });
});
