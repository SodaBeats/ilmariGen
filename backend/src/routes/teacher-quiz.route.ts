import express from 'express';
import type { Request, Response, NextFunction } from 'express';
import { type Quiz, Accessibility } from '../types/quizType.js';
import { isReasoningQuestionType } from '../types/questionType.js';
import { verifyToken } from '../middlewares/auth.middleware.js';
import { verifyTeacher } from '../middlewares/teacherAuthz.middleware.js';
import { userBasedRateLimiter } from '../middlewares/userBasedRateLimiter.middleware.js';
import {
  isStatusOnlyUpdate,
  quizInputValidator,
  quizPatchInputValidator,
} from '../middlewares/quizInputValidator.middleware.js';
import { questionInputValidator } from '../middlewares/questionValidator.middleware.js';
import { UserQuizzesRepository } from '../repository/UserQuizzesRepository.js';
import { QuestionsRepository } from '../repository/QuestionsRepository.js';
import { QuizAttemptsRepo } from '../repository/QuizAttemptsRepository.js';
import { AttemptAnswersRepo } from '../repository/AttemptsAnswersRepo.js';
import { db } from '../db/db.js';
import { QuizAccessRepo } from '../repository/QuizAccessRepo.js';
import { rejectIfQuizLocked } from '../utils/quizLock.util.js';
import {
  LEVEL_SCORES,
  computeManualRubricOutcome,
} from '../services/gradeReasoning.js';
import type { RubricLevel } from '../services/gradeReasoning.js';
import type { CriterionResultRow } from '../repository/AttemptsAnswersRepo.js';
import type { RubricCriterion } from '../types/gradingType.js';

const router = express.Router();

router.use(verifyToken, verifyTeacher);

// ROUTER FOR MAKING QUIZ ---------------------------------------------
router.post(
  '/',
  userBasedRateLimiter(3, 3),
  quizInputValidator,
  async (req: Request, res: Response, next: NextFunction) => {
    const { id, role } = req.user;

    const normalized: Quiz = {
      user_id: id,
      quiz_title: req.body.quizTitle,
      quiz_description: req.body.description,
      share_token: req.body.shareToken,
      accessibility: req.body.accessibility,
      max_attempts: req.body.maxAttempts,
      due_date: new Date(req.body.dueDate),
      status: req.body.status,
      misc: req.body.misc,
      grading_defaults: req.body.gradingDefaults,
    };

    try {
      //insert quiz data to database
      const newQuiz = await db.transaction(async (tx) => {
        const quiz = await UserQuizzesRepository.insertNewQuiz(normalized, tx);
        if (!quiz) {
          throw new Error('Failed to create quiz');
        }
        if (req.body.classIds?.length > 0) {
          const quizAccessInsert = await QuizAccessRepo.insert(
            quiz.id,
            req.body.classIds,
            tx,
          );
          if (!quizAccessInsert)
            throw new Error('Failed to handle accessibility');
        }

        return quiz;
      });

      return res
        .status(201)
        .json({ success: true, message: 'Quiz Forged!', quiz: newQuiz });
    } catch (error: any) {
      if (error.cause?.code === '23505') {
        return res.status(500).json({ message: 'Share token is taken' });
      }
      return next(error);
    }
  },
);

