// src/tests/integration/quizSubmit.int.test.ts
//
// Tests for:
//   PATCH /api/student/quiz-submit
//     — save-first flow: answers are persisted (rubric ones pending, attempt
//       claimed as 'grading') before any grading; exact-match awards stored
//       max_points; rubric questions are graded per-criterion (decimal
//       points); blanks are synthesized as all-unrelated with no AI call;
//       a failed question is marked failed (points=null) under a
//       needs-review attempt while graded siblings keep their results
//   GET /api/quizzes/:quizId/attempts/:attemptId
//     — maxPoints reported from stored max_points; a failed row's points
//       pass through as null (never coerced to 0); grading fields
//       (criteriaResults/gradingStatus/rubric/attemptStatus) exposed for
//       the teacher detailed grading view
//
// Hermetic by design: gradeRubricAnswers and getSummaryRemarks are replaced
// with jest.unstable_mockModule, so no AI API calls are made. ESM imports
// hoist, so the app / helpers / schema are imported dynamically AFTER the
// mock registrations below.

import request from 'supertest';
import { jest } from '@jest/globals';
import { eq } from 'drizzle-orm';

// ── Mock registrations (before anything imports the app graph) ───────────────

type RubricOutcome = {
  points: number;
  criteriaResults: Array<{
    criterion_id: string;
    name: string;
    weight: number;
    level: string;
    reason: string;
  }>;
  remarks: string | null;
  isCorrect: boolean;
};

const gradeRubricMock = jest.fn<
  (
    questions: unknown[],
    answers: Record<string, string>,
    options?: unknown,
  ) => Promise<{ results: Record<string, RubricOutcome>; failures: string[] }>
>();
const summaryRemarksMock = jest.fn<() => Promise<string>>();
const withRetryMock = jest.fn<
  (
    fn: () => Promise<unknown>,
    options?: unknown,
  ) => Promise<unknown>
>();

jest.unstable_mockModule('../../services/gradeReasoning.js', () => ({
  gradeRubricAnswers: gradeRubricMock,
  // Present only so modules importing them (the manual re-grading PUT route)
  // link under this mock; this suite never calls the PUT endpoint (its
  // coverage lives in attemptGrading.int.test.ts against the real service).
  LEVEL_SCORES: {
    unrelated: 0,
    partly_wrong: 4,
    correct_but_lacking: 7,
    minor_gaps: 9,
    complete: 10,
  },
  computeManualRubricOutcome: () => {
    throw new Error('computeManualRubricOutcome not stubbed in quizSubmit.int.test.ts');
  },
  // Deterministic stand-in for the real per-type resolver: echoes the type it
  // was asked about so tests can assert the route passed each call its own
  // type's config. Model assertions stay env-independent (real resolver env
  // behavior is covered by unit tests).
  getGradingConfigForType: (questionType: string) => ({
    model: undefined,
    instructions: `stub:${questionType}`,
  }),
}));

jest.unstable_mockModule('../../services/summaryRemarks.service.js', () => ({
  getSummaryRemarks: summaryRemarksMock,
}));

jest.unstable_mockModule('../../utils/withRetry.util.js', () => ({
  withRetry: withRetryMock,
}));

const { default: app } = await import('../../server.js');
const { db, pool } = await import('../../db/db.js');
const { quizzes_db, questions_db, quiz_attempts_db, attempt_answers_db } =
  await import('../../db/schema.js');
const { loginAs, authHeader, TEACHER_CREDS, STUDENT_CREDS, generateShareToken } =
  await import('./setup/testHelpers.js');

// ── Shared state ─────────────────────────────────────────────────────────────
let studentToken: string;
let studentId: number;
let teacherToken: string;
let teacherId: number;

let seededQuizId: number;

// question ids by type
let mcId: number;
let tfId: number;
let genId: number; // general-open-ended-objective
let explainId: number; // code-explain-open-ended-objective
let outputId: number; // code-output-predict-open-ended-objective
let shortId: number; // short-answer

