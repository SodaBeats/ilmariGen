// src/tests/integration/studentSummary.int.test.ts
//
// Tests for:
//   GET /api/student/quiz-access/:quizToken/summary?attemptId=N
//     — the pollable post-submission summary behind the student results page
//       (show_student_summary). While grading is still running the attempt is
//       'in-progress' or 'grading' (both surface as 'in-progress') and
//       score/summary come back null; 'completed' returns
//       raw/max + attempt_remarks; 'needs-review' returns nulls with a status
//       the client turns into a "teacher will review" message.
//     — gated on the quiz's misc.show_student_summary (403 otherwise),
//       user-scoped (404 for someone else's attempt), validated attemptId (400).
//   GET /api/student/quiz-access/:quizToken
//     — carries misc (incl. show_student_summary) so the frontend can decide
//       whether to redirect to the results page after submitting.
//
// No AI mocking needed: attempts are seeded directly in their final states.

import request from 'supertest';
import { eq } from 'drizzle-orm';

const { default: app } = await import('../../server.js');
const { db, pool } = await import('../../db/db.js');
const { quizzes_db, questions_db, quiz_attempts_db } = await import(
  '../../db/schema.js'
);
const {
  loginAs,
  authHeader,
  TEACHER_CREDS,
  STUDENT_CREDS,
  STUDENT2_CREDS,
  generateShareToken,
} = await import('./setup/testHelpers.js');

// ── Shared state ─────────────────────────────────────────────────────────────
let studentToken: string;
let studentId: number;
let student2Token: string;
let student2Id: number;

// quiz with show_student_summary: true
let summaryQuizId: number;
let summaryQuizToken: string;
// quiz with show_student_summary explicitly false
let hiddenQuizId: number;
let hiddenQuizToken: string;
// quiz with no misc at all (schema default kicks in)
let defaultQuizId: number;
let defaultQuizToken: string;

let completedAttemptId: number;
let inProgressAttemptId: number;
let gradingAttemptId: number;
let needsReviewAttemptId: number;
let foreignAttemptId: number; // belongs to student2
let hiddenAttemptId: number; // belongs to the flag-off quiz

const SUMMARY =
  'Strengths:\n• Solid fundamentals.\n\nGaps:\n• Review question 3.';

const COMPLETED_RAW = 7;
const COMPLETED_MAX = 10;

// ─────────────────────────────────────────────────────────────────────────────
// Setup / Teardown
// ─────────────────────────────────────────────────────────────────────────────