// ROUTER FOR GETTING ALL QUIZ RELATED TO USER ----------------------------------------
// Query params: limit/offset (pagination) plus optional filters —
// search (title substring), status (draft|published), access (comma-separated
// class ids, OR semantics, restricted quizzes only), sort (newest|oldest).
// Invalid filter values are a 400, not a silent default.
router.get('/', userBasedRateLimiter(5, 50), async (req, res, next) => {
  const limit = Number(req.query.limit) || 20;
  const offset = Number(req.query.offset) || 0;
  const MAX_LIMIT = 20;

  if (limit < 0 || offset < 0 || limit > MAX_LIMIT) {
    return res
      .status(400)
      .json({ success: false, message: 'Invalid pagination parameters' });
  }

  const search =
    typeof req.query.search === 'string' ? req.query.search.trim() : '';

  let status: 'draft' | 'published' | undefined;
  if (req.query.status !== undefined) {
    if (
      typeof req.query.status !== 'string' ||
      !['draft', 'published'].includes(req.query.status)
    ) {
      return res
        .status(400)
        .json({ success: false, message: 'Invalid status filter' });
    }
    status = req.query.status as 'draft' | 'published';
  }

  let sort: 'newest' | 'oldest' | undefined;
  if (req.query.sort !== undefined) {
    if (
      typeof req.query.sort !== 'string' ||
      !['newest', 'oldest'].includes(req.query.sort)
    ) {
      return res
        .status(400)
        .json({ success: false, message: 'Invalid sort option' });
    }
    sort = req.query.sort as 'newest' | 'oldest';
  }

  let access: number[] | undefined;
  // `access=` (empty) is treated as absent; repeated/array values are
  // rejected rather than guessed at.
  if (typeof req.query.access === 'string') {
    if (req.query.access !== '') {
      const ids = req.query.access.split(',').map((token) => Number(token));
      if (ids.some((id) => !Number.isInteger(id) || id <= 0)) {
        return res
          .status(400)
          .json({ success: false, message: 'Invalid access filter' });
      }
      access = ids;
    }
  } else if (req.query.access !== undefined) {
    return res
      .status(400)
      .json({ success: false, message: 'Invalid access filter' });
  }

  const filters = {
    search: search || undefined,
    status,
    access,
    sort,
  };

  try {
    //count all questions assigned to a quiz
    const userQuizzes = await UserQuizzesRepository.getAllUserQuizzes(
      req.user.id,
      limit,
      offset,
      filters,
    );
    const totalQuizzes = await UserQuizzesRepository.countTotalQuizzes(
      req.user.id,
      filters,
    );
    return res.status(200).json({ success: true, userQuizzes, totalQuizzes });
  } catch (error) {
    next(error);
  }
});

// ROUTER FOR GETTING ALL QUESTIONS RELATED TO QUIZ ------------------------------------
router.get(
  '/questions',
  userBasedRateLimiter(5, 10),
  async (req, res, next) => {
    const { quizId } = req.query;
    if (!quizId) {
      return res
        .status(400)
        .json({ success: false, message: 'You must select a quiz' });
    }

    try {
      const quizInfo = await UserQuizzesRepository.getQuizById(Number(quizId));
      if (!quizInfo || quizInfo.user_id !== req.user.id) {
        return res
          .status(404)
          .json({ success: false, message: 'Quiz not found' });
      }

      const questionList = await QuestionsRepository.getQuestionsRelatedToQuiz(
        Number(quizId),
      );

      if (questionList.length < 1) {
        return res.status(404).json({
          success: false,
          message: 'There are no questions in this quiz',
        });
      }

      return res.status(200).json({ success: true, questionList });
    } catch (error) {
      return next(error);
    }
  },
);

// ROUTER FOR EXAM DETAILS (attempts page, left panel) ------------------------------------
router.get('/:quizId', userBasedRateLimiter(5, 10), async (req, res, next) => {
  const quizId = Number(req.params.quizId);
  if (Number.isNaN(quizId)) {
    return res.status(400).json({ success: false, message: 'Invalid Quiz ID' });
  }

  try {
    const quizInfo = await UserQuizzesRepository.getQuizById(quizId);
    if (!quizInfo || quizInfo.user_id !== req.user.id) {
      return res
        .status(404)
        .json({ success: false, message: 'Quiz not found' });
    }

    const exam = await UserQuizzesRepository.getQuizDetails(quizId);
    if (!exam) {
      return res
        .status(404)
        .json({ success: false, message: 'Quiz not found' });
    }

    return res.status(200).json({ success: true, exam });
  } catch (error) {
    return next(error);
  }
});

