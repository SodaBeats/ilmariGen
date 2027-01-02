import express from 'express';
import { db } from '../db/db.js';
import { verifyToken } from '../middlewares/auth.middleware.js';
import { verifyStudent } from '../middlewares/studentAuthz.middleware.js';
import { userBasedRateLimiter } from '../middlewares/userBasedRateLimiter.middleware.js';
import { scoreExactAnswer } from '../services/getScore.service.js';
import {
  gradeRubricAnswers,
  getGradingConfigForType,
  type ScoreableRubricQuestion,
} from '../services/gradeReasoning.js';
import { QuizAttemptsRepo } from '../repository/QuizAttemptsRepository.js';
import { AttemptAnswersRepo } from '../repository/AttemptsAnswersRepo.js';
import { QuestionsRepository } from '../repository/QuestionsRepository.js';
import { UserQuizzesRepository } from '../repository/UserQuizzesRepository.js';
import type { Question } from '../types/questionType.js';
import { isReasoningQuestionType } from '../types/questionType.js';
import { validateGradingEntry } from '../utils/gradingDefaults.util.js';
import { getSummaryRemarks } from '../services/summaryRemarks.service.js';
import { withRetry } from '../utils/withRetry.util.js';

const router = express.Router();

type ClassifiedKind = 'exact' | 'blank' | 'rubric' | 'invalid-rubric';

type ClassifiedQuestion = {
  question: Question;
  answer: string | null;
  kind: ClassifiedKind;
  maxPoints: number;
};

type GradedOutcome = {
  points: number;
  isCorrect: boolean;
  remarks: string | null;
};

