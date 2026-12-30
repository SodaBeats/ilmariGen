// src/tests/integration/attemptGrading.int.test.ts
//
// Tests for PUT /api/quizzes/:quizId/attempts/:attemptId/grading — the
// manual rubric re-grading endpoint behind the detailed grading view:
// teacher level/reason edits are validated against the stored snapshot
// (or the live rubric for failed rows), recomputed server-side in one
// transaction, and attempt totals/status are finalized only when every
// answer is graded.
//
// Hermetic by design: attempts/answers are seeded directly (no submit
// flow, no AI calls), so the real gradeReasoning computation is exercised.

import request from 'supertest';
import { eq } from 'drizzle-orm';

const { default: app } = await import('../../server.js');
const { db, pool } = await import('../../db/db.js');
const {
  quizzes_db,
  questions_db,
  quiz_attempts_db,
  attempt_answers_db,
  users,
} = await import('../../db/schema.js');
const { loginAs, authHeader, TEACHER_CREDS, STUDENT_CREDS, generateShareToken } =
  await import('./setup/testHelpers.js');

// ── Shared state ─────────────────────────────────────────────────────────────
let teacherToken: string;
let teacherId: number;
let teacher2Token: string;
let teacher2Id: number;
let studentId: number;
let quizId: number;
let otherQuizId: number;

let mcId: number;
let genId: number;
let shortId: number;
let explId: number;

const FAILURE_REMARK =
  'Automated grading failed. Attempt needs manual review by the teacher.';

const GEN_RUBRIC = [
  { id: 'c1', name: 'Accuracy', description: 'Factually correct.', weight: 60 },
  { id: 'c2', name: 'Reasoning', description: 'Explains why.', weight: 40 },
];
const SHORT_RUBRIC = [
  { id: 'c1', name: 'Correct answer', description: 'The correct term.', weight: 100 },
];
const EXPLAIN_RUBRIC = [
  { id: 'c1', name: 'Accuracy', description: 'Describes behavior correctly.', weight: 50 },
  { id: 'c2', name: 'Coverage', description: 'Covers key steps.', weight: 50 },
];

const genCriteria = (
  c1Level: string,
  c1Reason: string,
  c2Level: string,
  c2Reason: string,
) => [
  { criterion_id: 'c1', name: 'Accuracy', weight: 60, level: c1Level, reason: c1Reason },
  { criterion_id: 'c2', name: 'Reasoning', weight: 40, level: c2Level, reason: c2Reason },
];

const shortCriteria = () => [
  { criterion_id: 'c1', name: 'Correct answer', weight: 100, level: 'complete', reason: 'Fully met.' },
];

const mcAnswer = (attemptQuizId: number, attemptId: number) => ({
  quiz_id: attemptQuizId,
  attempt_id: attemptId,
  user_id: studentId,
  question_id: mcId,
  chosen_answer: 'a',
  correct_answer: 'a',
  is_correct: true,
  remarks: null,
  points: 3,
  criteria_results: null,
  grading_status: 'graded' as const,
});

const genGradedAnswer = (attemptQuizId: number, attemptId: number) => ({
  quiz_id: attemptQuizId,
  attempt_id: attemptId,
  user_id: studentId,
  question_id: genId,
  chosen_answer: 'A closure is...',
  correct_answer: 'A closure is a function bundled with its lexical scope.',
  is_correct: true,
  remarks: 'Thin explanation.',
  points: 7.6,
  criteria_results: genCriteria('complete', 'Fully met.', 'partly_wrong', 'Thin explanation.'),
  grading_status: 'graded' as const,
});

const shortGradedAnswer = (attemptQuizId: number, attemptId: number) => ({
  quiz_id: attemptQuizId,
  attempt_id: attemptId,
  user_id: studentId,
  question_id: shortId,
  chosen_answer: 'extends',
  correct_answer: 'extends',
  is_correct: true,
  remarks: null,
  points: 10,
  criteria_results: shortCriteria(),
  grading_status: 'graded' as const,
});

