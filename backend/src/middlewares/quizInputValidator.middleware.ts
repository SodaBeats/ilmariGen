import type { Request, Response, NextFunction } from 'express';
import { body, validationResult } from 'express-validator';
import { validateGradingDefaults } from '../utils/gradingDefaults.util.js';

const gradingDefaultsError = (value: unknown): true => {
  const error = validateGradingDefaults(value);
  if (error) {
    throw new Error(error);
  }
  return true;
};
//TO DO: .escape() is filtering apostrophes, which is kinda useful so fix that

export const quizInputValidator = [
  body('quizTitle')
    .trim()
    .blacklist('<>{}\\[\\]')
    .notEmpty()
    .withMessage('Quiz title is required'),
  body('description').optional().trim().blacklist('<>{}\\[\\]'),
  body('shareToken')
    .trim()
    .blacklist('<>{}\\[\\]')
    .notEmpty()
    .withMessage('Share token is required')
    .isAlphanumeric()
    .toLowerCase(),
  body('accessibility')
    .trim()
    .notEmpty()
    .default('anyone')
    .isIn(['anyone', 'restricted'])
    .withMessage('Invalid accessibility value'),
  body('maxAttempts')
    .optional()
    .trim()
    .isInt({ min: 1 })
    .withMessage('Max attempts must be a valid number'),
  body('dueDate')
    .trim()
    .notEmpty()
    .withMessage('Due date is required')
    .isISO8601()
    .withMessage('Invalid date format')
    .custom((value) => {
      if (new Date(value) <= new Date()) {
        throw new Error('Due date must be set in the future');
      }
      return true;
    }),
  body('status')
    .trim()
    .notEmpty()
    .withMessage('Status is required')
    .toLowerCase()
    .isIn(['draft', 'published'])
    .withMessage('Status must be Draft or Published'),
  // Required on create: a complete object for all 6 question types.
  body('gradingDefaults')
    .exists()
    .withMessage('Grading defaults are required')
    .custom(gradingDefaultsError),
  (req: Request, res: Response, next: NextFunction) => {
    const errors = validationResult(req);

    if (!errors.isEmpty()) {
      return res.status(400).json({ success: false, errors: errors.array() });
    }
    next();
  },
];

export const quizPatchInputValidator = [
  body('status')
    .trim()
    .notEmpty()
    .withMessage('Status is required')
    .toLowerCase()
    .isIn(['draft', 'published'])
    .withMessage('Status must be Draft or Published'),
  body('quizTitle')
    .if((_, { req }) => !isStatusOnlyUpdate(req.body))
    .trim()
    .blacklist('<>{}\\[\\]')
    .notEmpty()
    .withMessage('Quiz title is required'),
  body('shareToken')
    .if((_, { req }) => !isStatusOnlyUpdate(req.body))
    .trim()
    .blacklist('<>{}\\[\\]')
    .notEmpty()
    .withMessage('Share token is required')
    .isAlphanumeric()
    .toLowerCase(),
  body('accessibility')
    .if((_, { req }) => !isStatusOnlyUpdate(req.body))
    .trim()
    .notEmpty()
    .default('anyone')
    .isIn(['anyone', 'restricted'])
    .withMessage('Invalid accessibility value'),
  body('maxAttempts')
    .if((_, { req }) => !isStatusOnlyUpdate(req.body))
    .optional()
    .trim()
    .isInt({ min: 1 })
    .withMessage('Max attempts must be a valid number'),
  body('dueDate')
    .if((_, { req }) => !isStatusOnlyUpdate(req.body))
    .trim()
    .notEmpty()
    .withMessage('Due date is required')
    .isISO8601()
    .withMessage('Invalid date format')
    .custom((value) => {
      if (new Date(value) <= new Date()) {
        throw new Error('Due date must be set in the future');
      }
      return true;
    }),
  body('description')
    .if((_, { req }) => !isStatusOnlyUpdate(req.body))
    .optional()
    .trim()
    .blacklist('<>{}\\[\\]'),
  // Optional on PATCH (absent = stored value unchanged); when present it must
  // be a complete valid object.
  body('gradingDefaults').optional().custom(gradingDefaultsError),
  (req: Request, res: Response, next: NextFunction) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ success: false, errors: errors.array() });
    }
    next();
  },
];

export function isStatusOnlyUpdate(body: Record<string, unknown>): boolean {
  const keys = Object.keys(body);
  return (
    typeof body.status === 'string' &&
    (keys.length === 1 ||
      (keys.length === 2 && keys.includes('id') && typeof body.id === 'number'))
  );
}