beforeAll(async () => {
  const teacher = await loginAs(TEACHER_CREDS.email, TEACHER_CREDS.password);
  const student = await loginAs(STUDENT_CREDS.email, STUDENT_CREDS.password);
  studentToken = student.accessToken;
  studentId = student.userId;

  const student2 = await loginAs(STUDENT2_CREDS.email, STUDENT2_CREDS.password);
  student2Token = student2.accessToken;
  student2Id = student2.userId;

  const dueDate = new Date(Date.now() + 24 * 60 * 60 * 1000);

  const [summaryQuiz] = await db
    .insert(quizzes_db)
    .values({
      user_id: teacher.userId,
      quiz_title: 'summary shown quiz',
      quiz_description: 'show_student_summary: true',
      share_token: generateShareToken(),
      max_attempts: 5,
      status: 'published',
      due_date: dueDate,
      misc: { show_student_summary: true },
    })
    .returning();
  if (!summaryQuiz) throw new Error('Failed to seed summary quiz');
  summaryQuizId = summaryQuiz.id;
  summaryQuizToken = summaryQuiz.share_token;

  const [hiddenQuiz] = await db
    .insert(quizzes_db)
    .values({
      user_id: teacher.userId,
      quiz_title: 'summary hidden quiz',
      quiz_description: 'show_student_summary: false',
      share_token: generateShareToken(),
      max_attempts: 5,
      status: 'published',
      due_date: dueDate,
      misc: { show_student_summary: false },
    })
    .returning();
  if (!hiddenQuiz) throw new Error('Failed to seed hidden quiz');
  hiddenQuizId = hiddenQuiz.id;
  hiddenQuizToken = hiddenQuiz.share_token;

  const [defaultQuiz] = await db
    .insert(quizzes_db)
    .values({
      user_id: teacher.userId,
      quiz_title: 'default misc quiz',
      quiz_description: 'no misc column passed',
      share_token: generateShareToken(),
      max_attempts: 5,
      status: 'published',
      due_date: dueDate,
    })
    .returning();
  if (!defaultQuiz) throw new Error('Failed to seed default quiz');
  defaultQuizId = defaultQuiz.id;
  defaultQuizToken = defaultQuiz.share_token;

  // one question so GET /:quizToken (which 404s question-less quizzes) works
  await db.insert(questions_db).values({
    quiz_id: summaryQuizId,
    question_text: 'Pick option A.',
    question_type: 'multiple-choice',
    correct_answer: 'a',
    option_a: 'a',
    option_b: 'b',
    option_c: 'c',
    option_d: 'd',
    time_limit: 20,
  });

  const attempts = await db
    .insert(quiz_attempts_db)
    .values([
      {
        quiz_id: summaryQuizId,
        user_id: studentId,
        status: 'completed',
        score: Math.floor((COMPLETED_RAW / COMPLETED_MAX) * 100),
        raw_score: COMPLETED_RAW,
        max_possible_score: COMPLETED_MAX,
        attempt_remarks: SUMMARY,
      },
      {
        quiz_id: summaryQuizId,
        user_id: studentId,
        status: 'in-progress',
      },
      {
        quiz_id: summaryQuizId,
        user_id: studentId,
        status: 'grading',
      },
      {
        quiz_id: summaryQuizId,
        user_id: studentId,
        status: 'needs-review',
        attempt_remarks:
          'Automated grading failed. Attempt needs manual review by the teacher.',
      },
      {
        quiz_id: summaryQuizId,
        user_id: student2Id,
        status: 'completed',
        raw_score: 3,
        max_possible_score: 10,
        attempt_remarks: 'student2 summary',
      },
      {
        quiz_id: hiddenQuizId,
        user_id: studentId,
        status: 'completed',
        raw_score: 5,
        max_possible_score: 10,
        attempt_remarks: 'hidden quiz summary',
      },
    ])
    .returning();
  if (
    !attempts[0] ||
    !attempts[1] ||
    !attempts[2] ||
    !attempts[3] ||
    !attempts[4] ||
    !attempts[5]
  ) {
    throw new Error('Failed to seed attempts');
  }
  completedAttemptId = attempts[0].id;
  inProgressAttemptId = attempts[1].id;
  gradingAttemptId = attempts[2].id;
  needsReviewAttemptId = attempts[3].id;
  foreignAttemptId = attempts[4].id;
  hiddenAttemptId = attempts[5].id;
});

afterAll(async () => {
  // quiz rows cascade their attempts, answers, and questions
  await db.delete(quizzes_db).where(eq(quizzes_db.id, summaryQuizId));
  await db.delete(quizzes_db).where(eq(quizzes_db.id, hiddenQuizId));
  await db.delete(quizzes_db).where(eq(quizzes_db.id, defaultQuizId));
  if (pool) await pool.end();
});

const summaryUrl = (token: string, attemptId?: number) => {
  const base = `/api/student/quiz-access/${token}/summary`;
  return attemptId === undefined ? base : `${base}?attemptId=${attemptId}`;
};

// ─────────────────────────────────────────────────────────────────────────────
// GET /api/student/quiz-access/:quizToken/summary
// ─────────────────────────────────────────────────────────────────────────────