// ROUTER TO CHECK IF QUIZ HAS ATTEMPTS ----------------------------------------------
router.get(
  '/:quizId/attempts',
  userBasedRateLimiter(3, 3),
  async (req, res, next) => {
    const quizId = Number(req.params.quizId);
    if (Number.isNaN(quizId)) {
      return res
        .status(400)
        .json({ success: false, message: 'Invalid Quiz ID' });
    }
    try {
      const quizInfo = await UserQuizzesRepository.getQuizById(Number(quizId));
      if (!quizInfo || quizInfo.user_id !== req.user.id) {
        return res
          .status(404)
          .json({ success: false, message: 'Quiz not found' });
      }

      const attemptsExist =
        await QuizAttemptsRepo.getFirstFinishedAttempt(quizId);
      if (!attemptsExist) {
        return res
          .status(404)
          .json({ success: false, message: 'No attempts yet' });
      }
      return res.status(200).json({ success: true });
    } catch (error) {
      next(error);
    }
  },
);

// ROUTER FOR THE ATTEMPTS LIST (attempts page, right panel) ------------------------------
// Empty arrays are a valid 200 ("no submissions yet"), unlike the existence
// check above. Registered before GET /:quizId/attempts/:attemptId so "list"
// never matches the :attemptId param.
router.get(
  '/:quizId/attempts/list',
  userBasedRateLimiter(5, 10),
  async (req, res, next) => {
    const quizId = Number(req.params.quizId);
    if (Number.isNaN(quizId)) {
      return res
        .status(400)
        .json({ success: false, message: 'Invalid Quiz ID' });
    }

    try {
      const quizInfo = await UserQuizzesRepository.getQuizById(quizId);
      if (!quizInfo || quizInfo.user_id !== req.user.id) {
        return res
          .status(404)
          .json({ success: false, message: 'Quiz not found' });
      }

      const { attempts, students } =
        await QuizAttemptsRepo.getCompletedAttemptsWithStudents(quizId);

      const needsReview = await QuizAttemptsRepo.getNeedingReview(quizId);

      return res
        .status(200)
        .json({ success: true, attempts, students, needsReview });
    } catch (error) {
      return next(error);
    }
  },
);

// ROUTER FOR ONE ATTEMPT'S DETAIL (attempts page detail view) --------------------------
// Returns the per-question answer rows plus the attempt's summary remarks
// (attempt_remarks) — the header (score/date/student) reads those off the
// already-fetched list row. Registered after /attempts/list so "list" is
// never swallowed by :attemptId.
router.get(
  '/:quizId/attempts/:attemptId',
  userBasedRateLimiter(5, 10),
  async (req, res, next) => {
    const quizId = Number(req.params.quizId);
    const attemptId = Number(req.params.attemptId);
    if (Number.isNaN(quizId) || Number.isNaN(attemptId)) {
      return res
        .status(400)
        .json({ success: false, message: 'Invalid Quiz or Attempt ID' });
    }

    try {
      const quizInfo = await UserQuizzesRepository.getQuizById(quizId);
      if (!quizInfo || quizInfo.user_id !== req.user.id) {
        return res
          .status(404)
          .json({ success: false, message: 'Quiz not found' });
      }

      const attempt = await QuizAttemptsRepo.getAttemptForQuiz(
        attemptId,
        quizId,
      );
      if (!attempt) {
        return res
          .status(404)
          .json({ success: false, message: 'Attempt not found' });
      }

      const answerRows =
        await AttemptAnswersRepo.getAttemptAnswersWithQuestions(attemptId);

      const questions = answerRows.map((row) => ({
        questionId: row.questionId,
        questionText: row.questionText,
        questionType: row.questionType,
        options: [row.optionA, row.optionB, row.optionC, row.optionD].filter(
          (option): option is string => option != null,
        ),
        chosenAnswer: row.chosenAnswer,
        correctAnswer: row.correctAnswer,
        isCorrect: row.isCorrect,
        points: row.points, // null for failed answers — never coerced to 0
        maxPoints: row.maxPoints,
        remarks: row.remarks,
        criteriaResults: row.criteriaResults,
        gradingStatus: row.gradingStatus,
        rubric: row.rubric,
      }));

      return res.status(200).json({
        success: true,
        questions,
        attemptRemarks: attempt.attemptRemarks ?? null,
        attemptStatus: attempt.status ?? null,
      });
    } catch (error) {
      return next(error);
    }
  },
);

