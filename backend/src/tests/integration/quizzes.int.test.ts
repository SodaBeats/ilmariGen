// src/tests/integration/quizzes.test.ts
//
// Tests for:
//   POST   /api/quizzes                          — create quiz
//   GET    /api/quizzes                          — list teacher's quizzes
//   GET    /api/quizzes/questions?quizId=        — get questions in a quiz
//   PATCH  /api/quizzes/:id                      — update quiz metadata
//   POST   /api/student/quiz-access             — student accesses quiz by token
//   PATCH  /api/student/quiz-submit             — student submits quiz

import request from 'supertest';
import bcrypt from 'bcrypt';
import { eq, and, inArray } from 'drizzle-orm';
import { db, pool } from '../../db/db.js';
import app from '../../server.js';
import {
  attempt_answers_db,
  classes_db,
  questions_db,
  quiz_access_db,
  quizzes_db,
  quiz_attempts_db,
  users,
} from '../../db/schema.js';
import { APP_GRADING_DEFAULTS } from '../../utils/gradingDefaults.util.js';
import type { GradingDefaults } from '../../types/gradingType.js';
import {
  loginAs,
  authHeader,
  TEACHER_CREDS,
  STUDENT_CREDS,
  STUDENT2_CREDS,
  generateShareToken,
} from './setup/testHelpers.js';

// ── Shared state ─────────────────────────────────────────────────────────────
let teacherToken: string;
let teacherId: number;
let studentToken: string;
let studentId: number;
let student2Token: string;
let student2Id: number;

let seededQuestionId: number;
let metricsQuestionId: number;
let seededQuizId: number;
let metricsQuizId: number;
let metricsQuizUserId: number;
let seededQuizShareToken: string;
let metricsQuizShareToken: string;

// ── Helper: a future due date ─────────────────────────────────────────────────
const futureDueDate = () =>
  new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();

// ── Reusable grading defaults (app defaults with two customizations) ─────────
const buildGradingDefaults = (): GradingDefaults => {
  const defaults = JSON.parse(
    JSON.stringify(APP_GRADING_DEFAULTS),
  ) as GradingDefaults;
  defaults['multiple-choice'].max_points = 2;
  const shortAnswerCriteria = defaults['short-answer'].rubric;
  const firstCriterion = shortAnswerCriteria?.[0];
  if (firstCriterion) firstCriterion.name = 'Correct term';
  return defaults;
};

// ── Reusable quiz payload ─────────────────────────────────────────────────────
// questionIds gets filled in after seeding
const buildQuizPayload = (userId: number) => ({
  userId: userId,
  quizTitle: 'Integration Test Quiz',
  description: 'A quiz created by the integration test suite',
  maxAttempts: 6,
  dueDate: futureDueDate(),
  status: 'published',
  accessibility: 'anyone', // required by quizInputValidator
  shareToken: generateShareToken(), // 6-char unique token
  gradingDefaults: buildGradingDefaults(), // required on create (complete object)
});

// ─────────────────────────────────────────────────────────────────────────────
// Setup / Teardown
// ─────────────────────────────────────────────────────────────────────────────

beforeAll(async () => {
  // Log in as both roles
  const teacherResult = await loginAs(
    TEACHER_CREDS.email,
    TEACHER_CREDS.password,
  );
  teacherToken = teacherResult.accessToken;
  teacherId = teacherResult.userId;

  const studentResult = await loginAs(
    STUDENT_CREDS.email,
    STUDENT_CREDS.password,
  );
  studentToken = studentResult.accessToken;
  studentId = studentResult.userId;

  const student2Result = await loginAs(
    STUDENT2_CREDS.email,
    STUDENT2_CREDS.password,
  );
  student2Token = student2Result.accessToken;
  student2Id = student2Result.userId;

  // Seed a quiz + assign the question to it
  const shareToken = generateShareToken();

  const [quiz] = await db
    .insert(quizzes_db)
    .values({
      user_id: teacherId,
      quiz_title: 'Seeded Quiz',
      quiz_description: 'Used by GET/PATCH/access/submit tests',
      share_token: shareToken,
      max_attempts: 3,
      status: 'published',
      due_date: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
    })
    .returning();

  if (!quiz) {
    throw new Error('Failed to seed quiz');
  }

  seededQuizId = quiz.id;
  seededQuizShareToken = quiz.share_token;

  // Seed a question
  const [question] = await db
    .insert(questions_db)
    .values({
      quiz_id: seededQuizId,
      question_text: 'Which planet is closest to the Sun?',
      question_type: 'multiple_choice',
      correct_answer: 'A',
      option_a: 'Mercury',
      option_b: 'Venus',
      option_c: 'Earth',
      option_d: 'Mars',
      time_limit: 12,
    })
    .returning();

  if (!question) {
    throw new Error('Failed to seed question');
  }

  seededQuestionId = question.id;
});

afterAll(async () => {
  await db
    .delete(quiz_attempts_db)
    .where(eq(quiz_attempts_db.user_id, studentId));
  await db.delete(questions_db).where(eq(questions_db.quiz_id, seededQuizId));
  await db.delete(quizzes_db).where(eq(quizzes_db.id, seededQuizId));

  if (pool) await pool.end();
});

// ─────────────────────────────────────────────────────────────────────────────
// POST /api/quizzes  — create quiz
// ─────────────────────────────────────────────────────────────────────────────

