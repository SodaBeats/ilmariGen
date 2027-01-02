import type { Request, Response, NextFunction } from 'express';
import { body, validationResult } from 'express-validator';
import { validateQuestionGrading } from '../utils/gradingDefaults.util.js';

export const questionInputValidator = [
  body('questionText')
    .trim()
    .blacklist('<>{}\\[\\]')
    .notEmpty()
    .withMessage('Question text is required'),
  body('questionType')
    .notEmpty()
    .withMessage('Question type must not be empty'),
  body('optionA').optional().trim().blacklist('<>{}[]'),
  body('optionB').optional().trim().blacklist('<>{}[]'),
  body('optionC').optional().trim().blacklist('<>{}[]'),
  body('optionD').optional().trim().blacklist('<>{}[]'),
  body('correctAnswer')
    .trim()
    .notEmpty()
    .blacklist('<>{}[]')
    .isString()
    .toLowerCase(),
  body('timeLimit')
    .trim()
    .notEmpty()
    .withMessage('Time Limit is required')
    .isInt({ min: 5 })
    .withMessage('Time limit must at least be 5 seconds'),
  // maxPoints is required; the paired rubric rule depends on questionType
  // (reasoning types need a valid rubric, others must send null/absent), so
  // both fields are validated together here via the shared helper.
  body('maxPoints')
    .exists()
    .withMessage('Max points is required')
    .custom((value, { req }) => {
      const error = validateQuestionGrading(
        req.body.questionType,
        value,
        req.body.rubric,
      );
      if (error) {
        throw new Error(error);
      }
      return true;
    }),
  (req: Request, res: Response, next: NextFunction) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ errors: errors.array() });
    }
    next();
  },
];