//Error carrying an HTTP status, thrown inside the grading transaction and
//mapped back to a response by the PUT handler below.
type HttpStatusError = Error & { statusCode: number };
const httpError = (statusCode: number, message: string): HttpStatusError =>
  Object.assign(new Error(message), { statusCode });

// ROUTER TO SAVE MANUAL RUBRIC RE-GRADING (detailed grading view) --------
// One PUT for the whole attempt carrying only the questions the teacher
// changed. All validation + writes run in one transaction against a fresh
// re-read; points/remarks/is_correct and (when fully graded) the attempt
// totals are recomputed server-side — client-sent points are never trusted.
router.put(
  '/:quizId/attempts/:attemptId/grading',
  userBasedRateLimiter(5, 10),
  async (req, res, next) => {
    const quizId = Number(req.params.quizId);
    const attemptId = Number(req.params.attemptId);
    if (Number.isNaN(quizId) || Number.isNaN(attemptId)) {
      return res
        .status(400)
        .json({ success: false, message: 'Invalid Quiz or Attempt ID' });
    }

    //Basic payload shape (exact criterion-set validation needs the DB read).
    const rawQuestions = req.body?.questions;
    if (!Array.isArray(rawQuestions) || rawQuestions.length === 0) {
      return res
        .status(400)
        .json({ success: false, message: 'No grading changes supplied' });
    }

    const submitted: Array<{
      questionId: number;
      criteria: Map<string, { level: RubricLevel; reason: string }>;
    }> = [];
    const seenQuestionIds = new Set<number>();
    for (const item of rawQuestions) {
      const questionId = item?.questionId;
      if (!Number.isInteger(questionId)) {
        return res.status(400).json({
          success: false,
          message: 'Each grading change needs an integer questionId',
        });
      }
      if (seenQuestionIds.has(questionId)) {
        return res.status(400).json({
          success: false,
          message: `Duplicate grading change for question ${questionId}`,
        });
      }
      seenQuestionIds.add(questionId);

      const rawCriteria = item?.criteria;
      if (!Array.isArray(rawCriteria) || rawCriteria.length === 0) {
        return res.status(400).json({
          success: false,
          message: `Question ${questionId} needs at least one criterion grade`,
        });
      }

      const criteria = new Map<
        string,
        { level: RubricLevel; reason: string }
      >();
      for (const criterion of rawCriteria) {
        const criterionId = criterion?.criterion_id;
        if (typeof criterionId !== 'string' || criterionId.trim() === '') {
          return res.status(400).json({
            success: false,
            message: `Question ${questionId} has a criterion without an id`,
          });
        }
        if (criteria.has(criterionId)) {
          return res.status(400).json({
            success: false,
            message: `Duplicate grade for criterion ${criterionId} on question ${questionId}`,
          });
        }
        if (
          typeof criterion.level !== 'string' ||
          !(criterion.level in LEVEL_SCORES)
        ) {
          return res.status(400).json({
            success: false,
            message: `Invalid level for criterion ${criterionId} on question ${questionId}`,
          });
        }
        if (typeof criterion.reason !== 'string') {
          return res.status(400).json({
            success: false,
            message: `Reason for criterion ${criterionId} on question ${questionId} must be text`,
          });
        }
        criteria.set(criterionId, {
          level: criterion.level as RubricLevel,
          reason: criterion.reason.trim(),
        });
      }
      submitted.push({ questionId, criteria });
    }

    try {
      const quizInfo = await UserQuizzesRepository.getQuizById(quizId);
      if (!quizInfo || quizInfo.user_id !== req.user.id) {
        return res
          .status(404)
          .json({ success: false, message: 'Quiz not found' });
      }

      const attempt = await QuizAttemptsRepo.getAttemptForQuiz(
        attemptId,
        quizId,
      );
      if (!attempt) {
        return res
          .status(404)
          .json({ success: false, message: 'Attempt not found' });
      }
      if (attempt.status !== 'completed' && attempt.status !== 'needs-review') {
        return res.status(409).json({
          success: false,
          message: 'Attempt is not ready for grading edits',
        });
      }

      const result = await db.transaction(async (tx) => {
        const freshAttempt = await QuizAttemptsRepo.getAttemptForQuiz(
          attemptId,
          quizId,
          tx,
        );
        if (!freshAttempt) {
          throw httpError(404, 'Attempt not found');
        }
        if (
          freshAttempt.status !== 'completed' &&
          freshAttempt.status !== 'needs-review'
        ) {
          throw httpError(409, 'Attempt is not ready for grading edits');
        }

        const rows = await AttemptAnswersRepo.getAttemptAnswersForGrading(
          attemptId,
          tx,
        );
        const rowByQuestionId = new Map(rows.map((row) => [row.questionId, row]));

        const updatedQuestions: Array<{
          questionId: number;
          points: number;
          isCorrect: boolean;
          remarks: string | null;
          gradingStatus: string;
        }> = [];

        for (const change of submitted) {
          const row = rowByQuestionId.get(change.questionId);
          if (!row) {
            throw httpError(
              400,
              `Question ${change.questionId} is not part of this attempt`,
            );
          }

          const stored = row.criteriaResults as CriterionResultRow[] | null;
          let expected: Array<{ id: string; name: string; weight: number }>;
          if (stored != null) {
            expected = stored.map((criterion) => ({
              id: criterion.criterion_id,
              name: criterion.name,
              weight: criterion.weight,
            }));
          } else if (row.gradingStatus === 'failed') {
            const liveRubric = row.rubric as RubricCriterion[] | null;
            if (!Array.isArray(liveRubric) || liveRubric.length === 0) {
              throw httpError(
                400,
                `Question ${change.questionId} has no rubric to grade against`,
              );
            }
            expected = liveRubric.map((criterion) => ({
              id: criterion.id,
              name: criterion.name,
              weight: criterion.weight,
            }));
          } else {
            throw httpError(
              400,
              `Question ${change.questionId} has no rubric grades to edit`,
            );
          }

          const expectedIds = new Set(expected.map((criterion) => criterion.id));
          const matchesExactly =
            change.criteria.size === expectedIds.size &&
            expected.every((criterion) => change.criteria.has(criterion.id));
          if (!matchesExactly) {
            throw httpError(
              400,
              `Criteria for question ${change.questionId} do not match the question rubric`,
            );
          }

          const outcome = computeManualRubricOutcome(
            expected,
            Object.fromEntries(change.criteria),
            row.maxPoints,
          );

          await AttemptAnswersRepo.updateAnswerGrading(
            attemptId,
            change.questionId,
            {
              points: outcome.points,
              criteria_results: outcome.criteriaResults,
              grading_status: 'graded',
              is_correct: outcome.isCorrect,
              remarks: outcome.remarks,
            },
            tx,
          );

          row.points = outcome.points;
          row.gradingStatus = 'graded';
          updatedQuestions.push({
            questionId: change.questionId,
            points: outcome.points,
            isCorrect: outcome.isCorrect,
            remarks: outcome.remarks,
            gradingStatus: 'graded',
          });
        }

        const allGraded = rows.every((row) => row.gradingStatus === 'graded');
        if (!allGraded) {
          return {
            attempt: {
              id: freshAttempt.id,
              status: freshAttempt.status,
              rawScore: freshAttempt.rawScore,
              maxPossibleScore: freshAttempt.maxPossibleScore,
              score: freshAttempt.score,
            },
            questions: updatedQuestions,
          };
        }

        //Same integer-hundredths totals math as the submit flow.
        let rawHundredths = 0;
        let maxPossibleScore = 0;
        for (const row of rows) {
          maxPossibleScore += row.maxPoints;
          rawHundredths += Math.round((row.points ?? 0) * 100);
        }
        const updatedAttempt = await QuizAttemptsRepo.updateAttemptTotals(
          attemptId,
          quizId,
          {
            status: 'completed',
            raw_score: rawHundredths / 100,
            max_possible_score: maxPossibleScore,
            score:
              maxPossibleScore > 0
                ? Math.floor(rawHundredths / maxPossibleScore)
                : 0,
            //Manual completion clears the automated-failure remark.
            ...(freshAttempt.status === 'needs-review'
              ? { attempt_remarks: 'none' }
              : {}),
          },
          tx,
        );
        if (!updatedAttempt) {
          throw httpError(404, 'Attempt not found');
        }

        return { attempt: updatedAttempt, questions: updatedQuestions };
      });

      return res.status(200).json({
        success: true,
        attempt: result.attempt,
        questions: result.questions,
      });
    } catch (error) {
      const statusCode = (error as Partial<HttpStatusError>)?.statusCode;
      if (statusCode) {
        return res.status(statusCode).json({
          success: false,
          message: (error as Error).message,
        });
      }
      return next(error);
    }
  },
);

