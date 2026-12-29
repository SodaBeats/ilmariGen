import type { QuestionType } from './questionType.js';

export type RubricCriterion = {
  id: string;
  name: string;
  description: string;
  weight: number;
};

/** Stored shape of one `grading_defaults[type]` entry (and of a question's grading values). */
export type GradingEntry = {
  max_points: number;
  rubric: RubricCriterion[] | null;
};

/** Stored shape of `quizzes_db.grading_defaults`: one entry per question type. */
export type GradingDefaults = Record<QuestionType, GradingEntry>;