let successAttemptId: number; // completed by the 200 test
let failureAttemptId: number; // needs-review (one failed question) test
let deadlineAttemptId: number;
let mismatchAttemptId: number;
let duplicateAttemptId: number;
let blankAttemptId: number;

const SUMMARY =
  'Strengths:\n• Covered the basics.\n\nGaps:\n• Missed edge cases.\n\nSuggested next steps:\n• Review the missed topics.';

// Seeded rubrics (stored on the questions in beforeAll).
const GEN_RUBRIC = [
  { id: 'c1', name: 'Accuracy', description: 'Factually correct.', weight: 60 },
  { id: 'c2', name: 'Reasoning', description: 'Explains why.', weight: 40 },
];
const EXPLAIN_RUBRIC = [
  { id: 'c1', name: 'Accuracy', description: 'Describes behavior correctly.', weight: 50 },
  { id: 'c2', name: 'Coverage', description: 'Covers key steps.', weight: 50 },
];
const OUTPUT_RUBRIC = [
  { id: 'c1', name: 'Exact output', description: 'Matches expected output.', weight: 100 },
];
const SHORT_RUBRIC = [
  { id: 'c1', name: 'Correct answer', description: 'The correct term.', weight: 100 },
];

// Fixed per-question outcomes the mock grader returns (the real points
// formula is unit-tested; here the route's recomputation is what matters).
const outcomeFor = (questionId: number): RubricOutcome => {
  switch (questionId) {
    case genId:
      return {
        points: 7.6,
        criteriaResults: [
          { criterion_id: 'c1', name: 'Accuracy', weight: 60, level: 'complete', reason: 'Fully met.' },
          { criterion_id: 'c2', name: 'Reasoning', weight: 40, level: 'partly_wrong', reason: 'Thin explanation.' },
        ],
        remarks: 'Thin explanation.',
        isCorrect: true, // 7.6 >= 70% of 10
      };
    case explainId:
      return {
        points: 5,
        criteriaResults: [
          { criterion_id: 'c1', name: 'Accuracy', weight: 50, level: 'complete', reason: 'Covers mapping.' },
          { criterion_id: 'c2', name: 'Coverage', weight: 50, level: 'unrelated', reason: 'Misses result.' },
        ],
        remarks: 'Misses result.',
        isCorrect: false,
      };
    case outputId:
      return {
        points: 9,
        criteriaResults: [
          { criterion_id: 'c1', name: 'Exact output', weight: 100, level: 'minor_gaps', reason: 'Correct value, minor spacing difference.' },
        ],
        remarks: 'Correct value, minor spacing difference.',
        isCorrect: true,
      };
    case shortId:
      return {
        points: 10,
        criteriaResults: [
          { criterion_id: 'c1', name: 'Correct answer', weight: 100, level: 'complete', reason: 'Fully met.' },
        ],
        remarks: null,
        isCorrect: true,
      };
    default:
      throw new Error(`No mock outcome for question ${questionId}`);
  }
};

const defaultGradingImpl = async (questions: unknown[]) => ({
  results: Object.fromEntries(
    (questions as Array<{ id: number }>).map((q) => [String(q.id), outcomeFor(q.id)]),
  ),
  failures: [] as string[],
});

// MC correct (max 3) + TF wrong (max 2) + 7.6 + 5 + 9 + 10 = 34.6 of 45 → 76%
const EXPECTED_RAW_SCORE = 34.6;
const EXPECTED_MAX_SCORE = 45;
const EXPECTED_PERCENTILE = Math.floor((EXPECTED_RAW_SCORE / EXPECTED_MAX_SCORE) * 100); // 76

