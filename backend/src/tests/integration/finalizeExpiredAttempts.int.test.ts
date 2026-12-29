// src/tests/integration/finalizeExpiredAttempts.int.test.ts
//
// Tests for finalizeExpiredAttempts (the 3-minute interval job):
//   — existing behavior: in-progress attempts past expiry (+30s grace)
//     auto-close as completed
//   — Phase 5 sweep: 'grading' attempts (save-first submit claimed them,
//     then the request died) with a pending answer older than 15 minutes
//     go to needs-review with the interrupted-grading remark, their
//     pending answers become 'failed' (points/criteria stay null), totals
//     untouched; fresh grading attempts and non-grading attempts survive
//
// No HTTP needed: attempts/answers are seeded directly with fabricated
// created_at timestamps and the job function is invoked against the
// disposable test DB.

import { eq } from 'drizzle-orm';
import { db, pool } from '../../db/db.js';
import {
  attempt_answers_db,
  questions_db,
  quizzes_db,
  quiz_attempts_db,
} from '../../db/schema.js';
import { finalizeExpiredAttempts } from '../../jobs/finalizeExpiredAttempts.js';

const { loginAs, TEACHER_CREDS, STUDENT_CREDS, generateShareToken } =
  await import('./setup/testHelpers.js');

const STALE_REMARK =
  'Automated grading was interrupted. Attempt needs manual review by the teacher.';
const GRADED_CRITERIA = [
  {
    criterion_id: 'c1',
    name: 'Accuracy',
    weight: 100,
    level: 'complete',
    reason: 'Fully met.',
  },
];

let quizId: number;
let question1Id: number;
let question2Id: number;
let staleAttemptId: number;
let freshAttemptId: number;
let completedAttemptId: number;
let expiredAttemptId: number;

const minutesAgo = (minutes: number) =>
  new Date(Date.now() - minutes * 60 * 1000);

const readAttempt = async (attemptId: number) => {
  const [attempt] = await db
    .select()
    .from(quiz_attempts_db)
    .where(eq(quiz_attempts_db.id, attemptId));
  if (!attempt) throw new Error(`No quiz_attempts row ${attemptId}`);
  return attempt;
};

const readAnswer = async (attemptId: number, questionId: number) => {
  const rows = await db
    .select()
    .from(attempt_answers_db)
    .where(eq(attempt_answers_db.attempt_id, attemptId));
  const row = rows.find((r) => r.question_id === questionId);
  if (!row) {
    throw new Error(`No answer row for attempt ${attemptId} question ${questionId}`);
  }
  return row;
};

beforeAll(async () => {
  const teacher = await loginAs(TEACHER_CREDS.email, TEACHER_CREDS.password);
  const student = await loginAs(STUDENT_CREDS.email, STUDENT_CREDS.password);

  const [quiz] = await db
    .insert(quizzes_db)
    .values({
      user_id: teacher.userId,
      quiz_title: 'Stale Grading Sweep Quiz',
      quiz_description: 'Fabricated grading attempts for the finalizer sweep',
      share_token: generateShareToken(),
      max_attempts: 5,
      status: 'published',
      due_date: new Date(Date.now() + 24 * 60 * 60 * 1000),
    })
    .returning();
  if (!quiz) throw new Error('Failed to seed sweep quiz');
  quizId = quiz.id;

  const questions = await db
    .insert(questions_db)
    .values([
      {
        quiz_id: quizId,
        question_text: 'Sweep probe one?',
        question_type: 'short-answer',
        correct_answer: 'model answer one',
        time_limit: 60,
      },
      {
        quiz_id: quizId,
        question_text: 'Sweep probe two?',
        question_type: 'short-answer',
        correct_answer: 'model answer two',
        time_limit: 60,
      },
    ])
    .returning();
  if (!questions[0] || !questions[1]) {
    throw new Error('Failed to seed sweep questions');
  }
  question1Id = questions[0].id;
  question2Id = questions[1].id;

  const attempts = await db
    .insert(quiz_attempts_db)
    .values([
      {
        // Stale: claimed for grading, request died. Distinctive totals
        // prove the sweep leaves them untouched.
        quiz_id: quizId,
        user_id: student.userId,
        status: 'grading',
        score: 30,
        raw_score: 3,
        max_possible_score: 10,
      },
      {
        // Fresh: claimed moments ago, grading legitimately in flight.
        quiz_id: quizId,
        user_id: student.userId,
        status: 'grading',
        score: 0,
      },
      {
        // Already completed, with an old pending row lying around: the
        // sweep must not touch non-'grading' attempts or their answers.
        quiz_id: quizId,
        user_id: student.userId,
        status: 'completed',
        score: 100,
        raw_score: 10,
        max_possible_score: 10,
      },
      {
        // Existing behavior: in-progress past expiry (+30s grace).
        quiz_id: quizId,
        user_id: student.userId,
        status: 'in-progress',
        score: 0,
        expires_at: minutesAgo(2),
      },
    ])
    .returning();
  if (!attempts[0] || !attempts[1] || !attempts[2] || !attempts[3]) {
    throw new Error('Failed to seed sweep attempts');
  }
  staleAttemptId = attempts[0].id;
  freshAttemptId = attempts[1].id;
  completedAttemptId = attempts[2].id;
  expiredAttemptId = attempts[3].id;

  await db.insert(attempt_answers_db).values([
    {
      // Stale attempt: pending for an hour -> swept to failed.
      quiz_id: quizId,
      attempt_id: staleAttemptId,
      user_id: student.userId,
      question_id: question1Id,
      chosen_answer: 'an answer',
      correct_answer: 'model answer one',
      is_correct: false,
      points: null,
      criteria_results: null,
      grading_status: 'pending',
      created_at: minutesAgo(60),
    },
    {
      // Stale attempt: graded sibling -> untouched by the sweep.
      quiz_id: quizId,
      attempt_id: staleAttemptId,
      user_id: student.userId,
      question_id: question2Id,
      chosen_answer: 'model answer two',
      correct_answer: 'model answer two',
      is_correct: true,
      points: 5,
      criteria_results: GRADED_CRITERIA,
      grading_status: 'graded',
      created_at: minutesAgo(60),
    },
    {
      // Fresh attempt: pending just now -> must survive.
      quiz_id: quizId,
      attempt_id: freshAttemptId,
      user_id: student.userId,
      question_id: question1Id,
      chosen_answer: 'an answer',
      correct_answer: 'model answer one',
      is_correct: false,
      points: null,
      criteria_results: null,
      grading_status: 'pending',
      created_at: new Date(),
    },
    {
      // Completed attempt: old pending row, but attempt is not 'grading'.
      quiz_id: quizId,
      attempt_id: completedAttemptId,
      user_id: student.userId,
      question_id: question1Id,
      chosen_answer: 'an answer',
      correct_answer: 'model answer one',
      is_correct: false,
      points: null,
      criteria_results: null,
      grading_status: 'pending',
      created_at: minutesAgo(60),
    },
  ]);
});