// ROUTER TO GET METRICS FOR DASHBOARD ----------------------------------------------
router.get(
  '/:quizId/metrics',
  userBasedRateLimiter(5, 10),
  async (req, res, next) => {
    const quizId = Number(req.params.quizId);
    const { role } = req.user;
    if (Number.isNaN(quizId)) {
      return res
        .status(400)
        .json({ success: false, message: 'Invalid Quiz ID' });
    }

    try {
      const quizInfo = await UserQuizzesRepository.getQuizById(Number(quizId));
      if (!quizInfo || quizInfo.user_id !== req.user.id) {
        return res
          .status(404)
          .json({ success: false, message: 'Quiz not found' });
      }

      const [totalTakersAndAverage, highestScoreAndUser, lowestScore] =
        await Promise.all([
          QuizAttemptsRepo.getTotalTakersAndAverage(quizId),
          QuizAttemptsRepo.getHighestScoreAndName(quizId),
          QuizAttemptsRepo.getLowestScore(quizId),
        ]);
      const lowestScoreValue = lowestScore ?? 0;

      return res.status(200).json({
        success: true,
        totalTakers: totalTakersAndAverage?.totalTakers ?? 0,
        quizAverage: totalTakersAndAverage?.average ?? 0,
        highestScore: highestScoreAndUser?.highestScore ?? 0,
        highestScorer: highestScoreAndUser
          ? `${highestScoreAndUser.name} ${highestScoreAndUser.lastName}`
          : null,
        lowestScore: lowestScoreValue,
      });
    } catch (error) {
      return next(error);
    }
  },
);