describe('GET /api/student/quiz-access/:quizToken/summary', () => {
  it('200 — completed attempt returns raw/max score and attempt remarks', async () => {
    const res = await request(app)
      .get(summaryUrl(summaryQuizToken, completedAttemptId))
      .set(authHeader(studentToken));

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      success: true,
      status: 'completed',
      score: { earned: COMPLETED_RAW, total: COMPLETED_MAX },
      summary: SUMMARY,
    });
  });

  it('200 — in-progress attempt (grading still running) returns nulls', async () => {
    const res = await request(app)
      .get(summaryUrl(summaryQuizToken, inProgressAttemptId))
      .set(authHeader(studentToken));

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      success: true,
      status: 'in-progress',
      score: null,
      summary: null,
    });
  });

  it('200 — grading attempt (save-first) surfaces as in-progress with nulls', async () => {
    const res = await request(app)
      .get(summaryUrl(summaryQuizToken, gradingAttemptId))
      .set(authHeader(studentToken));

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      success: true,
      status: 'in-progress',
      score: null,
      summary: null,
    });
  });

  it('200 — needs-review attempt returns nulls with the needs-review status', async () => {
    const res = await request(app)
      .get(summaryUrl(summaryQuizToken, needsReviewAttemptId))
      .set(authHeader(studentToken));

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      success: true,
      status: 'needs-review',
      score: null,
      summary: null,
    });
  });

  it('403 — quiz with show_student_summary false', async () => {
    const res = await request(app)
      .get(summaryUrl(hiddenQuizToken, completedAttemptId))
      .set(authHeader(studentToken));

    expect(res.status).toBe(403);
    expect(res.body).toEqual({
      success: false,
      message: 'Summary not available for this quiz',
    });
  });

  it('403 — quiz with no misc column (schema default is false)', async () => {
    const res = await request(app)
      .get(summaryUrl(defaultQuizToken, completedAttemptId))
      .set(authHeader(studentToken));

    expect(res.status).toBe(403);
    expect(res.body.success).toBe(false);
  });

  it('404 — attempt belonging to another student', async () => {
    const res = await request(app)
      .get(summaryUrl(summaryQuizToken, foreignAttemptId))
      .set(authHeader(studentToken));

    expect(res.status).toBe(404);
    expect(res.body).toEqual({
      success: false,
      message: 'Attempt not found',
    });
  });

  it('404 — attempt id that does not exist', async () => {
    const res = await request(app)
      .get(summaryUrl(summaryQuizToken, 999999999))
      .set(authHeader(studentToken));

    expect(res.status).toBe(404);
    expect(res.body.success).toBe(false);
  });

  it('404 — attempt from a different quiz passed against this token', async () => {
    // flag gate passes (summary quiz), but the attempt row belongs to the
    // hidden quiz → attempt lookup is scoped to (attemptId, quizId, userId)
    const res = await request(app)
      .get(summaryUrl(summaryQuizToken, hiddenAttemptId))
      .set(authHeader(studentToken));

    expect(res.status).toBe(404);
    expect(res.body).toEqual({
      success: false,
      message: 'Attempt not found',
    });
  });

  it('400 — missing attemptId', async () => {
    const res = await request(app)
      .get(summaryUrl(summaryQuizToken))
      .set(authHeader(studentToken));

    expect(res.status).toBe(400);
    expect(res.body).toEqual({
      success: false,
      message: 'Invalid attemptId',
    });
  });

  it('400 — non-numeric attemptId', async () => {
    const res = await request(app)
      .get(`${summaryUrl(summaryQuizToken)}?attemptId=abc`)
      .set(authHeader(studentToken));

    expect(res.status).toBe(400);
    expect(res.body.success).toBe(false);
  });

  it('401 — rejects requests with no token', async () => {
    const res = await request(app).get(
      summaryUrl(summaryQuizToken, completedAttemptId),
    );

    expect(res.status).toBe(401);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// GET /api/student/quiz-access/:quizToken  (misc reaches the frontend)
// ─────────────────────────────────────────────────────────────────────────────

describe('GET /api/student/quiz-access/:quizToken (misc exposure)', () => {
  it('200 — quiz payload carries misc.show_student_summary', async () => {
    const res = await request(app)
      .get(`/api/student/quiz-access/${summaryQuizToken}`)
      .set(authHeader(studentToken));

    expect(res.status).toBe(200);
    expect(res.body.quiz.misc).toEqual({ show_student_summary: true });
  });
});
