import express from 'express';
import type { Request, Response, NextFunction } from 'express';
import { body, validationResult } from 'express-validator';
import { verifyToken } from '../middlewares/auth.middleware.js';
import { verifyTeacher } from '../middlewares/teacherAuthz.middleware.js';
import { userBasedRateLimiter } from '../middlewares/userBasedRateLimiter.middleware.js';
import { classesInputValidator } from '../middlewares/classesValidator.middleware.js';
import { ClassesRepository } from '../repository/ClassesRepository.js';
import { ClassStudentsRepository } from '../repository/ClassStudentsRepo.js';
import { UserRepository } from '../repository/UserRepository.js';

const router = express.Router();

router.use(verifyToken, verifyTeacher);

// Create a class
router.post(
  '/',
  userBasedRateLimiter(5, 5),
  classesInputValidator,
  async (req: Request, res: Response, next: NextFunction) => {
    if (req.user.role !== 'teacher') {
      return res
        .status(403)
        .json({ success: false, message: 'Unauthorized action' });
    }
    try {
      const dataToInsert = {
        teacher_id: req.user.id,
        class_name: req.body.className,
        class_subject: req.body.subject,
      };
      const newClass = await ClassesRepository.insertClassToDb(dataToInsert);
      if (!newClass) {
        return res
          .status(500)
          .json({ success: false, message: 'Failed to create class' });
      }
      return res.status(201).json({ success: true, newClass });
    } catch (error) {
      return next(error);
    }
  },
);

// get user classes and students in each class
router.get('/', userBasedRateLimiter(5, 5), async (req, res, next) => {
  if (req.user.role !== 'teacher') {
    return res
      .status(403)
      .json({ success: false, message: 'Unauthorized action' });
  }
  try {
    const classes = await ClassesRepository.getUserClasses(req.user.id);
    const students = await ClassStudentsRepository.getAllStudentsOfEachClass(
      classes.map((c) => c.id),
    );
    const classArray = classes.map((c) => ({
      ...c,
      students: students.filter((s) => s.classId === c.id),
    }));

    return res.status(200).json({ success: true, classArray });
  } catch (error) {
    return next(error);
  }
});

// router for adding student to class
router.post(
  '/:classId/students',
  userBasedRateLimiter(30, 10),
  /*body('email')
    .trim()
    .notEmpty()
    .withMessage('Email is required')
    .isEmail()
    .withMessage('Invalid Email'),*/
  async (req, res, next) => {
    if (req.user.role !== 'teacher')
      return res
        .status(403)
        .json({ success: false, message: 'Unauthorized action' });

    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ success: false, errors: errors.array() });
    }

    const classId = Number(req.params.classId);
    if (!classId || isNaN(classId))
      return res
        .status(400)
        .json({ success: false, message: 'Invalid class ID' });

    const email = req.body.email;
    if (!email)
      return res.status(400).json({ message: 'Please enter an email' });

    try {
      // check user owns class
      const isOwner = await ClassesRepository.getClassByClassId(
        req.user.id,
        classId,
      );
      if (!isOwner)
        return res.status(404).json({ message: 'Class does not exist' });

      // get student id based on email
      const student = await UserRepository.selectUserByEmail(req.body.email);
      if (!student)
        return res.status(404).json({ message: "Student doesn't exist" });
      if (student.role !== 'student' || student.suspendedAt)
        return res.status(400).json({ message: 'Unavailable student' });

      const inClass = await ClassStudentsRepository.checkIfUserInClass(
        student.id,
        classId,
      );
      if (inClass)
        return res.status(409).json({ message: 'User already in class' });

      // insert to class and student junction table
      const inserted = await ClassStudentsRepository.addStudentToClass(
        classId,
        student.id,
      );
      if (!inserted)
        return res
          .status(500)
          .json({ message: 'Failed to add student to class' });

      return res.status(201).json({ success: true, message: 'Student Added!' });
    } catch (error: any) {
      if (error.cause?.code === '23505') {
        return res.status(409).json({ message: 'User already in class' });
      }
      return next(error);
    }
  },
);

// find student by email
router.get(
  '/:classId/students/find',
  userBasedRateLimiter(60, 10),
  /*body('email')
    .trim()
    .notEmpty()
    .withMessage('Email is required')
    .isEmail()
    .withMessage('Invalid Email'),*/
  async (req, res, next) => {
    if (req.user.role !== 'teacher') {
      return res.status(403).json({
        success: false,
        message: 'Unauthorized action',
      });
    }

    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ success: false, errors: errors.array() });
    }

    const classId = Number(req.params.classId);
    if (!classId || isNaN(classId))
      return res
        .status(400)
        .json({ success: false, message: 'Invalid class ID' });
    const search =
      typeof req.query.search === 'string' ? req.query.search.trim() : '';
    if (search.length < 2)
      return res
        .status(400)
        .json({ success: false, message: 'Search requires at least 2 characters' });

    try {
      const isOwner = await ClassesRepository.getClassByClassId(
        req.user.id,
        classId,
      );
      if (!isOwner)
        return res.status(404).json({ message: 'Class does not exist' });

      const students = await UserRepository.searchStudents(search, classId, 10);
      return res.status(200).json({
        success: true,
        students: students.map((student) => ({
          id: student.id,
          firstName: student.firstName,
          lastName: student.lastName,
          name: `${student.firstName} ${student.lastName}`,
          email: student.email,
          alreadyInClass: Boolean(student.alreadyInClass),
        })),
      });
    } catch (error) {
      return next(error);
    }
  },
);

// remove student from class
router.delete(
  '/:classId/students/:studentId',
  userBasedRateLimiter(10, 7),
  async (req, res, next) => {
    if (req.user.role !== 'teacher') {
      return res
        .status(403)
        .json({ success: false, message: 'Unauthorized action' });
    }
    const classId = Number(req.params.classId);
    if (!classId || isNaN(classId))
      return res
        .status(400)
        .json({ success: false, message: 'Invalid class ID' });
    const studentId = Number(req.params.studentId);
    if (!studentId || isNaN(studentId))
      return res
        .status(400)
        .json({ success: false, message: 'Invalid student ID' });

    try {
      // check user owns class
      const isOwner = await ClassesRepository.getClassByClassId(
        req.user.id,
        classId,
      );
      if (!isOwner)
        return res.status(404).json({ message: 'Class does not exist' });

      const deleted = await ClassStudentsRepository.removeStudentFromClass(
        classId,
        studentId,
      );
      if (!deleted) return res.status(404).json({ success: false });

      return res.status(200).json({ success: true });
    } catch (error) {
      return next(error);
    }
  },
);

// delete class
router.delete(
  '/:classId',
  userBasedRateLimiter(10, 7),
  async (req, res, next) => {
    if (req.user.role !== 'teacher') {
      return res
        .status(403)
        .json({ success: false, message: 'Unauthorized action' });
    }
    const classId = Number(req.params.classId);
    if (!classId || isNaN(classId))
      return res
        .status(400)
        .json({ success: false, message: 'Invalid class ID' });

    try {
      // verify teacher owns the class
      const classExists = await ClassesRepository.getClassByClassId(
        req.user.id,
        classId,
      );
      if (!classExists)
        return res
          .status(404)
          .json({ success: false, message: 'Class not found' });

      // delete the class
      await ClassesRepository.deleteClassById(req.user.id, classId);

      return res
        .status(200)
        .json({ success: true, message: 'Class deleted successfully' });
    } catch (error) {
      return next(error);
    }
  },
);

export default router;
