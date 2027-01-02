import express from 'express';
import type { Request, Response, NextFunction } from 'express';
import { verifyToken } from '../middlewares/auth.middleware.js';
import { verifyStudent } from '../middlewares/studentAuthz.middleware.js';
import { quizAccessValidator } from '../middlewares/quizAccessValidator.middleware.js';
import { userBasedRateLimiter } from '../middlewares/userBasedRateLimiter.middleware.js';
import { UserQuizzesRepository } from '../repository/UserQuizzesRepository.js';
import { QuestionsRepository } from '../repository/QuestionsRepository.js';
import { QuizAttemptsRepo } from '../repository/QuizAttemptsRepository.js';
import { QuizAccessRepo } from '../repository/QuizAccessRepo.js';
import { ClassStudentsRepository } from '../repository/ClassStudentsRepo.js';

const router = express.Router();

// quiz access and attempt creation
router.post(
  '/',
  verifyToken,
  verifyStudent,
  userBasedRateLimiter(5, 5),
  quizAccessValidator,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const userId = Number(req.user.id);
      // FETCH QUIZ + ATTEMPT COUNT
      const quiz = await UserQuizzesRepository.getQuizInfo(
        req.body.token,
        userId,
      );
      if (!quiz) {
        return res
          .status(404)
          .json({ success: false, message: 'Quiz does not exist' });
      }

      // check if published or draft
      if (quiz.status !== 'published')
        return res.status(404).json({ message: 'Quiz not found' });

      // Fetch quiz access
      if (quiz.accessibility === 'restricted') {
        // get quiz access info
        const allowedClasses = await QuizAccessRepo.quizAccess(quiz.id);
        // get user classes
        const userClasses =
          await ClassStudentsRepository.getAllClassOfStudent(userId);

        if (!allowedClasses)
          return res
            .status(500)
            .json({ message: 'Quiz access configuration error' });

        if (!userClasses)
          return res
            .status(403)
            .json({ message: 'You do not have access to this quiz' });

        const hasAccess = userClasses.some((classId) =>
          allowedClasses.includes(classId),
        );
        if (!hasAccess) {
          return res.status(403).json({
            success: false,
            message: 'You do not have access to this quiz.',
          });
        }
      }

      // CHECK DEADLINE
      if (Date.now() > new Date(quiz.dueDate).getTime()) {
        return res
          .status(400)
          .json({ success: false, message: 'Quiz is past the deadline' });
      }

      // CHECK ATTEMPTS
      if (quiz.totalAttempts >= quiz.maxAttempts) {
        return res.status(400).json({
          success: false,
          message: 'You have used all attempts for this quiz',
        });
      }

      const normalized = {
        quiz_id: quiz.id,
        user_id: userId,
        score: 0,
        status: 'in-progress',
        expires_at: new Date(Date.now() + (quiz.totalTimeLimit + 10) * 1000),
      };

      // CREATE ATTEMPT
      const attempt = await QuizAttemptsRepo.createAttempt(normalized);
      if (!attempt) {
        return res
          .status(500)
          .json({ success: false, message: 'Failed to create attempt' });
      }

      return res.status(200).json({
        success: true,
        attemptId: attempt.attemptId,
        message: 'Quiz Found!',
        shareToken: quiz.shareToken,
        maxAttempts: quiz.maxAttempts,
        totalAttempts: quiz.totalAttempts,
      });
    } catch (error) {
      return next(error);
    }
  },
);

// fetch quiz info
router.get(
  '/:quizToken',
  verifyToken,
  verifyStudent,
  userBasedRateLimiter(5, 5),
  async (req, res, next) => {
    const { quizToken } = req.params;
    const userId = req.user.id;

    if (!quizToken || typeof quizToken !== 'string') {
      return res.status(400).json({ success: false, message: 'Invalid token' });
    }

    try {
      // FETCH QUIZ + ATTEMPT COUNT
      const quiz = await UserQuizzesRepository.getQuizInfo(quizToken, userId);

      if (!quiz) {
        return res
          .status(404)
          .json({ success: false, message: 'Quiz does not exist' });
      }

      //check quiz status
      if (quiz.status !== 'published') {
        return res.status(404).json({ message: 'Quiz not found' });
      }

      // Fetch quiz access
      if (quiz.accessibility === 'restricted') {
        const allowedClasses = await QuizAccessRepo.quizAccess(quiz.id);
        const userClasses =
          await ClassStudentsRepository.getAllClassOfStudent(userId);

        if (!allowedClasses) {
          return res
            .status(500)
            .json({ message: 'Quiz access configuration error' });
        }

        if (!userClasses) {
          return res.status(403).json({
            success: false,
            message: 'You do not have access to this quiz',
          });
        }

        const hasAccess = userClasses.some((classId) =>
          allowedClasses.includes(classId),
        );
        if (!hasAccess) {
          return res.status(403).json({
            success: false,
            message: 'You do not have access to this quiz.',
          });
        }
      }

      //check quiz deadline
      const deadline = new Date(quiz.dueDate);
      if (Date.now() > deadline.getTime()) {
        return res
          .status(400)
          .json({ success: false, message: 'Quiz is past the deadline' });
      }

      // Fetch the student's existing in-progress attempt before applying the
      // limit: that attempt is allowed to be resumed when it reaches the limit.
      const attemptStart = await QuizAttemptsRepo.getExistingAttempt(
        quiz.id,
        userId,
      );

      // CHECK ATTEMPTS
      if (quiz.totalAttempts >= quiz.maxAttempts && !attemptStart) {
        return res.status(400).json({
          success: false,
          message: 'You have used all attempts for this quiz',
        });
      }

      //fetch questions related to quiz
      const questions = await QuestionsRepository.getQuestionsRelatedToQuiz(
        quiz.id,
      );

      if (questions.length < 1) {
        return res
          .status(404)
          .json({ success: false, message: 'This quiz has no questions' });
      }

      // Students must never receive rubrics or model answers
      // (grading_defaults is likewise never selected on this path);
      // maxPoints may be sent. The submit endpoint re-fetches live
      // questions and only uses submitted ids, so stripping
      // correctAnswer here is safe.
      const studentQuestions = questions.map(
        ({ rubric: _rubric, correctAnswer: _correctAnswer, ...rest }) => rest,
      );

      return res.status(200).json({
        success: true,
        message: 'Quiz Found!',
        quiz: quiz,
        questions: studentQuestions,
        attemptStart: attemptStart?.start,
        attemptId: attemptStart?.id,
        totalAttempts: quiz.totalAttempts,
      });
    } catch (error) {
      return next(error);
    }
  },
);

