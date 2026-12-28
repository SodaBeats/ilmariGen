import express from 'express';
import { db } from '../db/db.js';
import { verifyToken } from '../middlewares/auth.middleware.js';
import { userBasedRateLimiter } from '../middlewares/userBasedRateLimiter.middleware.js';
import { getScore } from '../services/getScore.service.js';
import {
  getGradingConfigForType,
  getReasoningScoreObject,
  type ReasoningGradingResult,
} from '../services/gradeReasoning.js';
import { QuizAttemptsRepo } from '../repository/QuizAttemptsRepository.js';
import { AttemptAnswersRepo } from '../repository/AttemptsAnswersRepo.js';
import { QuestionsRepository } from '../repository/QuestionsRepository.js';
import { UserQuizzesRepository } from '../repository/UserQuizzesRepository.js';
import type { Question } from '../types/questionType.js';
import { isReasoningQuestionType } from '../types/questionType.js';
import { getSummaryRemarks } from '../services/summaryRemarks.service.js';
import { withRetry } from '../utils/withRetry.util.js';

const router = express.Router();

//QUIZ SUBMIT
//update attempt with score and marked "complete"
router.patch(
  '/',
  verifyToken,
  userBasedRateLimiter(3, 1),
  async (req, res, next) => {
    const { questions, answers, quiz, attemptId } = req.body;
    const userId = Number(req.user.id);
    let reasoningQuestionsAnswers: Record<string, string> = {};
    let attemptRemarks = 'Summary Unavailable';
    let genOpenEndedAnswers: Record<string, string> = {};
    let shortAnsAnswers: Record<string, string> = {};
    let codeExplainAnswers: Record<string, string> = {};
    let codePredictAnswers: Record<string, string> = {};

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
      // Carried for completeness only — scoring still uses today's constants
      // (part 1 stores max_points/rubric, it does not grade with them), and
      // rubric is deliberately not forwarded into grading payloads.
      maxPoints: question.maxPoints ?? undefined,
    }));
    const safeAnswers = { ...answers };

    // separate reasoning questions (LLM-graded 0-10) to a new array
    const reasoningQuestions = safeQuestions.filter((q: Question) => {
      return isReasoningQuestionType(q.questionType);
    });

    // separate answers for each question type
    for (const q of reasoningQuestions) {
      switch (q.questionType) {
        case 'short-answer':
          shortAnsAnswers[q.id.toString()] = safeAnswers[q.id.toString()] ?? '';
          delete safeAnswers[q.id.toString()];
          break;
        case 'code-explain-open-ended-objective':
          codeExplainAnswers[q.id.toString()] =
            safeAnswers[q.id.toString()] ?? '';
          delete safeAnswers[q.id.toString()];
          break;
        case 'code-output-predict-open-ended-objective':
          codePredictAnswers[q.id.toString()] =
            safeAnswers[q.id.toString()] ?? '';
          delete safeAnswers[q.id.toString()];
          break;
        case 'general-open-ended-objective':
          genOpenEndedAnswers[q.id.toString()] =
            safeAnswers[q.id.toString()] ?? '';
          delete safeAnswers[q.id.toString()];
          break;
      }
    }

    reasoningQuestionsAnswers = {
      ...genOpenEndedAnswers,
      ...shortAnsAnswers,
      ...codeExplainAnswers,
      ...codePredictAnswers,
    };

    // separate normal (exact-match, 1 pt) questions to a new array
    const normalQuestions = safeQuestions.filter((q: Question) => {
      return !isReasoningQuestionType(q.questionType);
    });

    // get total score for 'multiple-choice' and 'true-false' questions
    const normalQuestionsScore = getScore(
      normalQuestions.map((question) => ({
        ...question,
        correctAnswer: question.correctAnswer ?? null,
      })),
      safeAnswers,
    );

    const genOpenEndedQuestions = safeQuestions.filter(
      (q) => q.questionType === 'general-open-ended-objective',
    );
    const shortAnswerQuestions = safeQuestions.filter(
      (q) => q.questionType === 'short-answer',
    );
    const codeExplainQuestions = safeQuestions.filter(
      (q) => q.questionType === 'code-explain-open-ended-objective',
    );
    const codePredictQuestions = safeQuestions.filter(
      (q) => q.questionType === 'code-output-predict-open-ended-objective',
    );

    // get score array for 'reasoning' questions
    let reasoningQuestionsScoreObject: ReasoningGradingResult = {
      scores: {},
      remarks: {},
    };

    if (reasoningQuestions.length > 0) {
      try {
        const [
          genOpenEndedScoreObj,
          shortAnswerScoreObj,
          codeExplainScoreObj,
          codePredictScoreObj,
        ] = await Promise.all([
          genOpenEndedQuestions.length > 0
            ? withRetry(
                () =>
                  getReasoningScoreObject(
                    genOpenEndedQuestions,
                    genOpenEndedAnswers,
                    getGradingConfigForType('general-open-ended-objective'),
                  ),
                {
                  retries: 1,
                  delayMs: 5000,
                  label: 'quizSubmit.genOpenEndedGrading',
                },
              )
            : undefined,
          shortAnswerQuestions.length > 0
            ? withRetry(
                () =>
                  getReasoningScoreObject(
                    shortAnswerQuestions,
                    shortAnsAnswers,
                    getGradingConfigForType('short-answer'),
                  ),
                {
                  retries: 1,
                  delayMs: 5000,
                  label: 'quizSubmit.shortAnswerGrading',
                },
              )
            : undefined,
          codeExplainQuestions.length > 0
            ? withRetry(
                () =>
                  getReasoningScoreObject(
                    codeExplainQuestions,
                    codeExplainAnswers,
                    getGradingConfigForType(
                      'code-explain-open-ended-objective',
                    ),
                  ),
                {
                  retries: 1,
                  delayMs: 5000,
                  label: 'quizSubmit.codeExplainGrading',
                },
              )
            : undefined,
          codePredictQuestions.length > 0
            ? withRetry(
                () =>
                  getReasoningScoreObject(
                    codePredictQuestions,
                    codePredictAnswers,
                    getGradingConfigForType(
                      'code-output-predict-open-ended-objective',
                    ),
                  ),
                {
                  retries: 1,
                  delayMs: 5000,
                  label: 'quizSubmit.codePredictGrading',
                },
              )
            : undefined,
        ]);

        for (const scoreObj of [
          genOpenEndedScoreObj,
          shortAnswerScoreObj,
          codeExplainScoreObj,
          codePredictScoreObj,
        ]) {
          if (!scoreObj) continue;
          Object.assign(reasoningQuestionsScoreObject.scores, scoreObj.scores);
          Object.assign(
            reasoningQuestionsScoreObject.remarks,
            scoreObj.remarks,
          );
        }
      } catch (error: any) {
        console.error(
          '[quizSubmit.route] Reasoning grading failed after retries: ',
          error,
        );
        try {
          const formattedAttemptAnswers = normalQuestions.map((q: Question) => {
            return {
              quiz_id: quizId,
              attempt_id: numericAttemptId,
              user_id: userId,
              question_id: q.id,
              chosen_answer: safeAnswers[q.id.toString()] ?? null,
              correct_answer: q.correctAnswer ?? '',
              is_correct:
                (safeAnswers[q.id.toString()] ?? null) === q.correctAnswer,
              points:
                (safeAnswers[q.id.toString()] ?? null) === q.correctAnswer
                  ? 1
                  : 0,
            };
          });

          const formattedReasoningAttemptAnswers = reasoningQuestions.map(
            (q: Question) => {
              return {
                quiz_id: quizId,
                attempt_id: numericAttemptId,
                user_id: userId,
                question_id: q.id,
                chosen_answer:
                  reasoningQuestionsAnswers[q.id.toString()] ?? null,
                correct_answer: q.correctAnswer ?? '',
                is_correct: false,
                remarks: '',
                points: 0,
              };
            },
          );
          const flaggedAttemptId = await db.transaction(async (tx) => {
            const updatedAttempt = await QuizAttemptsRepo.updateAttempt(
              {
                score: 0,
                status: 'needs-review',
                raw_score: 0,
                max_possible_score: 0,
                attempt_remarks:
                  'Automated grading failed. Attempt needs manual review by the teacher.',
              },
              quizId,
              numericAttemptId,
              userId,
              tx,
            );

            if (!updatedAttempt) return null;

            await AttemptAnswersRepo.insertAttemptAnswer(
              formattedAttemptAnswers,
              tx,
            );
            await AttemptAnswersRepo.insertAttemptAnswer(
              formattedReasoningAttemptAnswers,
              tx,
            );

            return updatedAttempt.id;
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
    }

    // get total score for 'reasoning' questions
    const reasoningQuestionsRawScore = Object.values(
      reasoningQuestionsScoreObject.scores,
    ).reduce((sum, val) => {
      const numericVal = typeof val === 'number' ? val : 0;
      return sum + numericVal;
    }, 0);

    // calculate max possible score based on question point
    // (multiple-choice, true-false = 1 pt)
    // (reasoning types = 10 pts)
    const maxPossibleScore =
      normalQuestions.length * 1 + reasoningQuestions.length * 10;
    const rawScore = normalQuestionsScore + reasoningQuestionsRawScore;
    const percentileScore =
      maxPossibleScore > 0
        ? Math.floor((rawScore / maxPossibleScore) * 100)
        : 0;

    const formattedAttemptAnswers = normalQuestions.map((q: Question) => {
      return {
        quiz_id: quizId,
        attempt_id: numericAttemptId,
        user_id: userId,
        question_id: q.id,
        chosen_answer: safeAnswers[q.id.toString()] ?? null,
        correct_answer: q.correctAnswer ?? '',
        is_correct: (safeAnswers[q.id.toString()] ?? null) === q.correctAnswer,
        points:
          (safeAnswers[q.id.toString()] ?? null) === q.correctAnswer ? 1 : 0,
      };
    });

    const formattedReasoningAttemptAnswers = reasoningQuestions.map(
      (q: Question) => {
        const score =
          reasoningQuestionsScoreObject.scores[q.id.toString()] ?? 0;
        const remarks =
          reasoningQuestionsScoreObject.remarks[q.id.toString()] ?? null;
        return {
          quiz_id: quizId,
          attempt_id: numericAttemptId,
          user_id: userId,
          question_id: q.id,
          chosen_answer: reasoningQuestionsAnswers[q.id.toString()] ?? null,
          correct_answer: q.correctAnswer ?? '',
          is_correct: score >= 7,
          remarks,
          points: score,
        };
      },
    );

    try {
      attemptRemarks = await getSummaryRemarks({
        formattedAttemptAnswers,
        formattedReasoningAttemptAnswers,
        normalQuestions,
        reasoningQuestions,
      });
    } catch (error: any) {
      console.error(
        '[quizSubmit.route] Summary generation failed: ',
        error.message || error,
      );
    }

    const formattedData = {
      score: percentileScore,
      status: 'completed',
      raw_score: rawScore,
      max_possible_score: maxPossibleScore,
      attempt_remarks: attemptRemarks,
    };

    try {
      const completedAttemptId = await db.transaction(async (tx) => {
        const updatedAttempt = await QuizAttemptsRepo.updateAttempt(
          formattedData,
          quizId,
          numericAttemptId,
          userId,
          tx,
        );

        if (!updatedAttempt) return;

        await AttemptAnswersRepo.insertAttemptAnswer(
          formattedAttemptAnswers,
          tx,
        );
        await AttemptAnswersRepo.insertAttemptAnswer(
          formattedReasoningAttemptAnswers,
          tx,
        );

        return updatedAttempt.id;
      });

      if (!completedAttemptId) {
        return res.status(409).json({
          success: false,
          message: 'Attempt is already completed or does not belong to you',
        });
      }

      return res
        .status(200)
        .json({ success: true, message: 'Attempt received!' });
    } catch (error) {
      return next(error);
    }
  },
);

export default router;