// ROUTER TO GET STUDENT RANKING FOR DASHBOARD -----------------------------------------
router.get(
  '/:quizId/students',
  userBasedRateLimiter(5, 10),
  async (req, res, next) => {
    const quizId = Number(req.params.quizId);
    const { role } = req.user;
    if (Number.isNaN(quizId)) {
      return res
        .status(400)
        .json({ success: false, message: 'Invalid Quiz ID' });
    }

    try {
      const quizInfo = await UserQuizzesRepository.getQuizById(Number(quizId));
      if (!quizInfo || quizInfo.user_id !== req.user.id) {
        return res
          .status(404)
          .json({ success: false, message: 'Quiz not found' });
      }

      const studentRanking = await QuizAttemptsRepo.getStudentRanking(quizId);
      const studentRankingWithCombinedName = studentRanking.map((s) => {
        return {
          id: s.studentId,
          name: `${s.name} ${s.lastName}`,
          score: s.score,
        };
      });

      return res.status(200).json({
        success: true,
        data: studentRankingWithCombinedName,
      });
    } catch (error) {
      return next(error);
    }
  },
);

// GET QUESTION CORRECTION RATE RANKING FOR DASHBOARD ----------------------------------
router.get(
  '/:quizId/questions',
  userBasedRateLimiter(5, 10),
  async (req, res, next) => {
    const quizId = Number(req.params.quizId);
    const { role } = req.user;
    if (Number.isNaN(quizId)) {
      return res
        .status(400)
        .json({ success: false, message: 'Invalid Quiz ID' });
    }

    try {
      const quizInfo = await UserQuizzesRepository.getQuizById(Number(quizId));
      if (!quizInfo || quizInfo.user_id !== req.user.id) {
        return res
          .status(404)
          .json({ success: false, message: 'Quiz not found' });
      }

      const questionsRanking =
        await AttemptAnswersRepo.getQuestionCorrectionRate(quizId);
      return res.status(200).json({ success: true, data: questionsRanking });
    } catch (error) {
      next(error);
    }
  },
);