const submitBody = (attemptId: number) => ({
  questions: [
    {
      id: mcId,
      questionText: 'Pick option A.',
      questionType: 'multiple-choice',
      correctAnswer: 'a',
      optionA: 'a',
      optionB: 'b',
      optionC: 'c',
      optionD: 'd',
      timeLimit: 20,
    },
    {
      id: tfId,
      questionText: '2 + 2 = 5?',
      questionType: 'true-false',
      correctAnswer: 'false',
      timeLimit: 10,
    },
    {
      id: genId,
      questionText: 'What is a closure and why is it useful?',
      questionType: 'general-open-ended-objective',
      correctAnswer: 'A closure is a function bundled with its lexical scope.',
      timeLimit: 60,
    },
    {
      id: explainId,
      questionText: 'Explain what this snippet does:\n```js\nconst x = [1].map(n => n + 1);\n```',
      questionType: 'code-explain-open-ended-objective',
      correctAnswer: 'It maps each element to itself plus one, producing [2].',
      timeLimit: 60,
    },
    {
      id: outputId,
      questionText: 'What does this print?\n```js\nconsole.log(1 + 1);\n```',
      questionType: 'code-output-predict-open-ended-objective',
      correctAnswer: '2',
      timeLimit: 30,
    },
    {
      id: shortId,
      questionText: 'Name the keyword used to inherit a class.',
      questionType: 'short-answer',
      correctAnswer: 'extends',
      timeLimit: 30,
    },
  ],
  answers: {
    [String(mcId)]: 'a', // correct (max 3)
    [String(tfId)]: 'true', // wrong (correct is 'false', max 2)
    [String(genId)]: 'A closure keeps access to its surrounding scope.',
    [String(explainId)]: 'It returns [2] by adding one to each element.',
    [String(outputId)]: '2',
    [String(shortId)]: 'extends',
  },
  quiz: { id: seededQuizId },
  attemptId,
});

const rowsForAttempt = async (attemptId: number) =>
  db
    .select()
    .from(attempt_answers_db)
    .where(eq(attempt_answers_db.attempt_id, attemptId));

