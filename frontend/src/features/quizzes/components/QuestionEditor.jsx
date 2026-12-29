import { useState, useEffect } from "react";
import { GenerationStatus } from "./GenerationStatus";
import toast from "react-hot-toast";
import { useAllDocuments } from "../../documents/api/queries.js";
import {
  useCreateQuestion,
  useGenerateQuestions,
  useUpdateQuestion,
} from "../api/mutations.js";
import { AddQuestionForm } from "./AddQuestionForm";
import { UpdateQuestionForm } from "./UpdateQuestionForm";
import { GenerateSettingsPanel } from "./GenerateSettingsPanel";
import { TokenUsageLine } from "./TokenUsageLine";
import {
  gradingForType,
  validateQuestionGrading,
} from "../../../lib/gradingDefaults.js";

// Per-question grading fields ({maxPoints, rubric}) for a type, resolved
// from the quiz's grading_defaults with app-default fallback.
function gradingFieldsForType(gradingDefaults, questionType) {
  const entry = gradingForType(gradingDefaults, questionType);
  return { maxPoints: entry.max_points, rubric: entry.rubric };
}

function blankQuestion(quizId, gradingDefaults, questionType) {
  return {
    quizId,
    questionText: "",
    questionType,
    optionA: "",
    optionB: "",
    optionC: "",
    optionD: "",
    correctAnswer: "",
    timeLimit: 60,
    ...gradingFieldsForType(gradingDefaults, questionType),
  };
}