const failedShortAnswer = (attemptQuizId: number, attemptId: number) => ({
  quiz_id: attemptQuizId,
  attempt_id: attemptId,
  user_id: studentId,
  question_id: shortId,
  chosen_answer: 'inherits',
  correct_answer: 'extends',
  is_correct: false,
  remarks: null,
  points: null,
  criteria_results: null,
  grading_status: 'failed' as const,
});

const failedExplAnswer = (attemptQuizId: number, attemptId: number) => ({
  quiz_id: attemptQuizId,
  attempt_id: attemptId,
  user_id: studentId,
  question_id: explId,
  chosen_answer: 'It loops.',
  correct_answer: 'It maps each element to itself plus one, producing [2].',
  is_correct: false,
  remarks: null,
  points: null,
  criteria_results: null,
  grading_status: 'failed' as const,
});

// Completed attempt: MC 3/3 + GEN 7.6/10 + SHORT 10/10 = 20.6/23 → 89%.
const makeCompletedAttempt = async (attemptQuizId: number = quizId) => {
  const [attempt] = await db
    .insert(quiz_attempts_db)
    .values({
      quiz_id: attemptQuizId,
      user_id: studentId,
      status: 'completed',
      raw_score: 20.6,
      max_possible_score: 23,
      score: 89,
      attempt_remarks: 'Summary.',
    })
    .returning();
  if (!attempt) throw new Error('Failed to seed completed attempt');

  await db.insert(attempt_answers_db).values([
    mcAnswer(attemptQuizId, attempt.id),
    genGradedAnswer(attemptQuizId, attempt.id),
    shortGradedAnswer(attemptQuizId, attempt.id),
  ]);
  return attempt.id;
};

// Needs-review attempt: MC + GEN graded, SHORT + EXPLAIN failed, totals 0.
const makeNeedsReviewAttempt = async () => {
  const [attempt] = await db
    .insert(quiz_attempts_db)
    .values({
      quiz_id: quizId,
      user_id: studentId,
      status: 'needs-review',
      raw_score: 0,
      max_possible_score: 0,
      score: 0,
      attempt_remarks: FAILURE_REMARK,
    })
    .returning();
  if (!attempt) throw new Error('Failed to seed needs-review attempt');

  await db.insert(attempt_answers_db).values([
    mcAnswer(quizId, attempt.id),
    genGradedAnswer(quizId, attempt.id),
    failedShortAnswer(quizId, attempt.id),
    failedExplAnswer(quizId, attempt.id),
  ]);
  return attempt.id;
};

const rowsForAttempt = async (attemptId: number) =>
  db
    .select()
    .from(attempt_answers_db)
    .where(eq(attempt_answers_db.attempt_id, attemptId));

const rowFor = (
  rows: Awaited<ReturnType<typeof rowsForAttempt>>,
  questionId: number,
) => {
  const row = rows.find((r) => r.question_id === questionId);
  if (!row) throw new Error(`No attempt_answers row for question ${questionId}`);
  return row;
};

const attemptRow = async (attemptId: number) => {
  const [attempt] = await db
    .select()
    .from(quiz_attempts_db)
    .where(eq(quiz_attempts_db.id, attemptId));
  if (!attempt) throw new Error(`No quiz_attempts row ${attemptId}`);
  return attempt;
};

const putGrading = (
  token: string,
  forQuizId: number,
  attemptId: number,
  questions: unknown,
) =>
  request(app)
    .put(`/api/quizzes/${forQuizId}/attempts/${attemptId}/grading`)
    .set(authHeader(token))
    .send({ questions });

// ─────────────────────────────────────────────────────────────────────────────
// Setup / Teardown
// ─────────────────────────────────────────────────────────────────────────────

