import express from 'express';
import type { Request, Response, NextFunction } from 'express';
import { verifyToken } from '../middlewares/auth.middleware.js';
import { verifyStudent } from '../middlewares/studentAuthz.middleware.js';
import { userBasedRateLimiter } from '../middlewares/userBasedRateLimiter.middleware.js';
import { UserQuizzesRepository } from '../repository/UserQuizzesRepository.js';
import type { StudentDashboardTab } from '../repository/UserQuizzesRepository.js';

const router = express.Router();

const PAGE_SIZE = 10;

const TABS: readonly StudentDashboardTab[] = ['todo', 'completed', 'missed'];

// Copied from teacher-dashboards.route.ts: missing page = 1, non-integer
// = null (caller 400s), below 1 clamps to 1.
function parsePage(value: unknown): number | null {
  if (value === undefined) return 1;
  if (typeof value !== 'string' || !/^-?\d+$/.test(value)) return null;

  const page = Number(value);
  return Number.isSafeInteger(page) ? Math.max(page, 1) : null;
}

router.use(
  verifyToken,
  verifyStudent,
  userBasedRateLimiter(10, 40),
);

router.get(
  '/',
  async (req: Request, res: Response, next: NextFunction) => {
    const tab = req.query.tab;
    if (
      typeof tab !== 'string' ||
      !(TABS as readonly string[]).includes(tab)
    ) {
      return res
        .status(400)
        .json({ success: false, message: 'Invalid tab' });
    }

    const page = parsePage(req.query.page);
    if (page === null) {
      return res
        .status(400)
        .json({ success: false, message: 'Invalid pagination parameters' });
    }

    try {
      const result = await UserQuizzesRepository.getStudentDashboardQuizzes(
        req.user.id,
        tab as StudentDashboardTab,
        page,
        PAGE_SIZE,
      );
      return res.status(200).json(result);
    } catch (error) {
      return next(error);
    }
  },
);

export default router;