afterAll(async () => {
  await db
    .delete(attempt_answers_db)
    .where(eq(attempt_answers_db.quiz_id, quizId));
  await db
    .delete(quiz_attempts_db)
    .where(eq(quiz_attempts_db.quiz_id, quizId));
  await db.delete(questions_db).where(eq(questions_db.quiz_id, quizId));
  await db.delete(quizzes_db).where(eq(quizzes_db.id, quizId));
  if (pool) await pool.end();
});

describe('finalizeExpiredAttempts', () => {
  it('sweeps stale grading attempts, spares fresh/non-grading ones, still auto-closes expired', async () => {
    const closed = await finalizeExpiredAttempts(db);

    // Existing return contract: only the expired in-progress attempt.
    expect(closed.map((row) => row.id)).toEqual([expiredAttemptId]);

    // Existing behavior intact.
    const expired = await readAttempt(expiredAttemptId);
    expect(expired.status).toBe('completed');
    expect(expired.attempt_remarks).toBe('auto-closed (time expired)');

    // Stale grading attempt: needs-review + remark, totals untouched.
    const stale = await readAttempt(staleAttemptId);
    expect(stale.status).toBe('needs-review');
    expect(stale.attempt_remarks).toBe(STALE_REMARK);
    expect(stale.score).toBe(30);
    expect(Number(stale.raw_score)).toBe(3);
    expect(Number(stale.max_possible_score)).toBe(10);

    // Its old pending answer is failed, points/criteria stay null.
    const stalePending = await readAnswer(staleAttemptId, question1Id);
    expect(stalePending.grading_status).toBe('failed');
    expect(stalePending.points).toBeNull();
    expect(stalePending.criteria_results).toBeNull();

    // Its graded sibling is untouched.
    const gradedSibling = await readAnswer(staleAttemptId, question2Id);
    expect(gradedSibling.grading_status).toBe('graded');
    expect(Number(gradedSibling.points)).toBe(5);
    expect(gradedSibling.criteria_results).toEqual(GRADED_CRITERIA);

    // Fresh grading attempt survives whole.
    const fresh = await readAttempt(freshAttemptId);
    expect(fresh.status).toBe('grading');
    const freshPending = await readAnswer(freshAttemptId, question1Id);
    expect(freshPending.grading_status).toBe('pending');
    expect(freshPending.points).toBeNull();

    // Non-grading attempt and its old pending row are untouched.
    const completed = await readAttempt(completedAttemptId);
    expect(completed.status).toBe('completed');
    const completedPending = await readAnswer(completedAttemptId, question1Id);
    expect(completedPending.grading_status).toBe('pending');
  });

  it('is idempotent: a second run changes nothing further', async () => {
    const closed = await finalizeExpiredAttempts(db);
    expect(closed).toEqual([]);

    const stale = await readAttempt(staleAttemptId);
    expect(stale.status).toBe('needs-review');
    expect(stale.attempt_remarks).toBe(STALE_REMARK);

    const fresh = await readAttempt(freshAttemptId);
    expect(fresh.status).toBe('grading');
    const freshPending = await readAnswer(freshAttemptId, question1Id);
    expect(freshPending.grading_status).toBe('pending');
  });
});