beforeAll(async () => {
  const teacher = await loginAs(TEACHER_CREDS.email, TEACHER_CREDS.password);
  teacherToken = teacher.accessToken;
  teacherId = teacher.userId;

  const student = await loginAs(STUDENT_CREDS.email, STUDENT_CREDS.password);
  studentId = student.userId;

  // A second verified teacher (same password hash) for ownership checks.
  const [teacherRow] = await db
    .select()
    .from(users)
    .where(eq(users.id, teacherId));
  if (!teacherRow) throw new Error('Seeded teacher row missing');
  const [teacher2] = await db
    .insert(users)
    .values({
      first_name: 'Second',
      last_name: 'Teacher',
      email: 'teacher2@test.com',
      password_hash: teacherRow.password_hash,
      role: 'teacher',
      is_verified: true,
    })
    .returning();
  if (!teacher2) throw new Error('Failed to seed second teacher');
  teacher2Id = teacher2.id;
  teacher2Token = (await loginAs('teacher2@test.com', TEACHER_CREDS.password))
    .accessToken;

  const [quiz] = await db
    .insert(quizzes_db)
    .values({
      user_id: teacherId,
      quiz_title: 'manual grading quiz',
      quiz_description: 'rubric re-grading fixtures',
      share_token: generateShareToken(),
      max_attempts: 3,
      status: 'published',
      due_date: new Date(Date.now() + 24 * 60 * 60 * 1000),
    })
    .returning();
  if (!quiz) throw new Error('Failed to seed quiz');
  quizId = quiz.id;

  const [otherQuiz] = await db
    .insert(quizzes_db)
    .values({
      user_id: teacherId,
      quiz_title: 'other quiz',
      quiz_description: 'scoping fixtures',
      share_token: generateShareToken(),
      max_attempts: 3,
      status: 'published',
      due_date: new Date(Date.now() + 24 * 60 * 60 * 1000),
    })
    .returning();
  if (!otherQuiz) throw new Error('Failed to seed other quiz');
  otherQuizId = otherQuiz.id;

  const inserted = await db
    .insert(questions_db)
    .values([
      {
        quiz_id: quizId,
        question_text: 'Pick option A.',
        question_type: 'multiple-choice',
        correct_answer: 'a',
        option_a: 'a',
        option_b: 'b',
        option_c: 'c',
        option_d: 'd',
        time_limit: 20,
        max_points: 3,
        rubric: null,
      },
      {
        quiz_id: quizId,
        question_text: 'What is a closure and why is it useful?',
        question_type: 'general-open-ended-objective',
        correct_answer: 'A closure is a function bundled with its lexical scope.',
        time_limit: 60,
        max_points: 10,
        rubric: GEN_RUBRIC,
      },
      {
        quiz_id: quizId,
        question_text: 'Name the keyword used to inherit a class.',
        question_type: 'short-answer',
        correct_answer: 'extends',
        time_limit: 30,
        max_points: 10,
        rubric: SHORT_RUBRIC,
      },
      {
        quiz_id: quizId,
        question_text: 'Explain what this snippet does.',
        question_type: 'code-explain-open-ended-objective',
        correct_answer: 'It maps each element to itself plus one, producing [2].',
        time_limit: 60,
        max_points: 10,
        rubric: EXPLAIN_RUBRIC,
      },
    ])
    .returning();

  const byType = (type: string) => {
    const q = inserted.find((row) => row.question_type === type);
    if (!q) throw new Error(`Failed to seed question of type ${type}`);
    return q;
  };
  mcId = byType('multiple-choice').id;
  genId = byType('general-open-ended-objective').id;
  shortId = byType('short-answer').id;
  explId = byType('code-explain-open-ended-objective').id;
});

afterAll(async () => {
  await db.delete(quizzes_db).where(eq(quizzes_db.id, quizId));
  await db.delete(quizzes_db).where(eq(quizzes_db.id, otherQuizId));
  await db.delete(users).where(eq(users.id, teacher2Id));
  if (pool) await pool.end();
});

// ─────────────────────────────────────────────────────────────────────────────
// PUT /api/quizzes/:quizId/attempts/:attemptId/grading
// ─────────────────────────────────────────────────────────────────────────────

