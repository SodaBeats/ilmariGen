import type { Request, Response, NextFunction } from 'express';

// Student counterpart of verifyTeacher, minus the isVerified gate (students
// have no verification step): student routes previously accepted any valid
// token, so a teacher/admin JWT could enter the quiz-access flow.
export const verifyStudent = (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  if (req.user.role !== 'student')
    return res
      .status(403)
      .json({ success: false, message: 'Forbidden action' });

  if (req.user.status === 'suspended')
    return res
      .status(403)
      .json({ success: false, message: 'Account Suspended' });

  next();
};