// GET ALL QUIZ TAKER SCORE -------------------------------------------------------------
router.get(
  '/:quizId/score',
  userBasedRateLimiter(5, 10),
  async (req, res, next) => {
    const quizId = Number(req.params.quizId);
    const { role } = req.user;

    if (Number.isNaN(quizId)) {
      return res
        .status(400)
        .json({ success: false, message: 'Invalid Quiz ID' });
    }

    try {
      const quizInfo = await UserQuizzesRepository.getQuizById(Number(quizId));
      if (!quizInfo || quizInfo.user_id !== req.user.id) {
        return res
          .status(404)
          .json({ success: false, message: 'Quiz not found' });
      }

      const userScores = await QuizAttemptsRepo.getBestAttemptsPerUser(quizId);
      return res.status(200).json({ success: true, data: userScores });
    } catch (error) {
      next(error);
    }
  },
);

// GET PER CLASS AVERAGE RANKING ----------------------------------------------------
router.get(
  '/:quizId/classesavg',
  userBasedRateLimiter(5, 10),
  async (req, res, next) => {
    const quizId = Number(req.params.quizId);

    if (Number.isNaN(quizId)) {
      return res
        .status(400)
        .json({ success: false, message: 'Invalid Quiz ID' });
    }
    try {
      const quizInfo = await UserQuizzesRepository.getQuizById(Number(quizId));
      if (!quizInfo || quizInfo.user_id !== req.user.id) {
        return res
          .status(404)
          .json({ success: false, message: 'Quiz not found' });
      }

      const perClassAverage = await QuizAttemptsRepo.getPerClassAverage(
        quizId,
        req.user.id,
      );
      return res.status(200).json({ success: true, data: perClassAverage });
    } catch (error) {
      next(error);
    }
  },
);

// ROUTER FOR QUESTION UPDATES ------------------------------------------------------
router.patch(
  '/:quizId/question/:questionId',
  userBasedRateLimiter(5, 5),
  questionInputValidator,
  async (req: Request, res: Response, next: NextFunction) => {
    const { questionId, quizId } = req.params;

    try {
      const quizInfo = await UserQuizzesRepository.getQuizById(Number(quizId));
      if (!quizInfo || quizInfo.user_id !== req.user.id) {
        return res
          .status(404)
          .json({ success: false, message: 'Quiz not found' });
      }
      if (await rejectIfQuizLocked(res, Number(quizId))) return;

      const normalized = {
        question_text: req.body.questionText,
        question_type: req.body.questionType,
        correct_answer: req.body.correctAnswer,
        time_limit: req.body.timeLimit,
        option_a: req.body.optionA,
        option_b: req.body.optionB,
        option_c: req.body.optionC,
        option_d: req.body.optionD,
        max_points: req.body.maxPoints,
        rubric: isReasoningQuestionType(req.body.questionType)
          ? req.body.rubric
          : null,
      };

      const updatedQuestion = await QuestionsRepository.updateQuestionReturning(
        normalized,
        Number(questionId),
      );
      return res.status(200).json({
        success: true,
        message: 'Question updated!',
        updatedQuestion: updatedQuestion,
      });
    } catch (err) {
      return next(err);
    }
  },
);