//QUIZ SUBMIT
//Save-first flow: claim the attempt (in-progress -> grading) and persist
//every answer in one short transaction (exact/blank already graded, rubric
//answers pending), then grade with NO transaction open, persist each
//outcome, and finalize totals in a last short transaction. Grading failure
//marks only the affected answers failed (points=null, never 0) and the
//attempt needs-review.
router.patch(
  '/',
  verifyToken,
  verifyStudent,
  userBasedRateLimiter(3, 1),
  async (req, res, next) => {
    const { questions, answers, quiz, attemptId } = req.body;
    const userId = Number(req.user.id);

    if (!questions || !answers || !quiz?.id || !attemptId) {
      return res
        .status(400)
        .json({ success: false, message: 'Missing required fields' });
    }

    if (!Array.isArray(questions) || typeof answers !== 'object') {
      return res
        .status(400)
        .json({ success: false, message: 'Invalid submission payload' });
    }

    const quizId = Number(quiz.id);
    const numericAttemptId = Number(attemptId);
    if (
      !Number.isInteger(quizId) ||
      !Number.isInteger(numericAttemptId) ||
      quizId <= 0 ||
      numericAttemptId <= 0
    ) {
      return res
        .status(400)
        .json({ success: false, message: 'Invalid submission payload' });
    }

    const liveQuiz = await UserQuizzesRepository.getQuizById(quizId);
    if (!liveQuiz) {
      return res
        .status(404)
        .json({ success: false, message: 'Quiz not found' });
    }
    if (liveQuiz.status !== 'published') {
      return res
        .status(400)
        .json({ success: false, message: 'Quiz is not accepting submissions' });
    }
    if (Date.now() > new Date(liveQuiz.due_date).getTime()) {
      return res
        .status(400)
        .json({ success: false, message: 'Quiz is past the deadline' });
    }

    const liveQuestions =
      await QuestionsRepository.getQuestionsRelatedToQuiz(quizId);
    if (!liveQuestions || liveQuestions.length === 0) {
      return res
        .status(400)
        .json({ success: false, message: 'Quiz has no questions' });
    }

    const submittedQuestionIds = questions
      .map((question: Question) => Number(question?.id))
      .filter((id: number) => Number.isInteger(id));
    const liveQuestionIds = liveQuestions.map((question) => question.id);
    const liveQuestionIdSet = new Set(liveQuestionIds);
    const submittedQuestionIdSet = new Set(submittedQuestionIds);
    const submittedExactQuestionSet =
      submittedQuestionIds.length === liveQuestionIds.length &&
      submittedQuestionIdSet.size === liveQuestionIdSet.size &&
      [...submittedQuestionIdSet].every((id) => liveQuestionIdSet.has(id));

    if (!submittedExactQuestionSet) {
      return res.status(400).json({
        success: false,
        message: 'Submitted questions do not belong to this quiz',
      });
    }

    const safeQuestions: Question[] = liveQuestions.map((question) => ({
      id: question.id,
      quizId: question.quizId,
      questionText: question.questionText,
      questionType: question.questionType as Question['questionType'],
      timeLimit: question.timeLimit ?? 0,
      correctAnswer: question.correctAnswer ?? null,
      optionA: question.optionA ?? null,
      optionB: question.optionB ?? null,
      optionC: question.optionC ?? null,
      optionD: question.optionD ?? null,
      maxPoints: question.maxPoints ?? undefined,
      rubric: (question.rubric as Question['rubric']) ?? null,
    }));
    const safeAnswers = { ...answers };

    // Classify each question: exact-match (non-reasoning, or reasoning with
    // no stored rubric), blank rubric (synthesized 0, no AI call), rubric
    // pending (LLM), or invalid stored rubric (failed without an AI call).
    const classified: ClassifiedQuestion[] = [];
    const outcomes = new Map<number, GradedOutcome>();
    const failedIds = new Set<number>();

    for (const question of safeQuestions) {
      const rawAnswer = safeAnswers[question.id.toString()];
      const answer: string | null =
        typeof rawAnswer === 'string'
          ? rawAnswer
          : rawAnswer == null
            ? null
            : String(rawAnswer);
      const maxPoints = question.maxPoints ?? 1;
      const rubric = question.rubric;
      const hasRubric = Array.isArray(rubric) && rubric.length > 0;
      const isBlank = answer === null || answer.trim() === '';

      let kind: ClassifiedKind;
      if (isReasoningQuestionType(question.questionType) && hasRubric) {
        const rubricError = validateGradingEntry(question.questionType, {
          max_points: maxPoints,
          rubric,
        });
        kind =
          rubricError !== null
            ? 'invalid-rubric'
            : isBlank
              ? 'blank'
              : 'rubric';
      } else {
        kind = 'exact';
      }

      if (kind === 'exact') {
        const outcome = scoreExactAnswer(
          { correctAnswer: question.correctAnswer ?? null, maxPoints },
          answer,
        );
        outcomes.set(question.id, {
          points: outcome.points,
          isCorrect: outcome.isCorrect,
          remarks: null,
        });
      } else if (kind === 'blank') {
        outcomes.set(question.id, {
          points: 0,
          isCorrect: false,
          remarks: 'Blank answer',
        });
      } else if (kind === 'invalid-rubric') {
        failedIds.add(question.id);
      }

      classified.push({ question, answer, kind, maxPoints });
    }

    const initialAnswerRows = classified.map((entry) => {
      const { question, answer, kind } = entry;
      const base = {
        quiz_id: quizId,
        attempt_id: numericAttemptId,
        user_id: userId,
        question_id: question.id,
        chosen_answer: answer,
        correct_answer: question.correctAnswer ?? '',
      };

      switch (kind) {
        case 'exact': {
          const outcome = outcomes.get(question.id) as GradedOutcome;
          return {
            ...base,
            is_correct: outcome.isCorrect,
            points: outcome.points,
            remarks: null,
            criteria_results: null,
            grading_status: 'graded' as const,
          };
        }
        case 'blank':
          return {
            ...base,
            is_correct: false,
            points: 0,
            remarks: 'Blank answer',
            criteria_results: (question.rubric ?? []).map((criterion) => ({
              criterion_id: criterion.id,
              name: criterion.name,
              weight: criterion.weight,
              level: 'unrelated' as const,
              reason: 'Blank answer',
            })),
            grading_status: 'graded' as const,
          };
        case 'rubric':
          return {
            ...base,
            is_correct: false,
            points: null,
            remarks: null,
            criteria_results: null,
            grading_status: 'pending' as const,
          };
        case 'invalid-rubric':
          return {
            ...base,
            is_correct: false,
            points: null,
            remarks: null,
            criteria_results: null,
            grading_status: 'failed' as const,
          };
      }
    });

    // Save-first transaction: claim the attempt for grading and persist
    // every answer. No AI calls inside this transaction.
    let claimedAttemptId: number | null;
    try {
      claimedAttemptId = await db.transaction(async (tx) => {
        const claimed = await QuizAttemptsRepo.claimAttemptForGrading(
          quizId,
          numericAttemptId,
          userId,
          tx,
        );
        if (!claimed) return null;

        await AttemptAnswersRepo.insertAttemptAnswer(initialAnswerRows, tx);
        return claimed.id;
      });
    } catch (error) {
      return next(error);
    }

    if (!claimedAttemptId) {
      return res.status(409).json({
        success: false,
        message: 'Attempt is already completed or does not belong to you',
      });
    }

    // Grade pending rubric answers (no transaction open). Per type, as
    // before; outcomes/failures are persisted per answer as each type
    // returns. A type-level throw marks only that type's questions failed.
    const pendingRubric = classified.filter((entry) => entry.kind === 'rubric');
    const rubricTypes = [
      ...new Set(pendingRubric.map((entry) => entry.question.questionType)),
    ];

    await Promise.all(
      rubricTypes.map(async (questionType) => {
        const typeEntries = pendingRubric.filter(
          (entry) => entry.question.questionType === questionType,
        );
        const persistFailure = async (entry: ClassifiedQuestion) => {
          failedIds.add(entry.question.id);
          await AttemptAnswersRepo.updateAnswerGrading(
            numericAttemptId,
            entry.question.id,
            {
              points: null,
              criteria_results: null,
              grading_status: 'failed',
              is_correct: false,
              remarks: null,
            },
          );
        };

        try {
          const answersById: Record<string, string> = Object.fromEntries(
            typeEntries.map((entry) => [
              entry.question.id.toString(),
              entry.answer ?? '',
            ]),
          );
          const { results, failures } = await withRetry(
            () =>
              gradeRubricAnswers(
                typeEntries.map(
                  (entry) => entry.question as ScoreableRubricQuestion,
                ),
                answersById,
                getGradingConfigForType(questionType),
              ),
            {
              retries: 1,
              delayMs: 5000,
              label: `quizSubmit.rubricGrading.${questionType}`,
            },
          );
          const failureSet = new Set(failures);

          for (const entry of typeEntries) {
            const outcome = results[entry.question.id.toString()];
            if (!outcome || failureSet.has(entry.question.id.toString())) {
              await persistFailure(entry);
              continue;
            }

            outcomes.set(entry.question.id, {
              points: outcome.points,
              isCorrect: outcome.isCorrect,
              remarks: outcome.remarks,
            });
            await AttemptAnswersRepo.updateAnswerGrading(
              numericAttemptId,
              entry.question.id,
              {
                points: outcome.points,
                criteria_results: outcome.criteriaResults,
                grading_status: 'graded',
                is_correct: outcome.isCorrect,
                remarks: outcome.remarks,
              },
            );
          }
        } catch (error: any) {
          console.error(
            `[quizSubmit.route] Rubric grading for ${questionType} failed: `,
            error?.message ?? error,
          );
          for (const entry of typeEntries) {
            await persistFailure(entry);
          }
        }
      }),
    );

    if (failedIds.size > 0) {
      try {
        const flaggedAttemptId = await db.transaction(async (tx) => {
          const updated = await QuizAttemptsRepo.finalizeAttemptGrading(
            {
              status: 'needs-review',
              attempt_remarks:
                'Automated grading failed. Attempt needs manual review by the teacher.',
            },
            quizId,
            numericAttemptId,
            userId,
            tx,
          );
          return updated?.id ?? null;
        });

        if (!flaggedAttemptId) {
          return res.status(409).json({
            success: false,
            message: 'Attempt is already completed or does not belong to you',
          });
        }
      } catch (dbError: any) {
        console.error(
          '[quizSubmit.route] Failed to flag attempt as needs-review:',
          dbError,
        );
        return res.status(500).json({
          success: false,
          message:
            'Submission could not be completed. Please try again later.',
        });
      }
      return res.status(500).json({
        success: false,
        message:
          'Failed to grade open-ended questions. Attempt has been rendered invalid.',
      });
    }

    // All answers graded: recompute totals from the persisted outcomes
    // (integer hundredths, so raw_score is exact to 2dp), then summary.
    let rawHundredths = 0;
    let maxPossibleScore = 0;
    for (const entry of classified) {
      maxPossibleScore += entry.maxPoints;
      const outcome = outcomes.get(entry.question.id) as GradedOutcome;
      rawHundredths += Math.round(outcome.points * 100);
    }
    const rawScore = rawHundredths / 100;
    const percentileScore =
      maxPossibleScore > 0 ? Math.floor(rawHundredths / maxPossibleScore) : 0;

    const toFormattedAnswer = (entry: ClassifiedQuestion) => {
      const outcome = outcomes.get(entry.question.id) as GradedOutcome;
      return {
        quiz_id: quizId,
        attempt_id: numericAttemptId,
        user_id: userId,
        question_id: entry.question.id,
        chosen_answer: entry.answer,
        correct_answer: entry.question.correctAnswer ?? '',
        is_correct: outcome.isCorrect,
        points: outcome.points,
        remarks: outcome.remarks,
      };
    };
    const formattedAttemptAnswers = classified
      .filter((entry) => !isReasoningQuestionType(entry.question.questionType))
      .map(toFormattedAnswer);
    const formattedReasoningAttemptAnswers = classified
      .filter((entry) => isReasoningQuestionType(entry.question.questionType))
      .map(toFormattedAnswer);

    let attemptRemarks = 'Summary Unavailable';
    try {
      attemptRemarks = await getSummaryRemarks({
        formattedAttemptAnswers,
        formattedReasoningAttemptAnswers,
        normalQuestions: safeQuestions.filter(
          (q) => !isReasoningQuestionType(q.questionType),
        ),
        reasoningQuestions: safeQuestions.filter((q) =>
          isReasoningQuestionType(q.questionType),
        ),
      });
    } catch (error: any) {
      console.error(
        '[quizSubmit.route] Summary generation failed: ',
        error.message || error,
      );
    }

    try {
      const completedAttemptId = await db.transaction(async (tx) => {
        const updated = await QuizAttemptsRepo.finalizeAttemptGrading(
          {
            score: percentileScore,
            status: 'completed',
            raw_score: rawScore,
            max_possible_score: maxPossibleScore,
            attempt_remarks: attemptRemarks,
          },
          quizId,
          numericAttemptId,
          userId,
          tx,
        );
        return updated?.id ?? null;
      });

      if (!completedAttemptId) {
        return res.status(409).json({
          success: false,
          message: 'Attempt is already completed or does not belong to you',
        });
      }
    } catch (error) {
      return next(error);
    }

    return res
      .status(200)
      .json({ success: true, message: 'Attempt received!' });
  },
);

export default router;
