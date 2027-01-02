// Exact-match scoring win: MC/TF (and legacy rubric-less questions routed
// here) award their stored max_points on an exact string match.
// Types -----------------------------------------------------------------------
import { type QuestionType } from '../types/questionType.js';
export interface Question {
  id: number;
  documentId: number;
  questionText: string;
  questionType: QuestionType;
  correctAnswer: string | null;
  optionA: string | null;
  optionB: string | null;
  optionC: string | null;
  optionD: string | null;
  maxPoints?: number | null;
}

type ScoreableQuestion = Pick<
  Question,
  'id' | 'correctAnswer' | 'questionType' | 'questionText' | 'maxPoints'
>;

/** Per-question exact-match outcome: full max_points when correct, else 0. */
export const scoreExactAnswer = (
  question: Pick<ScoreableQuestion, 'correctAnswer' | 'maxPoints'>,
  userAnswer: string | null | undefined,
): { isCorrect: boolean; points: number } => {
  const isCorrect =
    question.correctAnswer !== null && userAnswer === question.correctAnswer;
  return {
    isCorrect,
    points: isCorrect ? (question.maxPoints ?? 1) : 0,
  };
};

// main function --------------------------------------------------------------
export const getScore = (
  questions: ScoreableQuestion[],
  answers: Record<string, string> | null,
) => {
  if (!answers || questions.length === 0) {
    return 0;
  }

  try {
    return questions.reduce((totalScore, q) => {
      if (q.correctAnswer === null) {
        return totalScore;
      }

      return totalScore + scoreExactAnswer(q, answers[q.id.toString()]).points;
    }, 0);
  } catch (err: any) {
    console.error(err);
    throw new Error(`Failed to grade answers: ${err.message}`);
  }
};