// Post-submission summary for the student results page (show_student_summary).
// Pollable: while grading is still running the attempt is 'in-progress' and
// score/summary come back null — the client keeps asking until that changes.
router.get(
  '/:quizToken/summary',
  verifyToken,
  verifyStudent,
  userBasedRateLimiter(5, 5),
  async (req, res, next) => {
    const { quizToken } = req.params;
    const userId = Number(req.user.id);
    const attemptId = Number(req.query.attemptId);

    if (!quizToken || typeof quizToken !== 'string') {
      return res.status(400).json({ success: false, message: 'Invalid token' });
    }

    if (!Number.isInteger(attemptId) || attemptId <= 0) {
      return res
        .status(400)
        .json({ success: false, message: 'Invalid attemptId' });
    }

    try {
      // FETCH QUIZ (must exist and be published)
      const quiz = await UserQuizzesRepository.getQuizInfo(quizToken, userId);
      if (!quiz || quiz.status !== 'published') {
        return res
          .status(404)
          .json({ success: false, message: 'Quiz not found' });
      }

      // GATE on the teacher's show_student_summary setting
      const showSummary = (quiz.misc as { show_student_summary?: unknown })
        ?.show_student_summary;
      if (showSummary !== true) {
        return res.status(403).json({
          success: false,
          message: 'Summary not available for this quiz',
        });
      }

      // FETCH the student's own attempt, scoped to this quiz and user
      const attempt = await QuizAttemptsRepo.getStudentAttemptSummary(
        attemptId,
        quiz.id,
        userId,
      );
      if (!attempt) {
        return res
          .status(404)
          .json({ success: false, message: 'Attempt not found' });
      }

      if (attempt.status === 'completed') {
        return res.status(200).json({
          success: true,
          status: 'completed',
          score: {
            earned: attempt.rawScore ?? 0,
            total: attempt.maxPossibleScore ?? 0,
          },
          summary: attempt.attemptRemarks ?? null,
        });
      }

      if (attempt.status === 'needs-review') {
        return res.status(200).json({
          success: true,
          status: 'needs-review',
          score: null,
          summary: null,
        });
      }

      // 'grading' — save-first grading is running synchronously inside the
      // submit request; surface it exactly like 'in-progress' so the
      // results page keeps polling until grading finishes or fails.
      if (attempt.status === 'grading') {
        return res.status(200).json({
          success: true,
          status: 'in-progress',
          score: null,
          summary: null,
        });
      }

      // 'in-progress' — grading still running (or the attempt never closed)
      return res.status(200).json({
        success: true,
        status: 'in-progress',
        score: null,
        summary: null,
      });
    } catch (error) {
      return next(error);
    }
  },
);

router.delete(
  '/:quizToken',
  verifyToken,
  verifyStudent,
  userBasedRateLimiter(5, 5),
  async (req, res, next) => {
    const userId = Number(req.user.id);
    const quizToken = req.params.quizToken;
    if (!quizToken)
      return res
        .status(400)
        .json({ success: false, message: 'This quiz does not exist' });

    try {
      const quizId = await UserQuizzesRepository.getQuizByToken(quizToken);
      if (!quizId)
        return res
          .status(404)
          .json({ success: false, message: 'Quiz not found' });

      const deletedId = await QuizAttemptsRepo.deleteAttempt(userId, quizId);
      if (!deletedId)
        return res
          .status(404)
          .json({ success: false, message: 'No attempt found to delete' });

      return res
        .status(200)
        .json({ success: true, message: 'Deleted attempt' });
    } catch (error) {
      return next(error);
    }
  },
);

export default router;
