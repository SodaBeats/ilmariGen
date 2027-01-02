import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { QuestionList } from "../features/quizzes/components/QuizzesQuestionList.jsx";

const noop = () => {};

const editingQuestion = {
  id: 7,
  questionText: "Explain closures",
  questionType: "short-answer",
  optionA: "",
  optionB: "",
  optionC: "",
  optionD: "",
  correctAnswer: "A closure bundles a function with its lexical scope.",
  timeLimit: 60,
  maxPoints: 10,
  rubric: [
    { id: "c1", name: "Accuracy", description: "Factually correct.", weight: 100 },
  ],
};

function renderEditView(question, setEditingQuestion = noop) {
  return render(
    <QuestionList
      isFetching={false}
      questions={[]}
      onUpdateQuestion={noop}
      selectedQuiz={{ id: 1, attemptCount: 0 }}
      editingQuestion={question}
      setEditingQuestion={setEditingQuestion}
    />,
  );
}

// Labels here aren't associated via htmlFor, so locate the correct-answer
// control structurally: it lives in the label's parent block.
function correctAnswerControl() {
  return screen
    .getByText("Correct answer")
    .parentElement.querySelector("textarea, select");
}

describe("QuestionList edit view correct-answer field", () => {
  it.each([
    "short-answer",
    "general-open-ended-objective",
    "code-explain-open-ended-objective",
    "code-output-predict-open-ended-objective",
  ])("shows a reference-answer textarea for %s", (questionType) => {
    renderEditView({ ...editingQuestion, questionType });

    const control = correctAnswerControl();
    expect(control.tagName).toBe("TEXTAREA");
    expect(control.value).toBe(
      "A closure bundles a function with its lexical scope.",
    );
    expect(
      screen.getByPlaceholderText("Enter the reference answer..."),
    ).not.toBeNull();
  });

  it("writes typed reference answers back through setEditingQuestion", () => {
    const setEditingQuestion = vi.fn();
    renderEditView(editingQuestion, setEditingQuestion);

    fireEvent.change(
      screen.getByPlaceholderText("Enter the reference answer..."),
      { target: { value: "Any valid answer: it returns 42" } },
    );

    expect(setEditingQuestion).toHaveBeenCalledWith(
      expect.objectContaining({
        correctAnswer: "Any valid answer: it returns 42",
      }),
    );
  });

  it("keeps the A-D select for multiple-choice", () => {
    renderEditView({ ...editingQuestion, questionType: "multiple-choice" });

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
    renderEditView({ ...editingQuestion, questionType: "true-false" });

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

describe("QuestionList edit view grading fields", () => {
  it("shows stored max points and rubric for a reasoning question", () => {
    renderEditView(editingQuestion);

    expect(screen.getByLabelText("Max points")).toHaveValue(10);
    expect(screen.getByLabelText("Name")).toHaveValue("Accuracy");
    expect(screen.getByLabelText("Weight")).toHaveValue(100);
    expect(
      screen.getByRole("button", { name: "Save changes" }),
    ).not.toBeDisabled();
  });

  it("shows max points but no rubric editor for multiple-choice", () => {
    renderEditView({ ...editingQuestion, questionType: "multiple-choice" });

    expect(screen.getByLabelText("Max points")).toBeInTheDocument();
    expect(screen.queryByLabelText("Name")).toBeNull();
    expect(screen.queryByRole("button", { name: "Add criterion" })).toBeNull();
  });

  it("disables Save while rubric weights exceed 100, with the exceed subtext", () => {
    renderEditView({
      ...editingQuestion,
      rubric: [
        { id: "c1", name: "Accuracy", description: "Correct.", weight: 110 },
      ],
    });

    expect(screen.getByText(/Criteria weights exceed 100/)).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Save changes" }),
    ).toBeDisabled();
  });

  it("disables Save for a legacy reasoning question whose rubric is null", () => {
    renderEditView({ ...editingQuestion, rubric: null });

    expect(
      screen.getByRole("button", { name: "Add criterion" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Save changes" }),
    ).toBeDisabled();
  });

  it("deep-clones the rubric when opening the editor from the list", () => {
    const setEditingQuestion = vi.fn();
    render(
      <QuestionList
        isFetching={false}
        questions={[editingQuestion]}
        onUpdateQuestion={noop}
        selectedQuiz={{ id: 1, attemptCount: 0 }}
        editingQuestion={null}
        setEditingQuestion={setEditingQuestion}
      />,
    );

    fireEvent.click(screen.getByText(/Q1:/));

    const drafts = setEditingQuestion.mock.calls
      .map(([draft]) => draft)
      .filter(Boolean);
    const draft = drafts[drafts.length - 1];
    expect(draft.rubric).toEqual(editingQuestion.rubric);
    expect(draft.rubric).not.toBe(editingQuestion.rubric);
    expect(draft.rubric[0]).not.toBe(editingQuestion.rubric[0]);
  });
});