const rowFor = (rows: Awaited<ReturnType<typeof rowsForAttempt>>, questionId: number) => {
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

// ─────────────────────────────────────────────────────────────────────────────
// Setup / Teardown
// ─────────────────────────────────────────────────────────────────────────────

beforeAll(async () => {
  const teacher = await loginAs(TEACHER_CREDS.email, TEACHER_CREDS.password);
  teacherToken = teacher.accessToken;
  teacherId = teacher.userId;

  const student = await loginAs(STUDENT_CREDS.email, STUDENT_CREDS.password);
  studentToken = student.accessToken;
  studentId = student.userId;

  const [quiz] = await db
    .insert(quizzes_db)
    .values({
      user_id: teacherId,
      quiz_title: 'grading flow quiz',
      quiz_description: 'mixed exact-match + rubric types',
      share_token: generateShareToken(),
      max_attempts: 6,
      status: 'published',
      due_date: new Date(Date.now() + 24 * 60 * 60 * 1000),
    })
    .returning();
  if (!quiz) throw new Error('Failed to seed quiz');
  seededQuizId = quiz.id;

  const inserted = await db
    .insert(questions_db)
    .values([
      {
        quiz_id: seededQuizId,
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
        quiz_id: seededQuizId,
        question_text: '2 + 2 = 5?',
        question_type: 'true-false',
        correct_answer: 'false',
        time_limit: 10,
        max_points: 2,
        rubric: null,
      },
      {
        quiz_id: seededQuizId,
        question_text: 'What is a closure and why is it useful?',
        question_type: 'general-open-ended-objective',
        correct_answer: 'A closure is a function bundled with its lexical scope.',
        time_limit: 60,
        max_points: 10,
        rubric: GEN_RUBRIC,
      },
      {
        quiz_id: seededQuizId,
        question_text: 'Explain what this snippet does.',
        question_type: 'code-explain-open-ended-objective',
        correct_answer: 'It maps each element to itself plus one, producing [2].',
        time_limit: 60,
        max_points: 10,
        rubric: EXPLAIN_RUBRIC,
      },
      {
        quiz_id: seededQuizId,
        question_text: 'What does this print? console.log(1 + 1);',
        question_type: 'code-output-predict-open-ended-objective',
        correct_answer: '2',
        time_limit: 30,
        max_points: 10,
        rubric: OUTPUT_RUBRIC,
      },
      {
        quiz_id: seededQuizId,
        question_text: 'Name the keyword used to inherit a class.',
        question_type: 'short-answer',
        correct_answer: 'extends',
        time_limit: 30,
        max_points: 10,
        rubric: SHORT_RUBRIC,
      },
    ])
    .returning();

  const byType = (type: string) => {
    const q = inserted.find((row) => row.question_type === type);
    if (!q) throw new Error(`Failed to seed question of type ${type}`);
    return q;
  };
  mcId = byType('multiple-choice').id;
  tfId = byType('true-false').id;
  genId = byType('general-open-ended-objective').id;
  explainId = byType('code-explain-open-ended-objective').id;
  outputId = byType('code-output-predict-open-ended-objective').id;
  shortId = byType('short-answer').id;

  const attempts = await db
    .insert(quiz_attempts_db)
    .values([
      { quiz_id: seededQuizId, user_id: studentId, status: 'in-progress' },
      { quiz_id: seededQuizId, user_id: studentId, status: 'in-progress' },
      { quiz_id: seededQuizId, user_id: studentId, status: 'in-progress' },
      { quiz_id: seededQuizId, user_id: studentId, status: 'in-progress' },
      { quiz_id: seededQuizId, user_id: studentId, status: 'in-progress' },
      { quiz_id: seededQuizId, user_id: studentId, status: 'in-progress' },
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
  successAttemptId = attempts[0].id;
  failureAttemptId = attempts[1].id;
  deadlineAttemptId = attempts[2].id;
  mismatchAttemptId = attempts[3].id;
  duplicateAttemptId = attempts[4].id;
  blankAttemptId = attempts[5].id;
});

afterAll(async () => {
  // quiz row cascades questions, attempts, and answer rows
  await db.delete(quizzes_db).where(eq(quizzes_db.id, seededQuizId));
  if (pool) await pool.end();
});

beforeEach(() => {
  gradeRubricMock.mockReset();
  gradeRubricMock.mockImplementation(defaultGradingImpl);
  summaryRemarksMock.mockReset();
  summaryRemarksMock.mockResolvedValue(SUMMARY);
  withRetryMock.mockReset();
  withRetryMock.mockImplementation(async (fn) => fn());
});

// ─────────────────────────────────────────────────────────────────────────────
// PATCH /api/student/quiz-submit
// ─────────────────────────────────────────────────────────────────────────────

describe('PATCH /api/student/quiz-submit', () => {
  it('200 — saves pending first, grades rubrics, then persists totals', async () => {
    // Capture the DB state from inside the first grading call: save-first
    // means rows already exist (rubric = pending/null, exact = graded)
    // and the attempt is claimed as 'grading'.
    let observed:
      | {
          status: string;
          rows: Record<
            number,
            { grading_status: string; points: number | null }
          >;
        }
      | undefined;
    // Every mock call awaits this single snapshot before returning, so no
    // per-type outcome can be persisted before the snapshot is taken.
    let observedPromise: Promise<typeof observed> | null = null;
    gradeRubricMock.mockImplementation(async (questions) => {
      if (!observedPromise) {
        observedPromise = (async () => {
          const attempt = await attemptRow(successAttemptId);
          const rows = await rowsForAttempt(successAttemptId);
          return {
            status: attempt.status ?? '',
            rows: Object.fromEntries(
              rows.map((r) => [
                r.question_id,
                { grading_status: r.grading_status, points: r.points },
              ]),
            ),
          };
        })();
      }
      observed = await observedPromise;
      return defaultGradingImpl(questions);
    });

    const res = await request(app)
      .patch('/api/student/quiz-submit')
      .set(authHeader(studentToken))
      .send(submitBody(successAttemptId));

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);

    // Save-first proof, captured mid-grading.
    expect(observed?.status).toBe('grading');
    expect(observed?.rows[genId]).toEqual({ grading_status: 'pending', points: null });
    expect(observed?.rows[explainId]).toEqual({ grading_status: 'pending', points: null });
    expect(observed?.rows[outputId]).toEqual({ grading_status: 'pending', points: null });
    expect(observed?.rows[shortId]).toEqual({ grading_status: 'pending', points: null });
    expect(observed?.rows[mcId]).toEqual({ grading_status: 'graded', points: 3 });
    expect(observed?.rows[tfId]).toEqual({ grading_status: 'graded', points: 0 });

    // One concurrent call per rubric type, carrying the stored rubric +
    // max_points and only that type's answer.
    expect(gradeRubricMock).toHaveBeenCalledTimes(4);
    const rubricById: Record<number, unknown> = {
      [genId]: GEN_RUBRIC,
      [explainId]: EXPLAIN_RUBRIC,
      [outputId]: OUTPUT_RUBRIC,
      [shortId]: SHORT_RUBRIC,
    };
    const gradedIds: number[] = [];
    for (const call of gradeRubricMock.mock.calls) {
      const [callQuestions, callAnswers, callOptions] = call;
      expect(callQuestions).toHaveLength(1);
      const graded = callQuestions[0] as {
        id: number;
        questionType: string;
        maxPoints: number;
        rubric: unknown;
      };
      gradedIds.push(graded.id);
      expect(graded.maxPoints).toBe(10);
      expect(graded.rubric).toEqual(rubricById[graded.id]);
      expect(Object.keys(callAnswers)).toEqual([String(graded.id)]);
      expect(callOptions).toEqual({
        model: undefined,
        instructions: `stub:${graded.questionType}`,
      });
    }
    expect([...gradedIds].sort((a, b) => a - b)).toEqual(
      [genId, explainId, outputId, shortId].sort((a, b) => a - b),
    );
    expect(summaryRemarksMock).toHaveBeenCalledTimes(1);

    // attempt row: recomputed aggregates + completion
    const attempt = await attemptRow(successAttemptId);
    expect(attempt.status).toBe('completed');
    expect(attempt.raw_score).toBe(EXPECTED_RAW_SCORE);
    expect(attempt.max_possible_score).toBe(EXPECTED_MAX_SCORE);
    expect(attempt.score).toBe(EXPECTED_PERCENTILE);
    expect(attempt.attempt_remarks).toBe(SUMMARY);

    // answer rows
    const rows = await rowsForAttempt(successAttemptId);
    expect(rows).toHaveLength(6);

    const mc = rowFor(rows, mcId);
    expect(mc.points).toBe(3); // stored max_points, not hardcoded 1
    expect(mc.is_correct).toBe(true);
    expect(mc.grading_status).toBe('graded');
    expect(mc.criteria_results).toBeNull();
    expect(mc.chosen_answer).toBe('a');

    const tf = rowFor(rows, tfId);
    expect(tf.points).toBe(0);
    expect(tf.is_correct).toBe(false);

    const gen = rowFor(rows, genId);
    expect(gen.points).toBe(7.6);
    expect(gen.is_correct).toBe(true);
    expect(gen.remarks).toBe('Thin explanation.');
    expect(gen.grading_status).toBe('graded');
    expect(gen.criteria_results).toEqual(outcomeFor(genId).criteriaResults);

    const explain = rowFor(rows, explainId);
    expect(explain.points).toBe(5);
    expect(explain.is_correct).toBe(false);

    const output = rowFor(rows, outputId);
    expect(output.points).toBe(9);
    expect(output.is_correct).toBe(true);

    const short = rowFor(rows, shortId);
    expect(short.points).toBe(10);
    expect(short.is_correct).toBe(true);
    expect(short.remarks).toBeNull();
  });

  it('500 — one failed question flags needs-review; graded siblings keep results, failed points stay null', async () => {
    gradeRubricMock.mockImplementation(async (questions) => {
      const q = questions[0] as { id: number; questionType: string };
      if (q.questionType === 'short-answer') {
        return { results: {}, failures: [String(q.id)] };
      }
      return defaultGradingImpl(questions);
    });

    const res = await request(app)
      .patch('/api/student/quiz-submit')
      .set(authHeader(studentToken))
      .send(submitBody(failureAttemptId));

    expect(res.status).toBe(500);
    expect(res.body.success).toBe(false);
    expect(res.body.message).toBe(
      'Failed to grade open-ended questions. Attempt has been rendered invalid.',
    );
    expect(withRetryMock).toHaveBeenCalledTimes(4);
    expect(
      withRetryMock.mock.calls.map(
        (call) => (call[1] as { label?: string } | undefined)?.label,
      ),
    ).toEqual(
      expect.arrayContaining([
        'quizSubmit.rubricGrading.general-open-ended-objective',
        'quizSubmit.rubricGrading.short-answer',
        'quizSubmit.rubricGrading.code-explain-open-ended-objective',
        'quizSubmit.rubricGrading.code-output-predict-open-ended-objective',
      ]),
    );
    expect(gradeRubricMock).toHaveBeenCalledTimes(4);

    const attempt = await attemptRow(failureAttemptId);
    expect(attempt.status).toBe('needs-review');
    expect(attempt.score).toBe(0);
    expect(attempt.raw_score).toBe(0);
    expect(attempt.max_possible_score).toBe(0);
    expect(attempt.attempt_remarks).toBe(
      'Automated grading failed. Attempt needs manual review by the teacher.',
    );

    const rows = await rowsForAttempt(failureAttemptId);
    expect(rows).toHaveLength(6);

    const mc = rowFor(rows, mcId);
    expect(mc.points).toBe(3);
    expect(mc.grading_status).toBe('graded');

    // Graded siblings are NOT discarded (contrast with the old flow).
    const gen = rowFor(rows, genId);
    expect(gen.points).toBe(7.6);
    expect(gen.grading_status).toBe('graded');
    expect(gen.criteria_results).toEqual(outcomeFor(genId).criteriaResults);

    const explain = rowFor(rows, explainId);
    expect(explain.points).toBe(5);
    expect(explain.grading_status).toBe('graded');

    const output = rowFor(rows, outputId);
    expect(output.points).toBe(9);
    expect(output.grading_status).toBe('graded');

    const short = rowFor(rows, shortId);
    expect(short.points).toBeNull(); // never turned into 0
    expect(short.criteria_results).toBeNull();
    expect(short.grading_status).toBe('failed');
    expect(short.is_correct).toBe(false);
    expect(short.chosen_answer).toBe('extends');

    expect(summaryRemarksMock).not.toHaveBeenCalled();
  });

  it('200 — blank rubric answers are graded 0 without an AI call', async () => {
    const body = submitBody(blankAttemptId);
    body.answers[String(genId)] = '   ';
    body.answers[String(shortId)] = '';

    const res = await request(app)
      .patch('/api/student/quiz-submit')
      .set(authHeader(studentToken))
      .send(body);

    expect(res.status).toBe(200);

    // Only explain + output were sent to the grader.
    const gradedIds = gradeRubricMock.mock.calls.map(
      (call) => (call[0][0] as { id: number } | undefined)?.id,
    );
    expect(gradedIds).toEqual(
      expect.arrayContaining([explainId, outputId]),
    );
    expect(gradedIds).not.toContain(genId);
    expect(gradedIds).not.toContain(shortId);

    const rows = await rowsForAttempt(blankAttemptId);
    const gen = rowFor(rows, genId);
    expect(gen.points).toBe(0);
    expect(gen.grading_status).toBe('graded');
    expect(gen.is_correct).toBe(false);
    expect(gen.remarks).toBe('Blank answer');
    expect(gen.criteria_results).toEqual([
      { criterion_id: 'c1', name: 'Accuracy', weight: 60, level: 'unrelated', reason: 'Blank answer' },
      { criterion_id: 'c2', name: 'Reasoning', weight: 40, level: 'unrelated', reason: 'Blank answer' },
    ]);

    const short = rowFor(rows, shortId);
    expect(short.points).toBe(0);
    expect(short.criteria_results).toEqual([
      { criterion_id: 'c1', name: 'Correct answer', weight: 100, level: 'unrelated', reason: 'Blank answer' },
    ]);

    // MC 3 + explain 5 + output 9 = 17 of 45 → 37%
    const attempt = await attemptRow(blankAttemptId);
    expect(attempt.status).toBe('completed');
    expect(attempt.raw_score).toBe(17);
    expect(attempt.max_possible_score).toBe(45);
    expect(attempt.score).toBe(37);
  });

  it('409 — rejects a second submission of an already completed attempt', async () => {
    const firstRes = await request(app)
      .patch('/api/student/quiz-submit')
      .set(authHeader(studentToken))
      .send(submitBody(duplicateAttemptId));

    expect(firstRes.status).toBe(200);

    const duplicateRes = await request(app)
      .patch('/api/student/quiz-submit')
      .set(authHeader(studentToken))
      .send(submitBody(duplicateAttemptId));

    expect(duplicateRes.status).toBe(409);
    expect(duplicateRes.body).toEqual({
      success: false,
      message: 'Attempt is already completed or does not belong to you',
    });
    expect(await rowsForAttempt(duplicateAttemptId)).toHaveLength(6);
  });

  it('400 — rejects a body with missing required fields', async () => {
    const res = await request(app)
      .patch('/api/student/quiz-submit')
      .set(authHeader(studentToken))
      .send({ questions: [], answers: {} }); // no quiz.id, no attemptId

    expect(res.status).toBe(400);
    expect(res.body.success).toBe(false);
  });

  it('400 — rejects submission after the quiz deadline', async () => {
    const [liveQuiz] = await db
      .select()
      .from(quizzes_db)
      .where(eq(quizzes_db.id, seededQuizId));
    if (!liveQuiz) throw new Error('Seeded quiz not found');

    const originalDueDate = liveQuiz.due_date;
    await db
      .update(quizzes_db)
      .set({ due_date: new Date(Date.now() - 60_000) })
      .where(eq(quizzes_db.id, seededQuizId));

    try {
      const res = await request(app)
        .patch('/api/student/quiz-submit')
        .set(authHeader(studentToken))
        .send(submitBody(deadlineAttemptId));

      expect(res.status).toBe(400);
      expect(res.body.message).toBe('Quiz is past the deadline');
      expect(await rowsForAttempt(deadlineAttemptId)).toHaveLength(0);
    } finally {
      await db
        .update(quizzes_db)
        .set({ due_date: originalDueDate })
        .where(eq(quizzes_db.id, seededQuizId));
    }
  });

  it('400 — rejects questions that do not belong exactly to the quiz', async () => {
    const [foreignQuiz] = await db
      .insert(quizzes_db)
      .values({
        user_id: teacherId,
        quiz_title: 'foreign submission quiz',
        share_token: generateShareToken(),
        max_attempts: 1,
        status: 'published',
        due_date: new Date(Date.now() + 24 * 60 * 60 * 1000),
      })
      .returning();
    if (!foreignQuiz) throw new Error('Failed to seed foreign quiz');

    const [foreignQuestion] = await db
      .insert(questions_db)
      .values({
        quiz_id: foreignQuiz.id,
        question_text: 'Foreign question',
        question_type: 'multiple-choice',
        correct_answer: 'a',
        option_a: 'a',
        option_b: 'b',
        option_c: 'c',
        option_d: 'd',
        time_limit: 10,
      })
      .returning();
    if (!foreignQuestion) throw new Error('Failed to seed foreign question');

    try {
      const withForeignQuestion = submitBody(mismatchAttemptId);
      withForeignQuestion.questions.push({
        id: foreignQuestion.id,
        questionText: foreignQuestion.question_text,
        questionType: 'multiple-choice',
        correctAnswer: 'a',
        optionA: 'a',
        optionB: 'b',
        optionC: 'c',
        optionD: 'd',
        timeLimit: 10,
      });

      const extraRes = await request(app)
        .patch('/api/student/quiz-submit')
        .set(authHeader(studentToken))
        .send(withForeignQuestion);

      expect(extraRes.status).toBe(400);
      expect(extraRes.body.message).toBe(
        'Submitted questions do not belong to this quiz',
      );

      const withMissingQuestion = submitBody(mismatchAttemptId);
      withMissingQuestion.questions.pop();

      const missingRes = await request(app)
        .patch('/api/student/quiz-submit')
        .set(authHeader(studentToken))
        .send(withMissingQuestion);

      expect(missingRes.status).toBe(400);
      expect(missingRes.body.message).toBe(
        'Submitted questions do not belong to this quiz',
      );
      expect(await rowsForAttempt(mismatchAttemptId)).toHaveLength(0);
    } finally {
      await db.delete(quizzes_db).where(eq(quizzes_db.id, foreignQuiz.id));
    }
  });

  it('401 — rejects requests with no token', async () => {
    const res = await request(app)
      .patch('/api/student/quiz-submit')
      .send(submitBody(successAttemptId));

    expect(res.status).toBe(401);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// GET /api/quizzes/:quizId/attempts/:attemptId  (stored maxPoints per row)
// ─────────────────────────────────────────────────────────────────────────────

describe('GET /api/quizzes/:quizId/attempts/:attemptId', () => {
  // depends on the 200 test above having persisted the success attempt's rows
  it('200 — reports stored maxPoints per row', async () => {
    const res = await request(app)
      .get(`/api/quizzes/${seededQuizId}/attempts/${successAttemptId}`)
      .set(authHeader(teacherToken));

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.attemptRemarks).toBe(SUMMARY);
    expect(res.body.attemptStatus).toBe('completed');
    expect(res.body.questions).toHaveLength(6);

    const byId = (questionId: number) => {
      const q = res.body.questions.find(
        (row: { questionId: number }) => row.questionId === questionId,
      );
      if (!q) throw new Error(`detail response missing question ${questionId}`);
      return q as { maxPoints: number; points: number };
    };

    expect(byId(mcId).maxPoints).toBe(3);
    expect(byId(mcId).points).toBe(3);
    expect(byId(tfId).maxPoints).toBe(2);
    expect(byId(genId).maxPoints).toBe(10);
    expect(byId(genId).points).toBe(7.6);
    expect(byId(explainId).maxPoints).toBe(10);
    expect(byId(outputId).maxPoints).toBe(10);
    expect(byId(shortId).maxPoints).toBe(10);
    expect(byId(shortId).points).toBe(10);
  });

  // depends on the 500 test above having persisted the failure attempt's rows
  it('200 — failed row reports points:null, gradingStatus failed, live rubric, and null criteria', async () => {
    const res = await request(app)
      .get(`/api/quizzes/${seededQuizId}/attempts/${failureAttemptId}`)
      .set(authHeader(teacherToken));

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.attemptStatus).toBe('needs-review');

    const byId = (questionId: number) => {
      const q = res.body.questions.find(
        (row: { questionId: number }) => row.questionId === questionId,
      );
      if (!q) throw new Error(`detail response missing question ${questionId}`);
      return q as {
        maxPoints: number;
        points: number | null;
        gradingStatus: string;
        criteriaResults: unknown;
        rubric: unknown;
        [key: string]: unknown;
      };
    };

    const failed = byId(shortId);
    expect(failed.points).toBeNull(); // never coerced to 0
    expect(failed.maxPoints).toBe(10);
    expect(failed.gradingStatus).toBe('failed');
    expect(failed.criteriaResults).toBeNull();
    expect(failed.rubric).toEqual(SHORT_RUBRIC);

    // Graded siblings on the same needs-review attempt keep their points
    // and expose their stored criteria snapshot.
    const gen = byId(genId);
    expect(gen.points).toBe(7.6);
    expect(gen.gradingStatus).toBe('graded');
    expect(gen.criteriaResults).toEqual(outcomeFor(genId).criteriaResults);
    expect(gen.rubric).toEqual(GEN_RUBRIC);
    expect(byId(mcId).points).toBe(3);
    expect(byId(mcId).rubric).toBeNull();
  });
});