//ROUTER FOR QUIZ METADATA UPDATES -------------------------------------------------
router.patch(
  '/:quizId',
  userBasedRateLimiter(5, 5),
  quizPatchInputValidator,
  async (req: Request, res: Response, next: NextFunction) => {
    const { role } = req.user;
    const quizId = Number(req.params.quizId);

    if (!quizId || Number.isNaN(quizId))
      return res
        .status(400)
        .json({ success: false, message: 'Invalid quiz ID' });

    if (Object.keys(req.body).length < 1) {
      return res
        .status(400)
        .json({ success: false, message: 'No changes to be saved' });
    }

    try {
      const quizInfo = await UserQuizzesRepository.getQuizById(quizId);
      if (!quizInfo || quizInfo.user_id !== req.user.id) {
        return res
          .status(404)
          .json({ success: false, message: 'Quiz not found' });
      }
      if (
        !isStatusOnlyUpdate(req.body) &&
        (await rejectIfQuizLocked(res, quizId))
      ) {
        return;
      }

      const statusOnly = isStatusOnlyUpdate(req.body);
      const normalized = statusOnly
        ? { status: req.body.status }
        : {
            quiz_title: req.body.quizTitle,
            quiz_description: req.body.description,
            due_date: new Date(req.body.dueDate),
            max_attempts: req.body.maxAttempts,
            status: req.body.status,
            accessibility: req.body.accessibility,
            misc: req.body.misc, // {show_student_summary: boolean} object
            // Absent on PATCH = leave stored grading_defaults unchanged;
            // present (validated complete) replaces the whole object.
            ...('gradingDefaults' in req.body
              ? { grading_defaults: req.body.gradingDefaults }
              : {}),
          };

      await db.transaction(async (tx) => {
        const updatedQuiz = await UserQuizzesRepository.updateQuizDataReturnAll(
          normalized,
          quizId,
          tx,
        );
        if (!updatedQuiz) {
          throw new Error('Failed to update quiz');
        }
        if (Array.isArray(req.body.classIds)) {
          const accessUpdated = await QuizAccessRepo.updateAccess(
            quizId,
            req.body.classIds,
            tx,
          );
          if (!accessUpdated) throw new Error('Failed to handle quiz access');
        }
      });

      return res.status(200).json({ success: true });
    } catch (error) {
      return next(error);
    }
  },
);

// DELETE QUIZ
router.delete('/:id', userBasedRateLimiter(5, 5), async (req, res, next) => {
  const quizId = Number(req.params.id);
  if (Number.isNaN(quizId)) {
    return res.status(400).json({ success: false, message: 'Invalid Quiz ID' });
  }
  try {
    const quizInfo = await UserQuizzesRepository.getQuizById(Number(quizId));
    if (!quizInfo || quizInfo.user_id !== req.user.id) {
      return res
        .status(404)
        .json({ success: false, message: 'Quiz not found' });
    }
    const deletedQuiz = await UserQuizzesRepository.deleteQuiz(
      req.user.id,
      quizId,
    );
    if (!deletedQuiz) {
      return res
        .status(404)
        .json({ success: false, message: 'Quiz not found' });
    } else {
      return res.status(200).json({ success: true });
    }
  } catch (error) {
    return next(error);
  }
});

export default router;