describe('PUT /api/quizzes/:quizId/attempts/:attemptId/grading', () => {
  it('200 — completed attempt: level+reason edits persist with recomputed points and totals', async () => {
    const attemptId = await makeCompletedAttempt();

    const res = await putGrading(teacherToken, quizId, attemptId, [
      {
        questionId: genId,
        criteria: [
          { criterion_id: 'c1', level: 'minor_gaps', reason: '  Mostly correct.  ' },
          { criterion_id: 'c2', level: 'complete', reason: '' },
        ],
      },
    ]);

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.attempt).toEqual({
      id: attemptId,
      status: 'completed',
      rawScore: 22.4, // MC 3 + GEN 9.4 + SHORT 10
      maxPossibleScore: 23,
      score: 97, // floor(2240 / 23)
    });
    expect(res.body.questions).toEqual([
      {
        questionId: genId,
        points: 9.4,
        isCorrect: true,
        remarks: 'Mostly correct.',
        gradingStatus: 'graded',
      },
    ]);

    const row = rowFor(await rowsForAttempt(attemptId), genId);
    expect(row.points).toBe(9.4);
    expect(row.is_correct).toBe(true);
    expect(row.remarks).toBe('Mostly correct.');
    expect(row.criteria_results).toEqual([
      { criterion_id: 'c1', name: 'Accuracy', weight: 60, level: 'minor_gaps', reason: 'Mostly correct.' },
      { criterion_id: 'c2', name: 'Reasoning', weight: 40, level: 'complete', reason: '' },
    ]);

    const attempt = await attemptRow(attemptId);
    expect(attempt.status).toBe('completed');
    expect(attempt.raw_score).toBe(22.4);
    expect(attempt.score).toBe(97);
    expect(attempt.attempt_remarks).toBe('Summary.'); // untouched on completed attempts
  });

  it('200 — zero gate: first criterion unrelated zeroes the question and totals follow', async () => {
    const attemptId = await makeCompletedAttempt();

    const res = await putGrading(teacherToken, quizId, attemptId, [
      {
        questionId: genId,
        criteria: [
          { criterion_id: 'c1', level: 'unrelated', reason: 'Off topic.' },
          { criterion_id: 'c2', level: 'complete', reason: 'Fully met.' },
        ],
      },
    ]);

    expect(res.status).toBe(200);
    expect(res.body.questions[0].points).toBe(0);
    expect(res.body.attempt.rawScore).toBe(13); // MC 3 + GEN 0 + SHORT 10
    expect(res.body.attempt.score).toBe(56); // floor(1300 / 23)

    const row = rowFor(await rowsForAttempt(attemptId), genId);
    expect(row.points).toBe(0);
    expect(row.is_correct).toBe(false);
    expect(row.remarks).toBe('Off topic.');
  });

  it('200 — needs-review partial save: siblings persist, attempt stays needs-review with totals untouched', async () => {
    const attemptId = await makeNeedsReviewAttempt();

    const res = await putGrading(teacherToken, quizId, attemptId, [
      {
        questionId: genId,
        criteria: [
          { criterion_id: 'c1', level: 'complete', reason: 'Fully met.' },
          { criterion_id: 'c2', level: 'complete', reason: '' },
        ],
      },
    ]);

    expect(res.status).toBe(200);
    expect(res.body.attempt.status).toBe('needs-review');
    expect(res.body.attempt.rawScore).toBe(0);

    const rows = await rowsForAttempt(attemptId);
    const gen = rowFor(rows, genId);
    expect(gen.points).toBe(10);
    expect(gen.remarks).toBeNull();

    // Untouched failed rows stay failed with null points.
    for (const failedId of [shortId, explId]) {
      const failed = rowFor(rows, failedId);
      expect(failed.grading_status).toBe('failed');
      expect(failed.points).toBeNull();
      expect(failed.criteria_results).toBeNull();
    }

    const attempt = await attemptRow(attemptId);
    expect(attempt.status).toBe('needs-review');
    expect(attempt.raw_score).toBe(0);
    expect(attempt.max_possible_score).toBe(0);
    expect(attempt.attempt_remarks).toBe(FAILURE_REMARK);
  });

  it('200 — needs-review full save: failed rows graded from live rubric, attempt completes with finalized totals', async () => {
    const attemptId = await makeNeedsReviewAttempt();

    const res = await putGrading(teacherToken, quizId, attemptId, [
      {
        questionId: shortId,
        criteria: [{ criterion_id: 'c1', level: 'complete', reason: 'Correct term.' }],
      },
      {
        questionId: explId,
        criteria: [
          { criterion_id: 'c1', level: 'complete', reason: 'Covers mapping.' },
          { criterion_id: 'c2', level: 'correct_but_lacking', reason: '' },
        ],
      },
    ]);

    expect(res.status).toBe(200);
    // MC 3 + GEN 7.6 + SHORT 10 + EXPLAIN 8.5 = 29.1 of 33 → 88%
    expect(res.body.attempt).toEqual({
      id: attemptId,
      status: 'completed',
      rawScore: 29.1,
      maxPossibleScore: 33,
      score: 88,
    });

    const rows = await rowsForAttempt(attemptId);
    const short = rowFor(rows, shortId);
    expect(short.grading_status).toBe('graded');
    expect(short.points).toBe(10);
    expect(short.criteria_results).toEqual([
      { criterion_id: 'c1', name: 'Correct answer', weight: 100, level: 'complete', reason: 'Correct term.' },
    ]);

    const expl = rowFor(rows, explId);
    expect(expl.points).toBe(8.5);
    expect(expl.criteria_results).toEqual([
      { criterion_id: 'c1', name: 'Accuracy', weight: 50, level: 'complete', reason: 'Covers mapping.' },
      { criterion_id: 'c2', name: 'Coverage', weight: 50, level: 'correct_but_lacking', reason: '' },
    ]);

    const attempt = await attemptRow(attemptId);
    expect(attempt.status).toBe('completed');
    expect(attempt.attempt_remarks).toBe('none'); // manual completion clears the failure remark
  });

  it('400 — invalid payloads write nothing', async () => {
    const attemptId = await makeCompletedAttempt();
    const genChange = (criteria: unknown) => [{ questionId: genId, criteria }];

    const cases: Array<{ name: string; questions: unknown }> = [
      { name: 'empty questions', questions: [] },
      {
        name: 'unknown question',
        questions: [{ questionId: 999999, criteria: [{ criterion_id: 'c1', level: 'complete', reason: 'x' }] }],
      },
      {
        name: 'missing criterion',
        questions: genChange([{ criterion_id: 'c1', level: 'complete', reason: 'x' }]),
      },
      {
        name: 'extra criterion',
        questions: genChange([
          { criterion_id: 'c1', level: 'complete', reason: 'x' },
          { criterion_id: 'c2', level: 'complete', reason: 'x' },
          { criterion_id: 'c9', level: 'complete', reason: 'x' },
        ]),
      },
      {
        name: 'bad level',
        questions: genChange([
          { criterion_id: 'c1', level: 'great', reason: 'x' },
          { criterion_id: 'c2', level: 'complete', reason: 'x' },
        ]),
      },
      {
        name: 'non-string reason',
        questions: genChange([
          { criterion_id: 'c1', level: 'complete', reason: 42 },
          { criterion_id: 'c2', level: 'complete', reason: 'x' },
        ]),
      },
      {
        name: 'duplicate criterion',
        questions: genChange([
          { criterion_id: 'c1', level: 'complete', reason: 'x' },
          { criterion_id: 'c1', level: 'complete', reason: 'x' },
          { criterion_id: 'c2', level: 'complete', reason: 'x' },
        ]),
      },
      {
        name: 'duplicate question',
        questions: [
          ...genChange([
            { criterion_id: 'c1', level: 'complete', reason: 'x' },
            { criterion_id: 'c2', level: 'complete', reason: 'x' },
          ]),
          ...genChange([
            { criterion_id: 'c1', level: 'complete', reason: 'x' },
            { criterion_id: 'c2', level: 'complete', reason: 'x' },
          ]),
        ],
      },
      {
        name: 'non-rubric (multiple-choice) question',
        questions: [{ questionId: mcId, criteria: [{ criterion_id: 'c1', level: 'complete', reason: 'x' }] }],
      },
    ];

    for (const testCase of cases) {
      const res = await putGrading(teacherToken, quizId, attemptId, testCase.questions);
      expect({ case: testCase.name, status: res.status }).toEqual({
        case: testCase.name,
        status: 400,
      });
    }

    // Nothing was written by any rejected payload.
    const row = rowFor(await rowsForAttempt(attemptId), genId);
    expect(row.points).toBe(7.6);
    expect(row.criteria_results).toEqual(
      genCriteria('complete', 'Fully met.', 'partly_wrong', 'Thin explanation.'),
    );
    const attempt = await attemptRow(attemptId);
    expect(attempt.raw_score).toBe(20.6);
    expect(attempt.score).toBe(89);
  });

  it('400 — submitting a pending row is rejected', async () => {
    // Defensive fixture: a completed attempt carrying a pending row cannot
    // arise from the submit flow, but the endpoint must refuse it.
    const [attempt] = await db
      .insert(quiz_attempts_db)
      .values({
        quiz_id: quizId,
        user_id: studentId,
        status: 'completed',
        raw_score: 3,
        max_possible_score: 13,
        score: 23,
      })
      .returning();
    if (!attempt) throw new Error('Failed to seed pending attempt');
    await db.insert(attempt_answers_db).values([
      mcAnswer(quizId, attempt.id),
      {
        quiz_id: quizId,
        attempt_id: attempt.id,
        user_id: studentId,
        question_id: genId,
        chosen_answer: '...',
        correct_answer: 'A closure is a function bundled with its lexical scope.',
        is_correct: false,
        remarks: null,
        points: null,
        criteria_results: null,
        grading_status: 'pending' as const,
      },
    ]);

    const res = await putGrading(teacherToken, quizId, attempt.id, [
      {
        questionId: genId,
        criteria: [
          { criterion_id: 'c1', level: 'complete', reason: 'x' },
          { criterion_id: 'c2', level: 'complete', reason: 'x' },
        ],
      },
    ]);
    expect(res.status).toBe(400);
  });

  it('409 — in-progress attempt is not editable', async () => {
    const [attempt] = await db
      .insert(quiz_attempts_db)
      .values({ quiz_id: quizId, user_id: studentId, status: 'in-progress' })
      .returning();
    if (!attempt) throw new Error('Failed to seed in-progress attempt');
    await db
      .insert(attempt_answers_db)
      .values(genGradedAnswer(quizId, attempt.id));

    const res = await putGrading(teacherToken, quizId, attempt.id, [
      {
        questionId: genId,
        criteria: [
          { criterion_id: 'c1', level: 'complete', reason: 'x' },
          { criterion_id: 'c2', level: 'complete', reason: 'x' },
        ],
      },
    ]);
    expect(res.status).toBe(409);
  });

  it('404 — another teacher cannot re-grade someone else\'s quiz', async () => {
    const attemptId = await makeCompletedAttempt();

    const res = await putGrading(teacher2Token, quizId, attemptId, [
      {
        questionId: genId,
        criteria: [
          { criterion_id: 'c1', level: 'complete', reason: 'x' },
          { criterion_id: 'c2', level: 'complete', reason: 'x' },
        ],
      },
    ]);
    expect(res.status).toBe(404);
  });

  it('404 — attempt must belong to the quiz in the path', async () => {
    const foreignAttemptId = await makeCompletedAttempt(otherQuizId);

    const res = await putGrading(teacherToken, quizId, foreignAttemptId, [
      {
        questionId: genId,
        criteria: [
          { criterion_id: 'c1', level: 'complete', reason: 'x' },
          { criterion_id: 'c2', level: 'complete', reason: 'x' },
        ],
      },
    ]);
    expect(res.status).toBe(404);
  });

  it('401 — rejects requests with no token', async () => {
    const res = await request(app)
      .put(`/api/quizzes/${quizId}/attempts/1/grading`)
      .send({ questions: [] });
    expect(res.status).toBe(401);
  });
});