export function QuestionEditor({
  selectedQuestion,
  setSelectedQuestionId,
  quizMetadata,
  onGenerationStart,
  onGenerationComplete,
}) {
  const [addMode, setAddMode] = useState(null);
  const [loading, setLoading] = useState(false);
  const [showSourcesDropdown, setShowSourcesDropdown] = useState(false);
  const [manualQuestion, setManualQuestion] = useState(() =>
    blankQuestion(
      quizMetadata?.id,
      quizMetadata?.gradingDefaults,
      "multiple-choice",
    ),
  );
  const [generateOptions, setGenerateOptions] = useState({
    questionType: "multiple-choice",
    timeLimit: 60,
    questionAmount: 5,
    sources: [],
    topic: "",
  });
  const updateDisabled = (quizMetadata?.attemptCount ?? 0) > 0;

  useEffect(() => {
    if (selectedQuestion) {
      const selectedType =
        selectedQuestion.questionType || "multiple-choice";
      const fallbackGrading = gradingFieldsForType(
        quizMetadata?.gradingDefaults,
        selectedType,
      );
      setManualQuestion({
        id: selectedQuestion.id,
        quizId: selectedQuestion.quizId,
        questionText: selectedQuestion.questionText || "",
        questionType: selectedType,
        optionA: selectedQuestion.optionA || "",
        optionB: selectedQuestion.optionB || "",
        optionC: selectedQuestion.optionC || "",
        optionD: selectedQuestion.optionD || "",
        correctAnswer: selectedQuestion.correctAnswer || "",
        timeLimit: selectedQuestion.timeLimit || 60,
        // Stored grading values shown as-is (deep-cloned rubric); defaults
        // only fill fields that are absent entirely (stale cache rows).
        maxPoints: selectedQuestion.maxPoints ?? fallbackGrading.maxPoints,
        rubric: Array.isArray(selectedQuestion.rubric)
          ? selectedQuestion.rubric.map((criterion) => ({ ...criterion }))
          : selectedQuestion.rubric !== undefined
            ? selectedQuestion.rubric
            : fallbackGrading.rubric,
      });
      setAddMode("edit");
    } else {
      setManualQuestion(
        blankQuestion(
          quizMetadata?.id || null,
          quizMetadata?.gradingDefaults,
          "multiple-choice",
        ),
      );
      setAddMode(null);
    }
  }, [selectedQuestion, quizMetadata?.id, quizMetadata?.gradingDefaults]);

  const createQuestion = useCreateQuestion();
  const updateQuestion = useUpdateQuestion();
  const generateQuestions = useGenerateQuestions();

  const { data: documentsData, error: documentsError } = useAllDocuments({
    enabled: addMode === "generate",
  });
  const documents = Array.isArray(documentsData?.documents)
    ? documentsData.documents
    : [];
  const docFetchError = Boolean(documentsError);

  const handleToggleSource = (docId) => {
    setGenerateOptions((prev) => {
      const currentSources = prev.sources;
      const normalizedDocId = Number(docId);
      const isSelected = currentSources.some(
        (id) => Number(id) === normalizedDocId,
      );
      return {
        ...prev,
        sources: isSelected
          ? currentSources.filter((id) => Number(id) !== normalizedDocId)
          : [...currentSources, normalizedDocId],
      };
    });
  };

  const handleManualQuestionSubmit = async () => {
    if (!manualQuestion.questionText) {
      toast.error("Please input a question");
      return;
    }

    if (manualQuestion.timeLimit < 1) {
      toast.error("Time limit is required");
      return;
    }

    const gradingError = validateQuestionGrading(
      manualQuestion.questionType,
      manualQuestion.maxPoints,
      manualQuestion.rubric,
    );
    if (gradingError) {
      toast.error(gradingError);
      return;
    }

    try {
      await createQuestion.mutateAsync(manualQuestion);
      toast.success("Question Added!");
      setSelectedQuestionId(null);
      setAddMode(null);
      setManualQuestion(
        blankQuestion(
          quizMetadata?.id,
          quizMetadata?.gradingDefaults,
          manualQuestion.questionType,
        ),
      );
    } catch (error) {
      console.error(error);
    }
  };

  const handleQuestionUpdateSubmit = async () => {
    const gradingError = validateQuestionGrading(
      manualQuestion.questionType,
      manualQuestion.maxPoints,
      manualQuestion.rubric,
    );
    if (gradingError) {
      toast.error(gradingError);
      return;
    }

    try {
      await updateQuestion.mutateAsync({
        quizId: quizMetadata?.id,
        question: manualQuestion,
      });
      toast.success("Question Updated!");
    } catch (error) {
      console.error(`Question update error: ${error}`);
      setAddMode(null);
      setSelectedQuestionId(null);
    }
  };

  const handleGenerate = async () => {
    if (loading) return;
    if (
      generateOptions.questionAmount > 10 ||
      generateOptions.questionAmount < 1
    )
      return toast.error("Maximum of 10 questions per generation");
    setLoading(true);
    onGenerationStart(generateOptions.questionAmount);
    let failed = false;
    try {
      await generateQuestions.mutateAsync({
        quizId: quizMetadata.id,
        generateOptions,
      });

      toast.success("Generated questions added successfully");
    } catch (error) {
      failed = true;
      console.error(error);
    } finally {
      setLoading(false);
      onGenerationComplete(failed);
    }
  };

  const handleManualQuestionCancel = () => {
    setAddMode(null);
    setSelectedQuestionId(null);
    setManualQuestion(
      blankQuestion(
        quizMetadata?.id,
        quizMetadata?.gradingDefaults,
        manualQuestion.questionType,
      ),
    );
  };

  const view = loading ? "generate" : addMode;

  return (
    <div className="flex-1 min-h-0 ml-0 mr-3 my-3 flex flex-col font-body rounded-lg bg-surface overflow-hidden border border-accent">
      <div className="p-3.5 bg-specialsurface border-b border-muted/20 flex justify-between items-start gap-3">
        <div>
          <h2 className="text-sm font-display font-semibold text-inkondark">
            Question editor
          </h2>
          {updateDisabled ? (
            <p className="text-xs text-warn mt-0.5">
              Chosen exam has existing attempts. Cannot be updated.
            </p>
          ) : (
            <p className="text-xs text-muted mt-0.5">
              {quizMetadata
                ? `Editing questions for: "${quizMetadata.quizTitle}"`
                : "No exam selected"}
            </p>
          )}
        </div>
        <TokenUsageLine kind="generation" />
      </div>
      <GenerationStatus
        isGenerating={loading}
        amount={generateOptions.questionAmount}
        topic={generateOptions.topic}
      />
      <div className="flex-1 p-4 overflow-y-auto space-y-4 qe-scroll">
        {quizMetadata ? (
          view === "manual" ? (
            <AddQuestionForm
              question={manualQuestion}
              setQuestion={setManualQuestion}
              onSubmit={handleManualQuestionSubmit}
              onCancel={handleManualQuestionCancel}
              gradingDefaults={quizMetadata.gradingDefaults}
            />
          ) : view === "edit" ? (
            <UpdateQuestionForm
              question={manualQuestion}
              setQuestion={setManualQuestion}
              onSubmit={handleQuestionUpdateSubmit}
              onCancel={handleManualQuestionCancel}
              updateDisabled={updateDisabled}
              gradingDefaults={quizMetadata.gradingDefaults}
            />
          ) : view === "generate" ? (
            <GenerateSettingsPanel
              loading={loading}
              generateOptions={generateOptions}
              setGenerateOptions={setGenerateOptions}
              showSourcesDropdown={showSourcesDropdown}
              setShowSourcesDropdown={setShowSourcesDropdown}
              documents={documents}
              docFetchError={docFetchError}
              onToggleSource={handleToggleSource}
              onGenerate={handleGenerate}
              onCancel={() => setAddMode(null)}
            />
          ) : (
            <div className="space-y-3 text-sm">
              <button
                onClick={() => setAddMode("generate")}
                disabled={updateDisabled}
                className="group w-full rounded-lg p-4 text-left transition-all bg-darkslate hover:bg-darkslate/30 border border-muted/20 disabled:cursor-not-allowed disabled:bg-muted disabled:hover:bg-muted"
              >
                <div className="text-base font-display font-semibold text-inkondark flex items-center gap-2 group-disabled:text-ink/90">
                  Generate
                </div>
                <div className="mt-1 text-muted group-disabled:text-ink/70">
                  Use AI to generate questions for you
                </div>
              </button>

              <button
                onClick={() => setAddMode("manual")}
                disabled={updateDisabled}
                className="group w-full rounded-lg p-4 text-left transition-all bg-darkslate hover:bg-darkslate/30 border border-muted/20 disabled:cursor-not-allowed disabled:bg-muted disabled:hover:bg-muted"
              >
                <div className="text-base font-display font-semibold text-inkondark group-disabled:text-ink/90">
                  Make your own
                </div>
                <div className="mt-1 text-muted group-disabled:text-ink/70">
                  Manually create a custom question
                </div>
              </button>
            </div>
          )
        ) : (
          <div className="text-inkondark text-sm">
            Select a file from the sidebar to start creating questions
          </div>
        )}
      </div>
    </div>
  );
}