describe('POST /api/quizzes', () => {
  it('201 — teacher creates a quiz successfully', async () => {
    const payload = buildQuizPayload(teacherId);

    const res = await request(app)
      .post('/api/quizzes')
      .set(authHeader(teacherToken))
      .send(payload);

    expect(res.status).toBe(201);
    expect(res.body.success).toBe(true);
    expect(res.body.quiz).toBeDefined();
    expect(res.body.quiz.gradingDefaults).toEqual(payload.gradingDefaults);
  });

  it('400 — rejects create without gradingDefaults', async () => {
    const { gradingDefaults: _omitted, ...payloadWithoutDefaults } =
      buildQuizPayload(teacherId);

    const res = await request(app)
      .post('/api/quizzes')
      .set(authHeader(teacherToken))
      .send(payloadWithoutDefaults);

    expect(res.status).toBe(400);
  });

  it('400 — rejects create with incomplete gradingDefaults (missing a type)', async () => {
    const gradingDefaults = buildGradingDefaults() as unknown as Record<
      string,
      unknown
    >;
    delete gradingDefaults['true-false'];

    const res = await request(app)
      .post('/api/quizzes')
      .set(authHeader(teacherToken))
      .send({ ...buildQuizPayload(teacherId), gradingDefaults });

    expect(res.status).toBe(400);
  });

  it('400 — rejects create with an unknown gradingDefaults type key', async () => {
    const gradingDefaults = {
      ...buildGradingDefaults(),
      'essay-question': { max_points: 1, rubric: null },
    };

    const res = await request(app)
      .post('/api/quizzes')
      .set(authHeader(teacherToken))
      .send({ ...buildQuizPayload(teacherId), gradingDefaults });

    expect(res.status).toBe(400);
  });

  it('400 — rejects create when a multiple-choice entry carries a rubric', async () => {
    const gradingDefaults = buildGradingDefaults();
    gradingDefaults['multiple-choice'] = {
      max_points: 1,
      rubric: [
        { id: 'c1', name: 'Any', description: 'Any answer.', weight: 100 },
      ],
    };

    const res = await request(app)
      .post('/api/quizzes')
      .set(authHeader(teacherToken))
      .send({ ...buildQuizPayload(teacherId), gradingDefaults });

    expect(res.status).toBe(400);
  });

  it('400 — rejects create when criterion weights do not total 100', async () => {
    const gradingDefaults = buildGradingDefaults();
    const criteria = gradingDefaults['short-answer'].rubric;
    const first = criteria?.[0];
    if (first) first.weight = 99;

    const res = await request(app)
      .post('/api/quizzes')
      .set(authHeader(teacherToken))
      .send({ ...buildQuizPayload(teacherId), gradingDefaults });

    expect(res.status).toBe(400);
  });

  it('400 — rejects quiz with no title', async () => {
    const payload = buildQuizPayload(teacherId);
    const { quizTitle, ...incompletePayload } = payload;

    const res = await request(app)
      .post('/api/quizzes')
      .set(authHeader(teacherToken))
      .send(incompletePayload);

    expect(res.status).toBe(400);
  });

  it('400 — rejects student trying to create a quiz', async () => {
    const payload = buildQuizPayload(studentId);

    const res = await request(app)
      .post('/api/quizzes')
      .set(authHeader(studentToken))
      .send(payload);

    expect(res.status).toBe(403);
    expect(res.body.message).toMatch(/Forbidden action/i);
  });

  it('401 — rejects unauthenticated request', async () => {
    const payload = buildQuizPayload(teacherId);

    const res = await request(app).post('/api/quizzes').send(payload);

    expect(res.status).toBe(401);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// GET /api/quizzes  — list teacher's quizzes
// ─────────────────────────────────────────────────────────────────────────────

describe('GET /api/quizzes', () => {
  it('200 — returns quizzes belonging to the teacher', async () => {
    const res = await request(app)
      .get('/api/quizzes')
      .set(authHeader(teacherToken));

    expect(res.status).toBe(200);
    // The list endpoint wraps rows: { success, userQuizzes, totalQuizzes }
    expect(res.body.success).toBe(true);
    expect(Array.isArray(res.body.userQuizzes)).toBe(true);
    expect(res.body.userQuizzes.length).toBeGreaterThan(0);
    expect(res.body.totalQuizzes).toBeGreaterThan(0);
  });

  it('200 — list rows include gradingDefaults for the owner', async () => {
    const payload = buildQuizPayload(teacherId);
    const createRes = await request(app)
      .post('/api/quizzes')
      .set(authHeader(teacherToken))
      .send(payload);
    expect(createRes.status).toBe(201);

    const res = await request(app)
      .get('/api/quizzes')
      .set(authHeader(teacherToken));

    expect(res.status).toBe(200);
    const created = res.body.userQuizzes.find(
      (q: { id: number }) => q.id === createRes.body.quiz.id,
    );
    expect(created?.gradingDefaults).toEqual(payload.gradingDefaults);
  });

  it('401 — rejects unauthenticated request', async () => {
    const res = await request(app).get('/api/quizzes');
    expect(res.status).toBe(401);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// GET /api/quizzes — search / status / access / sort filters
//
// Fixtures carry a unique `ZFilter` title prefix so every exact-set and
// exact-order assertion is scoped: other test files (and earlier describes
// in this one) leave their own quizzes behind for the same teacher.
// ─────────────────────────────────────────────────────────────────────────────

describe('GET /api/quizzes — filters', () => {
  const ALPHA = 'ZFilter Alpha';
  const BETA = 'ZFilter Beta';
  const GAMMA = 'ZFilter Gamma';
  const DELTA = 'ZFilter Delta';

  // Alpha alone; Beta+Delta share a timestamp to exercise the id tie-break.
  const CREATED = {
    alpha: new Date('2026-01-01T00:00:00.000Z'),
    tie: new Date('2026-01-02T00:00:00.000Z'),
    gamma: new Date('2026-01-03T00:00:00.000Z'),
  };

  let classAId: number;
  let classBId: number;
  let alphaId: number;
  let betaId: number;
  let gammaId: number;
  let deltaId: number;

  const seedQuiz = async (values: {
    quiz_title: string;
    quiz_description?: string;
    status: string;
    accessibility?: 'anyone' | 'restricted';
    created_at: Date;
  }) => {
    const [quiz] = await db
      .insert(quizzes_db)
      .values({
        user_id: teacherId,
        quiz_description: '',
        share_token: generateShareToken(),
        due_date: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
        ...values,
      })
      .returning({ id: quizzes_db.id });
    if (!quiz) throw new Error(`Failed to seed filter fixture ${values.quiz_title}`);
    return quiz.id;
  };

  const titlesOf = (res: request.Response) =>
    res.body.userQuizzes.map((q: { quizTitle: string }) => q.quizTitle);

  beforeAll(async () => {
    const [classA, classB] = await db
      .insert(classes_db)
      .values([
        {
          teacher_id: teacherId,
          class_name: 'ZFilter Class A',
          class_subject: 'Testing',
        },
        {
          teacher_id: teacherId,
          class_name: 'ZFilter Class B',
          class_subject: 'Testing',
        },
      ])
      .returning({ id: classes_db.id });
    if (!classA || !classB) throw new Error('Failed to seed filter classes');
    classAId = classA.id;
    classBId = classB.id;

    // published + restricted to class A; 'needleword' lives only in the
    // description, to prove search reads titles only.
    alphaId = await seedQuiz({
      quiz_title: ALPHA,
      quiz_description: 'needleword appears here and nowhere in any title',
      status: 'published',
      accessibility: 'restricted',
      created_at: CREATED.alpha,
    });
    betaId = await seedQuiz({
      quiz_title: BETA,
      status: 'draft',
      accessibility: 'restricted',
      created_at: CREATED.tie,
    });
    // open quiz: no quiz_access rows at all
    gammaId = await seedQuiz({
      quiz_title: GAMMA,
      status: 'published',
      accessibility: 'anyone',
      created_at: CREATED.gamma,
    });
    // restricted to BOTH classes, same timestamp as Beta (higher id)
    deltaId = await seedQuiz({
      quiz_title: DELTA,
      status: 'published',
      accessibility: 'restricted',
      created_at: CREATED.tie,
    });

    await db.insert(quiz_access_db).values([
      { quiz_id: alphaId, class_id: classAId },
      { quiz_id: betaId, class_id: classBId },
      { quiz_id: deltaId, class_id: classAId },
      { quiz_id: deltaId, class_id: classBId },
    ]);
  });

  afterAll(async () => {
    // quiz_access_db rows cascade off the quizzes; classes have no students.
    await db
      .delete(quizzes_db)
      .where(inArray(quizzes_db.id, [alphaId, betaId, gammaId, deltaId]));
    await db
      .delete(classes_db)
      .where(inArray(classes_db.id, [classAId, classBId]));
  });

  it('200 — no filter params returns the unfiltered list', async () => {
    const res = await request(app)
      .get('/api/quizzes')
      .set(authHeader(teacherToken));

    expect(res.status).toBe(200);
    // All four fixtures present with no search/status/access/sort applied…
    const titles = titlesOf(res);
    for (const title of [ALPHA, BETA, GAMMA, DELTA]) {
      expect(titles).toContain(title);
    }
    expect(res.body.totalQuizzes).toBeGreaterThanOrEqual(4);
  });

  it('200 — search matches titles only and is trimmed', async () => {
    // 'needleword' exists in Alpha's description but in no title
    const descOnly = await request(app)
      .get('/api/quizzes?search=needleword')
      .set(authHeader(teacherToken));
    expect(descOnly.status).toBe(200);
    expect(descOnly.body.userQuizzes).toEqual([]);
    expect(descOnly.body.totalQuizzes).toBe(0);

    const scoped = await request(app)
      .get('/api/quizzes?search=%20%20ZFilter%20%20')
      .set(authHeader(teacherToken));
    expect(scoped.status).toBe(200);
    expect(titlesOf(scoped).sort()).toEqual([ALPHA, BETA, GAMMA, DELTA].sort());
    expect(scoped.body.totalQuizzes).toBe(4);
  });

  it('200 — whitespace-only search behaves as no search', async () => {
    const unfiltered = await request(app)
      .get('/api/quizzes')
      .set(authHeader(teacherToken));
    const blank = await request(app)
      .get('/api/quizzes?search=%20%20%20')
      .set(authHeader(teacherToken));

    expect(blank.status).toBe(200);
    expect(blank.body.totalQuizzes).toBe(unfiltered.body.totalQuizzes);
  });

  it('200 — status filter narrows to published or draft', async () => {
    const published = await request(app)
      .get('/api/quizzes?search=ZFilter&status=published')
      .set(authHeader(teacherToken));
    expect(published.status).toBe(200);
    expect(titlesOf(published).sort()).toEqual([ALPHA, GAMMA, DELTA].sort());
    expect(published.body.totalQuizzes).toBe(3);

    const draft = await request(app)
      .get('/api/quizzes?search=ZFilter&status=draft')
      .set(authHeader(teacherToken));
    expect(draft.status).toBe(200);
    expect(titlesOf(draft)).toEqual([BETA]);
    expect(draft.body.totalQuizzes).toBe(1);
  });

  it('200 — access filter matches any selected class, restricted only', async () => {
    const onlyA = await request(app)
      .get(`/api/quizzes?search=ZFilter&access=${classAId}`)
      .set(authHeader(teacherToken));
    expect(onlyA.status).toBe(200);
    // Alpha (A) + Delta (A+B); Beta is B-only, Gamma is open
    expect(titlesOf(onlyA).sort()).toEqual([ALPHA, DELTA].sort());
    expect(onlyA.body.totalQuizzes).toBe(2);

    const onlyB = await request(app)
      .get(`/api/quizzes?search=ZFilter&access=${classBId}`)
      .set(authHeader(teacherToken));
    expect(onlyB.status).toBe(200);
    expect(titlesOf(onlyB).sort()).toEqual([BETA, DELTA].sort());
    expect(onlyB.body.totalQuizzes).toBe(2);

    // OR across both selected classes: every restricted quiz, still no open one
    const both = await request(app)
      .get(`/api/quizzes?search=ZFilter&access=${classAId},${classBId}`)
      .set(authHeader(teacherToken));
    expect(both.status).toBe(200);
    expect(titlesOf(both).sort()).toEqual([ALPHA, BETA, DELTA].sort());
    expect(both.body.totalQuizzes).toBe(3);
    expect(titlesOf(both)).not.toContain(GAMMA);
  });

  it('200 — access filter does not truncate the reported classIds', async () => {
    // Delta matches via class A, but its aggregated classIds must still list
    // BOTH allowed classes (the filter is an EXISTS, not a join).
    const res = await request(app)
      .get(`/api/quizzes?search=ZFilter&access=${classAId}`)
      .set(authHeader(teacherToken));

    const delta = res.body.userQuizzes.find(
      (q: { quizTitle: string }) => q.quizTitle === DELTA,
    );
    expect(delta).toBeDefined();
    expect([...delta.classIds].sort((a: number, b: number) => a - b)).toEqual(
      [classAId, classBId].sort((a, b) => a - b),
    );
  });

  it('200 — open quizzes are listed when no access filter is given', async () => {
    const res = await request(app)
      .get('/api/quizzes?search=ZFilter')
      .set(authHeader(teacherToken));

    expect(res.status).toBe(200);
    expect(titlesOf(res)).toContain(GAMMA);
    expect(res.body.totalQuizzes).toBe(4);
  });

  it('200 — sort orders by created_at with an id tie-break', async () => {
    const oldest = await request(app)
      .get('/api/quizzes?search=ZFilter&sort=oldest')
      .set(authHeader(teacherToken));
    expect(oldest.status).toBe(200);
    // created_at asc; Beta/Delta tie → lower id first
    expect(titlesOf(oldest)).toEqual([ALPHA, BETA, DELTA, GAMMA]);

    const newest = await request(app)
      .get('/api/quizzes?search=ZFilter&sort=newest')
      .set(authHeader(teacherToken));
    expect(newest.status).toBe(200);
    // created_at desc; Beta/Delta tie → higher id first
    expect(titlesOf(newest)).toEqual([GAMMA, DELTA, BETA, ALPHA]);

    // default = newest
    const unsorted = await request(app)
      .get('/api/quizzes?search=ZFilter')
      .set(authHeader(teacherToken));
    expect(titlesOf(unsorted)).toEqual(titlesOf(newest));
  });

  it('200 — combined filters all apply at once', async () => {
    const res = await request(app)
      .get(
        `/api/quizzes?search=ZFilter&status=published&access=${classAId}&sort=oldest`,
      )
      .set(authHeader(teacherToken));

    expect(res.status).toBe(200);
    // published ∩ has class A ∩ oldest → Alpha then Delta (created_at order)
    expect(titlesOf(res)).toEqual([ALPHA, DELTA]);
    expect(res.body.totalQuizzes).toBe(2);
  });

  it('400 — rejects invalid filter values', async () => {
    const badQueries = [
      'status=archived',
      'status=',
      'sort=ascending',
      'sort=',
      'access=abc',
      'access=1.5',
      'access=-1',
      'access=1,,2',
      'access=1&access=2', // repeated param arrives as an array
    ];

    for (const qs of badQueries) {
      const res = await request(app)
        .get(`/api/quizzes?${qs}`)
        .set(authHeader(teacherToken));
      expect(res.status).toBe(400);
      expect(res.body.success).toBe(false);
    }
  });

  it('200 — an empty access param is treated as absent', async () => {
    const unfiltered = await request(app)
      .get('/api/quizzes?search=ZFilter')
      .set(authHeader(teacherToken));
    const emptyAccess = await request(app)
      .get('/api/quizzes?search=ZFilter&access=')
      .set(authHeader(teacherToken));

    expect(emptyAccess.status).toBe(200);
    expect(titlesOf(emptyAccess)).toEqual(titlesOf(unfiltered));
    expect(emptyAccess.body.totalQuizzes).toBe(unfiltered.body.totalQuizzes);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// GET /api/quizzes/questions?quizId=  — questions assigned to a quiz
// ─────────────────────────────────────────────────────────────────────────────

describe('GET /api/quizzes/questions', () => {
  it('200 — returns questions for a valid quiz', async () => {
    const res = await request(app)
      .get(`/api/quizzes/questions?quizId=${seededQuizId}`)
      .set(authHeader(teacherToken));

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(Array.isArray(res.body.questionList)).toBe(true);
    expect(res.body.questionList.length).toBeGreaterThan(0);
    const seeded = res.body.questionList.find(
      (q: { id: number }) => q.id === seededQuestionId,
    );
    expect(seeded).toEqual(
      expect.objectContaining({
        id: seededQuestionId,
        maxPoints: 1,
        rubric: null,
      }),
    );
  });

  it('400 — returns 400 when quizId is missing', async () => {
    const res = await request(app)
      .get('/api/quizzes/questions')
      .set(authHeader(teacherToken));

    expect(res.status).toBe(400);
  });

  it('401 — rejects unauthenticated request', async () => {
    const res = await request(app).get(
      `/api/quizzes/questions?quizId=${seededQuizId}`,
    );
    expect(res.status).toBe(401);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// GET /api/quizzes/:quizId/metrics
// — get quiz metrics [total takers, quiz average, highest score, highest scorer, lowest score]
// ─────────────────────────────────────────────────────────────────────────────

describe('GET api/quizzes/:quizId/metrics', () => {
  beforeAll(async () => {
    // Seed a quiz + assign the question to it
    const shareToken = generateShareToken();
    const [metricsQuiz] = await db
      .insert(quizzes_db)
      .values({
        user_id: teacherId,
        quiz_title: 'Metrics Quiz',
        quiz_description: 'Used by GET api/quizzes/quizId/metrics',
        share_token: shareToken,
        max_attempts: 3,
        status: 'published',
        due_date: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
      })
      .returning();

    if (!metricsQuiz) {
      throw new Error('Failed to seed quiz');
    }

    metricsQuizId = metricsQuiz.id;
    metricsQuizUserId = metricsQuiz.user_id;
    metricsQuizShareToken = metricsQuiz.share_token;

    // seed an attempt
    const [seedAttempt] = await db
      .insert(quiz_attempts_db)
      .values({
        quiz_id: metricsQuizId,
        user_id: studentId,
        score: 88,
        status: 'completed',
        raw_score: 22,
        max_possible_score: 25,
      })
      .returning();

    if (!seedAttempt) {
      throw new Error(
        'Failed to seed attempt at [GET /api/quizzes/:quizId/metrics]',
      );
    }
  });

  afterAll(async () => {
    await db
      .delete(quiz_attempts_db)
      .where(
        and(
          eq(quiz_attempts_db.quiz_id, metricsQuizId),
          eq(quiz_attempts_db.user_id, studentId),
        ),
      );
    await db
      .delete(questions_db)
      .where(eq(questions_db.quiz_id, metricsQuizId));
    await db.delete(quizzes_db).where(eq(quizzes_db.id, metricsQuizId));
  });

  it('200 - returns metrics for valid role', async () => {
    // Now get metrics with proper role and even with 0 score/average
    const res = await request(app)
      .get(`/api/quizzes/${metricsQuizId}/metrics`)
      .set(authHeader(teacherToken));

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.totalTakers).toBe(1);
    expect(res.body.quizAverage).toBeDefined();
    expect(res.body.highestScore).toBeDefined();
    expect(res.body.highestScorer).toBeDefined();
    expect(res.body.lowestScore).toBeDefined();
  });

  it('403 - Rejects unauthorized request (student)', async () => {
    const res = await request(app)
      .get(`/api/quizzes/${metricsQuizId}/metrics`)
      .set(authHeader(studentToken));

    expect(res.status).toBe(403);
    expect(res.body.message).toMatch(/Forbidden action/i);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// GET /api/quizzes/:quizId/students
// — get student ranking
// ─────────────────────────────────────────────────────────────────────────────

describe('GET /api/quizzes/:quizId/students', () => {
  beforeAll(async () => {
    // Seed a quiz + assign the question to it
    const shareToken = generateShareToken();

    const [metricsQuiz] = await db
      .insert(quizzes_db)
      .values({
        user_id: teacherId,
        quiz_title: 'Metrics Quiz',
        quiz_description: 'Used by GET api/quizzes/quizId/metrics',
        share_token: shareToken,
        max_attempts: 3,
        status: 'published',
        due_date: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
      })
      .returning();

    if (!metricsQuiz) {
      throw new Error('Failed to seed quiz');
    }

    metricsQuizId = metricsQuiz.id;
    metricsQuizUserId = metricsQuiz.user_id;
    metricsQuizShareToken = metricsQuiz.share_token;

    // seed two attempts
    const attempts = [
      {
        quiz_id: metricsQuizId,
        user_id: studentId,
        score: 88,
        status: 'completed',
        raw_score: 22,
        max_possible_score: 25,
      },
      {
        quiz_id: metricsQuizId,
        user_id: student2Id,
        score: 100,
        status: 'completed',
        raw_score: 25,
        max_possible_score: 25,
      },
    ];
    const seededAttempts = await db
      .insert(quiz_attempts_db)
      .values(attempts)
      .returning();
    if (
      !seededAttempts ||
      !Array.isArray(seededAttempts) ||
      seededAttempts.length < 1
    ) {
      throw new Error(
        'Failed to seed attempts at [GET /api/quizzes/:quizId/students]',
      );
    }
  });

  afterAll(async () => {
    await db
      .delete(quiz_attempts_db)
      .where(eq(quiz_attempts_db.quiz_id, metricsQuizId));
    await db
      .delete(questions_db)
      .where(eq(questions_db.quiz_id, metricsQuizId));
    await db.delete(quizzes_db).where(eq(quizzes_db.id, metricsQuizId));
  });

  it('200 - returns ranking for valid role', async () => {
    const res = await request(app)
      .get(`/api/quizzes/${metricsQuizId}/students`)
      .set(authHeader(teacherToken));

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data).toBeDefined();
    expect(res.body.data).toBeInstanceOf(Array);
    expect(res.body.data[0]).toHaveProperty('id');
    expect(res.body.data.length).toBe(2);
  });

  it('403 - Rejects unauthorized request', async () => {
    const res = await request(app)
      .get(`/api/quizzes/${metricsQuizId}/students`)
      .set(authHeader(studentToken));

    expect(res.status).toBe(403);
    expect(res.body.message).toMatch(/Forbidden action/i);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// GET /api/quizzes/:quizId/questions — question correction rate
// GET /api/quizzes/:quizId/score     — best attempt per user
// — pending/failed rows excluded; completed rows still count
// ─────────────────────────────────────────────────────────────────────────────

describe('GET /api/quizzes/:quizId/score + /questions (analytics exclusion)', () => {
  let analyticsQuizId: number;
  let analyticsQuestionId: number;
  let pendingOnlyStudentId: number;
  let studentCompletedAttemptId: number;
  let student2CompletedAttemptId: number;
  let excludedAttemptIds: number[];

  beforeAll(async () => {
    // A third student whose only attempts are a still-grading (pending)
    // one and a needs-review (failed) one — no completed attempt, no
    // graded answers. Both analytics endpoints must ignore them entirely.
    const pendingEmail = `analytics-pending-${Date.now()}@test.com`;
    const passwordHash = await bcrypt.hash('AnalyticsPass1!', 1);
    const [pendingOnlyStudent] = await db
      .insert(users)
      .values({
        first_name: 'Pending',
        last_name: 'Only',
        email: pendingEmail,
        password_hash: passwordHash,
        role: 'student',
      })
      .returning({ id: users.id });
    if (!pendingOnlyStudent) throw new Error('Failed to seed pending-only student');
    pendingOnlyStudentId = pendingOnlyStudent.id;

    const [analyticsQuiz] = await db
      .insert(quizzes_db)
      .values({
        user_id: teacherId,
        quiz_title: 'Analytics Exclusion Quiz',
        quiz_description: 'Pending/failed rows must not distort analytics',
        share_token: generateShareToken(),
        max_attempts: 5,
        status: 'published',
        due_date: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
      })
      .returning();
    if (!analyticsQuiz) throw new Error('Failed to seed analytics quiz');
    analyticsQuizId = analyticsQuiz.id;

    const [question] = await db
      .insert(questions_db)
      .values({
        quiz_id: analyticsQuizId,
        question_text: 'Analytics probe?',
        question_type: 'multiple-choice',
        correct_answer: 'a',
        option_a: 'a',
        option_b: 'b',
        option_c: 'c',
        option_d: 'd',
        time_limit: 20,
      })
      .returning();
    if (!question) throw new Error('Failed to seed analytics question');
    analyticsQuestionId = question.id;

    const attempts = await db
      .insert(quiz_attempts_db)
      .values([
        // student: completed (80) + a still-grading attempt (score 0)
        {
          quiz_id: analyticsQuizId,
          user_id: studentId,
          status: 'completed',
          score: 80,
          raw_score: 8,
          max_possible_score: 10,
        },
        {
          quiz_id: analyticsQuizId,
          user_id: studentId,
          status: 'grading',
          score: 0,
        },
        // student2: completed (50) only, graded-but-wrong answer
        {
          quiz_id: analyticsQuizId,
          user_id: student2Id,
          status: 'completed',
          score: 50,
          raw_score: 5,
          max_possible_score: 10,
        },
        // pending-only student: grading + needs-review, never completed
        {
          quiz_id: analyticsQuizId,
          user_id: pendingOnlyStudentId,
          status: 'grading',
          score: 0,
        },
        {
          quiz_id: analyticsQuizId,
          user_id: pendingOnlyStudentId,
          status: 'needs-review',
          score: 0,
          attempt_remarks:
            'Automated grading failed. Attempt needs manual review by the teacher.',
        },
      ])
      .returning();
    if (
      !attempts[0] ||
      !attempts[1] ||
      !attempts[2] ||
      !attempts[3] ||
      !attempts[4]
    ) {
      throw new Error('Failed to seed analytics attempts');
    }
    studentCompletedAttemptId = attempts[0].id;
    student2CompletedAttemptId = attempts[2].id;
    excludedAttemptIds = [attempts[1].id, attempts[3].id, attempts[4].id];

    await db.insert(attempt_answers_db).values([
      {
        quiz_id: analyticsQuizId,
        attempt_id: attempts[0].id,
        user_id: studentId,
        question_id: analyticsQuestionId,
        chosen_answer: 'a',
        correct_answer: 'a',
        is_correct: true,
        points: 8,
        grading_status: 'graded',
      },
      {
        quiz_id: analyticsQuizId,
        attempt_id: attempts[1].id,
        user_id: studentId,
        question_id: analyticsQuestionId,
        chosen_answer: 'b',
        correct_answer: 'a',
        is_correct: false,
        points: null,
        grading_status: 'pending',
      },
      {
        quiz_id: analyticsQuizId,
        attempt_id: attempts[2].id,
        user_id: student2Id,
        question_id: analyticsQuestionId,
        chosen_answer: 'b',
        correct_answer: 'a',
        is_correct: false,
        points: 0,
        grading_status: 'graded',
      },
      {
        quiz_id: analyticsQuizId,
        attempt_id: attempts[3].id,
        user_id: pendingOnlyStudentId,
        question_id: analyticsQuestionId,
        chosen_answer: 'b',
        correct_answer: 'a',
        is_correct: false,
        points: null,
        grading_status: 'pending',
      },
      {
        quiz_id: analyticsQuizId,
        attempt_id: attempts[4].id,
        user_id: pendingOnlyStudentId,
        question_id: analyticsQuestionId,
        chosen_answer: 'b',
        correct_answer: 'a',
        is_correct: false,
        points: null,
        grading_status: 'failed',
      },
    ]);
  });

  afterAll(async () => {
    await db
      .delete(attempt_answers_db)
      .where(eq(attempt_answers_db.quiz_id, analyticsQuizId));
    await db
      .delete(quiz_attempts_db)
      .where(eq(quiz_attempts_db.quiz_id, analyticsQuizId));
    await db
      .delete(questions_db)
      .where(eq(questions_db.quiz_id, analyticsQuizId));
    await db.delete(quizzes_db).where(eq(quizzes_db.id, analyticsQuizId));
    await db.delete(users).where(eq(users.id, pendingOnlyStudentId));
  });

  it('200 — /score ranks only completed attempts; pending/failed users are absent', async () => {
    const res = await request(app)
      .get(`/api/quizzes/${analyticsQuizId}/score`)
      .set(authHeader(teacherToken));

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);

    const rows = res.body.data as Array<{
      id: number;
      userId: number;
      score: number;
    }>;
    expect(rows).toHaveLength(2);

    const byUserId = (userId: number) =>
      rows.find((row) => row.userId === userId);

    // Completed rows still count, and are each user's best.
    expect(byUserId(studentId)).toMatchObject({
      id: studentCompletedAttemptId,
      score: 80,
    });
    expect(byUserId(student2Id)).toMatchObject({
      id: student2CompletedAttemptId,
      score: 50,
    });
    // The pending-only student never ranks (pre-fix: score-0 best row).
    expect(byUserId(pendingOnlyStudentId)).toBeUndefined();
    for (const excludedId of excludedAttemptIds) {
      expect(rows.map((row) => row.id)).not.toContain(excludedId);
    }
  });

  it('200 — /questions counts graded answers only (pending/failed excluded from rate and denominator)', async () => {
    const res = await request(app)
      .get(`/api/quizzes/${analyticsQuizId}/questions`)
      .set(authHeader(teacherToken));

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);

    const rows = res.body.data as Array<{
      questionId: number;
      questionText: string;
      totalStudents: unknown;
      gotRight: unknown;
      successRate: unknown;
    }>;
    expect(rows).toHaveLength(1);

    const row = rows.find((r) => r.questionId === analyticsQuestionId);
    if (!row) throw new Error('correction-rate response missing analytics question');
    expect(row.questionText).toBe('Analytics probe?');
    // Denominator: student (graded) + student2 (graded) = 2. The grading
    // student's pending answer and the pending-only student's pending +
    // failed answers count for nobody (pre-fix: 3 students, 0 right, 0%).
    expect(Number(row.totalStudents)).toBe(2);
    expect(Number(row.gotRight)).toBe(1);
    expect(Number(row.successRate)).toBe(50);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// PATCH /api/quizzes/:id  — update quiz metadata
// ─────────────────────────────────────────────────────────────────────────────

describe('PATCH /api/quizzes/:id', () => {
  it('200 — updates quiz metadata successfully', async () => {
    const res = await request(app)
      .patch(`/api/quizzes/${seededQuizId}`)
      .set(authHeader(teacherToken))
      .send({
        quizTitle: 'Updated Quiz Title',
        description: 'Updated description',
        maxAttempts: 2,
        dueDate: futureDueDate(),
        status: 'published',
        accessibility: 'anyone', // required by quizInputValidator
        shareToken: seededQuizShareToken,
      });

    expect(res.status).toBe(200);
    // The patch route answers { success: true } — no updatedQuiz payload.
    expect(res.body.success).toBe(true);
  });

  it('200 — status-only update succeeds when the quiz has attempts', async () => {
    await db.insert(quiz_attempts_db).values({
      quiz_id: seededQuizId,
      user_id: studentId,
      status: 'completed',
    });

    try {
      const statusRes = await request(app)
        .patch(`/api/quizzes/${seededQuizId}`)
        .set(authHeader(teacherToken))
        .send({ status: 'draft' });

      expect(statusRes.status).toBe(200);
      expect(statusRes.body.success).toBe(true);

      const [updated] = await db
        .select({ status: quizzes_db.status })
        .from(quizzes_db)
        .where(eq(quizzes_db.id, seededQuizId));
      expect(updated?.status).toBe('draft');

      const fullRes = await request(app)
        .patch(`/api/quizzes/${seededQuizId}`)
        .set(authHeader(teacherToken))
        .send({
          quizTitle: 'Must Remain Locked',
          description: 'Attempted quizzes reject full updates',
          maxAttempts: 2,
          dueDate: futureDueDate(),
          status: 'published',
          accessibility: 'anyone',
          shareToken: seededQuizShareToken,
        });

      expect(fullRes.status).toBe(409);
    } finally {
      await db
        .delete(quiz_attempts_db)
        .where(
          and(
            eq(quiz_attempts_db.quiz_id, seededQuizId),
            eq(quiz_attempts_db.user_id, studentId),
          ),
        );
      await db
        .update(quizzes_db)
        .set({ status: 'published' })
        .where(eq(quizzes_db.id, seededQuizId));
    }
  });

  const fullPatchPayload = (extra: Record<string, unknown> = {}) => ({
    quizTitle: 'Updated Quiz Title',
    description: 'Updated description',
    maxAttempts: 2,
    dueDate: futureDueDate(),
    status: 'published',
    accessibility: 'anyone',
    shareToken: seededQuizShareToken,
    ...extra,
  });

  const readStoredGradingDefaults = async (quizId: number) => {
    const [row] = await db
      .select({ grading_defaults: quizzes_db.grading_defaults })
      .from(quizzes_db)
      .where(eq(quizzes_db.id, quizId));
    return row?.grading_defaults;
  };

  it('200 — present gradingDefaults replaces the stored object', async () => {
    const gradingDefaults = buildGradingDefaults();
    gradingDefaults['multiple-choice'].max_points = 7;

    const res = await request(app)
      .patch(`/api/quizzes/${seededQuizId}`)
      .set(authHeader(teacherToken))
      .send(fullPatchPayload({ gradingDefaults }));

    expect(res.status).toBe(200);
    expect(await readStoredGradingDefaults(seededQuizId)).toEqual(
      gradingDefaults,
    );
  });

  it('200 — absent gradingDefaults leaves the stored object unchanged', async () => {
    const knownDefaults = buildGradingDefaults();
    await db
      .update(quizzes_db)
      .set({ grading_defaults: knownDefaults })
      .where(eq(quizzes_db.id, seededQuizId));

    const res = await request(app)
      .patch(`/api/quizzes/${seededQuizId}`)
      .set(authHeader(teacherToken))
      .send(fullPatchPayload());

    expect(res.status).toBe(200);
    expect(await readStoredGradingDefaults(seededQuizId)).toEqual(
      knownDefaults,
    );
  });

  it('400 — present-but-invalid gradingDefaults is rejected and not stored', async () => {
    const knownDefaults = buildGradingDefaults();
    await db
      .update(quizzes_db)
      .set({ grading_defaults: knownDefaults })
      .where(eq(quizzes_db.id, seededQuizId));

    const invalidDefaults = buildGradingDefaults();
    const first = invalidDefaults['short-answer'].rubric?.[0];
    if (first) first.weight = 99;

    const res = await request(app)
      .patch(`/api/quizzes/${seededQuizId}`)
      .set(authHeader(teacherToken))
      .send(fullPatchPayload({ gradingDefaults: invalidDefaults }));

    expect(res.status).toBe(400);
    expect(await readStoredGradingDefaults(seededQuizId)).toEqual(
      knownDefaults,
    );
  });

  it('404 — rejects gradingDefaults updates from a non-owner teacher', async () => {
    const suffix = Date.now();
    const email = `other-teacher-${suffix}@test.com`;
    const passwordHash = await bcrypt.hash('OtherTeacherPass1!', 1);
    const [otherTeacher] = await db
      .insert(users)
      .values({
        first_name: 'Other',
        last_name: 'Teacher',
        email,
        password_hash: passwordHash,
        role: 'teacher',
        is_verified: true,
      })
      .returning({ id: users.id });
    if (!otherTeacher) throw new Error('Failed to seed other teacher');

    try {
      const login = await loginAs(email, 'OtherTeacherPass1!');
      const res = await request(app)
        .patch(`/api/quizzes/${seededQuizId}`)
        .set(authHeader(login.accessToken))
        .send(fullPatchPayload({ gradingDefaults: buildGradingDefaults() }));

      expect(res.status).toBe(404);
    } finally {
      await db.delete(users).where(eq(users.id, otherTeacher.id));
    }
  });

  it('409 — locked quiz rejects a gradingDefaults update; status-only still works', async () => {
    const knownDefaults = buildGradingDefaults();
    const [lockedQuiz] = await db
      .insert(quizzes_db)
      .values({
        user_id: teacherId,
        quiz_title: 'Locked Grading Quiz',
        share_token: generateShareToken(),
        max_attempts: 3,
        status: 'published',
        due_date: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
        grading_defaults: knownDefaults,
      })
      .returning();
    if (!lockedQuiz) throw new Error('Failed to seed locked quiz');
    await db.insert(quiz_attempts_db).values({
      quiz_id: lockedQuiz.id,
      user_id: studentId,
      status: 'completed',
    });

    try {
      const changedDefaults = buildGradingDefaults();
      changedDefaults['multiple-choice'].max_points = 9;

      const res = await request(app)
        .patch(`/api/quizzes/${lockedQuiz.id}`)
        .set(authHeader(teacherToken))
        .send({
          quizTitle: 'Must Remain Locked',
          description: 'Locked quizzes reject full updates',
          maxAttempts: 2,
          dueDate: futureDueDate(),
          status: 'published',
          accessibility: 'anyone',
          shareToken: lockedQuiz.share_token,
          gradingDefaults: changedDefaults,
        });

      expect(res.status).toBe(409);
      expect(await readStoredGradingDefaults(lockedQuiz.id)).toEqual(
        knownDefaults,
      );

      const statusRes = await request(app)
        .patch(`/api/quizzes/${lockedQuiz.id}`)
        .set(authHeader(teacherToken))
        .send({ status: 'draft' });
      expect(statusRes.status).toBe(200);
    } finally {
      await db.delete(quizzes_db).where(eq(quizzes_db.id, lockedQuiz.id));
    }
  });

  it('401 — rejects unauthenticated request', async () => {
    const res = await request(app)
      .patch(`/api/quizzes/${seededQuizId}`)
      .send({ quizTitle: 'Hacked Title' });

    expect(res.status).toBe(401);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// POST /api/student/quiz-access  — student accesses a quiz by share token
// ─────────────────────────────────────────────────────────────────────────────

describe('POST /api/student/quiz-access', () => {
  it('200 — student can access a valid published quiz', async () => {
    const res = await request(app)
      .post('/api/student/quiz-access')
      .set(authHeader(studentToken))
      .send({ token: seededQuizShareToken });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.shareToken).toBeDefined();
    expect(res.body.maxAttempts).toBeDefined();
    expect(res.body.totalAttempts).toBeDefined();
    expect(res.body.attemptId).toBeDefined();
  });

  it('404 — returns 404 for a non-existent token', async () => {
    const res = await request(app)
      .post('/api/student/quiz-access')
      .set(authHeader(studentToken))
      .send({ token: 'doesnotexist' });

    expect(res.status).toBe(404);
  });

  it('401 — rejects unauthenticated request', async () => {
    const res = await request(app)
      .post('/api/student/quiz-access')
      .send({ token: seededQuizShareToken });

    expect(res.status).toBe(401);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// GET /api/student/quiz-access/:quizToken
// ─────────────────────────────────────────────────────────────────────────────

describe('GET /api/student/quiz-access/:quizToken', () => {
  it('404 — does not expose a draft quiz', async () => {
    const [draft] = await db
      .insert(quizzes_db)
      .values({
        user_id: teacherId,
        quiz_title: 'Draft Access Quiz',
        share_token: generateShareToken(),
        status: 'draft',
        due_date: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
      })
      .returning();
    if (!draft) throw new Error('Failed to seed draft quiz');

    try {
      const res = await request(app)
        .get(`/api/student/quiz-access/${draft.share_token}`)
        .set(authHeader(studentToken));

      expect(res.status).toBe(404);
    } finally {
      await db.delete(quizzes_db).where(eq(quizzes_db.id, draft.id));
    }
  });

  it('403 — does not expose a restricted quiz to an unassigned student', async () => {
    const [restrictedQuiz] = await db
      .insert(quizzes_db)
      .values({
        user_id: teacherId,
        quiz_title: 'Restricted Access Quiz',
        share_token: generateShareToken(),
        status: 'published',
        accessibility: 'restricted',
        due_date: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
      })
      .returning();
    if (!restrictedQuiz) throw new Error('Failed to seed restricted quiz');
    const [restrictedClass] = await db
      .insert(classes_db)
      .values({
        teacher_id: teacherId,
        class_name: 'Restricted Integration Class',
        class_subject: 'Testing',
      })
      .returning();
    if (!restrictedClass) throw new Error('Failed to seed restricted class');
    await db.insert(quiz_access_db).values({
      quiz_id: restrictedQuiz.id,
      class_id: restrictedClass.id,
    });

    try {
      const res = await request(app)
        .get(`/api/student/quiz-access/${restrictedQuiz.share_token}`)
        .set(authHeader(studentToken));

      expect(res.status).toBe(403);
    } finally {
      await db.delete(quizzes_db).where(eq(quizzes_db.id, restrictedQuiz.id));
      await db.delete(classes_db).where(eq(classes_db.id, restrictedClass.id));
    }
  });

  it('200 — student quiz payload does not expose gradingDefaults, rubric, or model answer', async () => {
    const [quizWithDefaults] = await db
      .insert(quizzes_db)
      .values({
        user_id: teacherId,
        quiz_title: 'Defaults Exposure Quiz',
        share_token: generateShareToken(),
        max_attempts: 3,
        status: 'published',
        due_date: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
        grading_defaults: buildGradingDefaults(),
      })
      .returning();
    if (!quizWithDefaults)
      throw new Error('Failed to seed quiz with grading defaults');
    await db.insert(questions_db).values({
      quiz_id: quizWithDefaults.id,
      question_text: 'Exposure probe question?',
      question_type: 'short-answer',
      correct_answer: 'Secret model answer: a closure bundles its scope.',
      time_limit: 12,
      max_points: 4,
      rubric: [
        {
          id: 'c1',
          name: 'Secret criterion',
          description: 'Secret rubric description.',
          weight: 100,
        },
      ],
    });

    try {
      const res = await request(app)
        .get(`/api/student/quiz-access/${quizWithDefaults.share_token}`)
        .set(authHeader(studentToken));

      expect(res.status).toBe(200);
      expect(res.body.quiz).not.toHaveProperty('gradingDefaults');
      expect(JSON.stringify(res.body)).not.toContain('grading_defaults');
      expect(JSON.stringify(res.body)).not.toContain('Correct term');
      expect(res.body.questions).toHaveLength(1);
      expect(res.body.questions[0]).not.toHaveProperty('rubric');
      expect(res.body.questions[0]).not.toHaveProperty('correctAnswer');
      expect(JSON.stringify(res.body)).not.toContain('Secret model answer');
      expect(res.body.questions[0].maxPoints).toBe(4);
      expect(JSON.stringify(res.body)).not.toContain('Secret criterion');
      expect(JSON.stringify(res.body)).not.toContain(
        'Secret rubric description',
      );
    } finally {
      await db
        .delete(quizzes_db)
        .where(eq(quizzes_db.id, quizWithDefaults.id));
    }
  });

  it('400 — rejects a student who has reached the attempt limit', async () => {
    const [limitedQuiz] = await db
      .insert(quizzes_db)
      .values({
        user_id: teacherId,
        quiz_title: 'Limited Access Quiz',
        share_token: generateShareToken(),
        max_attempts: 1,
        status: 'published',
        due_date: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
      })
      .returning();
    if (!limitedQuiz) throw new Error('Failed to seed limited quiz');
    await db.insert(quiz_attempts_db).values({
      quiz_id: limitedQuiz.id,
      user_id: studentId,
      status: 'completed',
    });

    try {
      const res = await request(app)
        .get(`/api/student/quiz-access/${limitedQuiz.share_token}`)
        .set(authHeader(studentToken));

      expect(res.status).toBe(400);
      expect(res.body.message).toBe('You have used all attempts for this quiz');
    } finally {
      await db.delete(quizzes_db).where(eq(quizzes_db.id, limitedQuiz.id));
    }
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// PATCH /api/student/quiz-submit  — student submits a quiz attempt
// ─────────────────────────────────────────────────────────────────────────────

describe('PATCH /api/student/quiz-submit', () => {
  it('200 — successfully submits a quiz attempt', async () => {
    // First access the quiz to create an attempt
    const accessRes = await request(app)
      .post('/api/student/quiz-access')
      .set(authHeader(studentToken))
      .send({ token: seededQuizShareToken });

    expect(accessRes.status).toBe(200);

    //access quiz to get questions
    const quizRes = await request(app)
      .get(`/api/student/quiz-access/${seededQuizShareToken}`)
      .set(authHeader(studentToken));

    const { quiz, questions, attemptId, attemptStart } = quizRes.body;

    expect(quizRes.status).toBe(200);
    expect(quiz).toBeDefined();
    expect(questions).toBeDefined();
    expect(attemptStart).toBeDefined();
    expect(attemptId).toBeDefined();

    // Build an answers object: { [questionId]: selectedAnswer }
    const answers: Record<string, string> = {};
    for (const q of questions) {
      answers[q.id] = q.optionA; // just pick option A for every question
    }

    const res = await request(app)
      .patch('/api/student/quiz-submit')
      .set(authHeader(studentToken))
      .send({ quiz, questions, answers, attemptId });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.message).toMatch(/attempt received/i);
  });

  it('401 — rejects unauthenticated request', async () => {
    const res = await request(app)
      .patch('/api/student/quiz-submit')
      .send({ quiz: {}, questions: [], answers: {}, attemptId: 1 });

    expect(res.status).toBe(401);
  });
});
