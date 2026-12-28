// src/tests/integration/questions.int.test.ts
//
// Tests for:
//   POST   /api/questions
//   POST   /api/questions/generate
//   GET    /api/questions?quizId=
//   PATCH  /api/questions/:id
//   DELETE /api/questions/:id
//
// Hermetic by design: chatCompletion (the LLM call behind /generate) is
// replaced with jest.unstable_mockModule, so no AI API calls are made. ESM
// static imports hoist, so the app graph and testHelpers (which imports the
// app) are imported dynamically AFTER the mock registration below.

import request from 'supertest';
import { jest } from '@jest/globals';
import { eq } from 'drizzle-orm';
import { db, pool } from '../../db/db.js';
import { questions_db, quizzes_db } from '../../db/schema.js';
import type {
  ChatCompletionOptions,
  ChatCompletionResponse,
} from '../../lib/aiClient.js';
import { APP_GRADING_DEFAULTS } from '../../utils/gradingDefaults.util.js';
import type { GradingDefaults } from '../../types/gradingType.js';

// ── Mock registration (before anything imports the app graph) ────────────────

const chatCompletionMock =
  jest.fn<
    (options: ChatCompletionOptions) => Promise<ChatCompletionResponse>
  >();

// The route imports { chatCompletion, AiHttpError } by name, so the factory
// must export every runtime name the app graph pulls from aiClient.ts or the
// module fails to link (same approach as documents.int.test.ts).
jest.unstable_mockModule('../../lib/aiClient.js', () => ({
  chatCompletion: chatCompletionMock,
  AiHttpError: class AiHttpError extends Error {
    constructor(
      public readonly status: number,
      message: string,
    ) {
      super(message);
      this.name = 'AiHttpError';
    }
  },
  assertAiConfigured: jest.fn(),
}));

const { default: app } = await import('../../server.js');
const {
  loginAs,
  authHeader,
  TEACHER_CREDS,
  generateShareToken,
  STUDENT_CREDS,
} = await import('./setup/testHelpers.js');

// ── Shared state ─────────────────────────────────────────────────────────────
let teacherToken: string;
let teacherId: number;
let studentToken: string;
let studentId: number;
let seededQuizId: number;
let seededQuestionId: number;

// ── Reusable valid question payload ──────────────────────────────────────────
const validQuestion = () => ({
  questionText: 'What is 2 + 2?',
  questionType: 'multiple_choice',
  correctAnswer: 'A',
  optionA: '4',
  optionB: '3',
  optionC: '5',
  optionD: '6',
  timeLimit: 20,
});

// ─────────────────────────────────────────────────────────────────────────────
// Setup / Teardown
// ─────────────────────────────────────────────────────────────────────────────

beforeAll(async () => {
  const result = await loginAs(TEACHER_CREDS.email, TEACHER_CREDS.password);
  teacherToken = result.accessToken;
  teacherId = result.userId;
  const result2 = await loginAs(STUDENT_CREDS.email, STUDENT_CREDS.password);
  studentToken = result2.accessToken;
  studentId = result2.userId;

  // Seed a quiz (questions are always linked to a quiz)
  const [quiz] = await db
    .insert(quizzes_db)
    .values({
      user_id: teacherId,
      quiz_title: 'sample quiz',
      quiz_description: 'sample description',
      share_token: generateShareToken(),
      max_attempts: 6,
      status: 'published',
      due_date: new Date(Date.now() + 24 * 60 * 60 * 1000),
    })
    .returning();

  if (!quiz) {
    throw new Error('Failed to seed quiz');
  }

  seededQuizId = quiz.id;

  // Seed one question so GET/PATCH/DELETE tests have something to work with
  const [question] = await db
    .insert(questions_db)
    .values({
      quiz_id: seededQuizId,
      question_text: 'Pre-seeded question?',
      question_type: 'multiple_choice',
      correct_answer: 'b',
      option_a: 'Wrong',
      option_b: 'Correct',
      option_c: 'Also Wrong',
      option_d: 'Still Wrong',
      time_limit: 20,
    })
    .returning();

  if (!question) {
    throw new Error('Failed to seed question');
  }

  seededQuestionId = question.id;
});

afterAll(async () => {
  await db.delete(quizzes_db).where(eq(quizzes_db.id, seededQuizId));
  if (pool) await pool.end();
});

// ─────────────────────────────────────────────────────────────────────────────
// POST /api/questions
// ─────────────────────────────────────────────────────────────────────────────

describe('POST /api/questions', () => {
  it('201 — creates a question linked to an owned quiz', async () => {
    const res = await request(app)
      .post('/api/questions')
      .set(authHeader(teacherToken))
      .send({ ...validQuestion(), quizId: seededQuizId });

    expect(res.status).toBe(201);
    expect(res.body.success).toBe(true);
  });

  it('404 — rejects a quizId that does not belong to this user', async () => {
    const res = await request(app)
      .post('/api/questions')
      .set(authHeader(teacherToken))
      .send({ ...validQuestion(), quizId: 999999 });

    expect(res.status).toBe(404);
  });

  it('400 — rejects missing required fields', async () => {
    // No questionText
    const res = await request(app)
      .post('/api/questions')
      .set(authHeader(teacherToken))
      .send({ quizId: seededQuizId, questionType: 'multiple_choice' });

    expect(res.status).toBe(400);
  });

  it('401 — rejects requests with no token', async () => {
    const res = await request(app)
      .post('/api/questions')
      .send({ ...validQuestion(), quizId: seededQuizId });

    expect(res.status).toBe(401);
  });

  it('400 - returns 400 when the quizId is not a number', async () => {
    const res = await request(app)
      .post('/api/questions')
      .set(authHeader(teacherToken))
      .send({ ...validQuestion(), quizId: 'abc' });

    expect(res.status).toBe(400);
    expect(res.body.message).toBe('Invalid quiz id');
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// POST /api/questions/generate
// ─────────────────────────────────────────────────────────────────────────────
describe('POST /api/questions/generate', () => {
  const validGenerationPayload = () => ({
    questionType: 'short-answer',
    timeLimit: 60,
    questionAmount: 1,
    sources: [],
    topic: 'database fundamentals',
  });

  const fakeOutput = {
    canCreateQuiz: true,
    reason: null,
    questions: [
      {
        question_text: 'What is 2 + 2?',
        correct_answer: '4',
      },
    ],
  };

  // App defaults with two customizations generation must copy verbatim.
  const customGradingDefaults = (): GradingDefaults => {
    const defaults = JSON.parse(
      JSON.stringify(APP_GRADING_DEFAULTS),
    ) as GradingDefaults;
    defaults['multiple-choice'].max_points = 2;
    defaults['short-answer'] = {
      max_points: 5,
      rubric: [
        {
          id: 'c1',
          name: 'Custom accuracy',
          description: 'The custom short-answer criterion.',
          weight: 100,
        },
      ],
    };
    return defaults;
  };

  const seedQuizWithDefaults = async (gradingDefaults: GradingDefaults) => {
    const [quiz] = await db
      .insert(quizzes_db)
      .values({
        user_id: teacherId,
        quiz_title: 'Generation Grading Quiz',
        share_token: generateShareToken(),
        max_attempts: 3,
        status: 'published',
        due_date: new Date(Date.now() + 24 * 60 * 60 * 1000),
        grading_defaults: gradingDefaults,
      })
      .returning();
    if (!quiz) throw new Error('Failed to seed quiz with grading defaults');
    return quiz;
  };

  const readStoredGrading = async (quizId: number) =>
    db
      .select({
        max_points: questions_db.max_points,
        rubric: questions_db.rubric,
      })
      .from(questions_db)
      .where(eq(questions_db.quiz_id, quizId));

  beforeEach(() => {
    chatCompletionMock.mockReset();
    chatCompletionMock.mockResolvedValue({
      choices: [{ message: { content: JSON.stringify(fakeOutput) } }],
      usage: { total_tokens: 421 },
    });
  });

  it('200 — generated questions are assigned to seeded quiz', async () => {
    const res = await request(app)
      .post('/api/questions/generate')
      .set(authHeader(teacherToken))
      .send({
        quizId: seededQuizId,
        generateOptions: validGenerationPayload(),
      });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.questions).toHaveLength(1);
    expect(res.body.questions[0].quizId).toBe(seededQuizId);
    expect(res.body.questions[0].questionText).toBe('What is 2 + 2?');
    // Seeded quiz has grading_defaults=null in the DB → app defaults copied.
    expect(res.body.questions[0].maxPoints).toBe(
      APP_GRADING_DEFAULTS['short-answer'].max_points,
    );
    expect(res.body.questions[0].rubric).toEqual(
      APP_GRADING_DEFAULTS['short-answer'].rubric,
    );
    const [stored] = await db
      .select({
        max_points: questions_db.max_points,
        rubric: questions_db.rubric,
      })
      .from(questions_db)
      .where(eq(questions_db.id, res.body.questions[0].id));
    expect(stored?.max_points).toBe(
      APP_GRADING_DEFAULTS['short-answer'].max_points,
    );
    expect(stored?.rubric).toEqual(APP_GRADING_DEFAULTS['short-answer'].rubric);

    // the mock replaced the real HTTP call — inspect what the route sent
    expect(chatCompletionMock).toHaveBeenCalledTimes(1);
    const call = chatCompletionMock.mock.calls[0];
    expect(call).toBeDefined();
    if (!call) throw new Error('chatCompletion mock was not called');
    expect(call[0].response_format?.type).toBe('json_schema');
  });

  it('200 — copies the quiz custom grading defaults onto short-answer questions', async () => {
    const gradingDefaults = customGradingDefaults();
    const quiz = await seedQuizWithDefaults(gradingDefaults);

    try {
      const res = await request(app)
        .post('/api/questions/generate')
        .set(authHeader(teacherToken))
        .send({
          quizId: quiz.id,
          generateOptions: validGenerationPayload(),
        });

      expect(res.status).toBe(200);
      expect(res.body.questions[0].maxPoints).toBe(5);
      expect(res.body.questions[0].rubric).toEqual(
        gradingDefaults['short-answer'].rubric,
      );

      const stored = await readStoredGrading(quiz.id);
      expect(stored).toHaveLength(1);
      expect(stored[0]?.max_points).toBe(5);
      expect(stored[0]?.rubric).toEqual(
        gradingDefaults['short-answer'].rubric,
      );
    } finally {
      await db.delete(quizzes_db).where(eq(quizzes_db.id, quiz.id));
    }
  });

  it('200 — copies multiple-choice max_points with a null rubric', async () => {
    chatCompletionMock.mockResolvedValue({
      choices: [
        {
          message: {
            content: JSON.stringify({
              canCreateQuiz: true,
              reason: null,
              questions: [
                {
                  question_text: 'What is 2 + 2?',
                  correct_answer_text: '4',
                  option_a: '4',
                  option_b: '3',
                  option_c: '5',
                  option_d: '6',
                  correct_answer: 'a',
                },
              ],
            }),
          },
        },
      ],
      usage: { total_tokens: 421 },
    });
    const gradingDefaults = customGradingDefaults();
    const quiz = await seedQuizWithDefaults(gradingDefaults);

    try {
      const res = await request(app)
        .post('/api/questions/generate')
        .set(authHeader(teacherToken))
        .send({
          quizId: quiz.id,
          generateOptions: {
            ...validGenerationPayload(),
            questionType: 'multiple-choice',
          },
        });

      expect(res.status).toBe(200);
      expect(res.body.questions[0].maxPoints).toBe(
        gradingDefaults['multiple-choice'].max_points,
      );
      expect(res.body.questions[0].rubric).toBeNull();

      const stored = await readStoredGrading(quiz.id);
      expect(stored).toHaveLength(1);
      expect(stored[0]?.max_points).toBe(2);
      expect(stored[0]?.rubric).toBeNull();
    } finally {
      await db.delete(quizzes_db).where(eq(quizzes_db.id, quiz.id));
    }
  });

  it('200 — AI-supplied grading fields are overwritten with server values', async () => {
    chatCompletionMock.mockResolvedValue({
      choices: [
        {
          message: {
            content: JSON.stringify({
              canCreateQuiz: true,
              reason: null,
              questions: [
                {
                  question_text: 'What is 2 + 2?',
                  correct_answer: '4',
                  max_points: 999,
                  rubric: [
                    {
                      id: 'evil',
                      name: 'Injected',
                      description: 'AI must not set this.',
                      weight: 100,
                    },
                  ],
                },
              ],
            }),
          },
        },
      ],
      usage: { total_tokens: 421 },
    });

    const res = await request(app)
      .post('/api/questions/generate')
      .set(authHeader(teacherToken))
      .send({
        quizId: seededQuizId,
        generateOptions: validGenerationPayload(),
      });

    expect(res.status).toBe(200);
    expect(res.body.questions[0].maxPoints).toBe(
      APP_GRADING_DEFAULTS['short-answer'].max_points,
    );
    expect(res.body.questions[0].rubric).toEqual(
      APP_GRADING_DEFAULTS['short-answer'].rubric,
    );
    expect(JSON.stringify(res.body)).not.toContain('Injected');

    const [stored] = await db
      .select({
        max_points: questions_db.max_points,
        rubric: questions_db.rubric,
      })
      .from(questions_db)
      .where(eq(questions_db.id, res.body.questions[0].id));
    expect(stored?.max_points).not.toBe(999);
    expect(stored?.rubric).toEqual(APP_GRADING_DEFAULTS['short-answer'].rubric);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// GET /api/questions?quizId=
// ─────────────────────────────────────────────────────────────────────────────

describe('GET /api/questions', () => {
  it('200 — returns questions for a quiz owned by the teacher', async () => {
    const res = await request(app)
      .get(`/api/questions?quizId=${seededQuizId}`)
      .set(authHeader(teacherToken));

    expect(res.status).toBe(200);
    expect(Array.isArray(res.body)).toBe(true);
    expect(res.body.length).toBeGreaterThan(0);
  });

  it('404 — returns 404 for a quizId that does not exist', async () => {
    const res = await request(app)
      .get('/api/questions?quizId=999999')
      .set(authHeader(teacherToken));

    expect(res.status).toBe(404);
  });

  it('400 — returns 400 when quizId is not a number', async () => {
    const res = await request(app)
      .get('/api/questions?quizId=abc')
      .set(authHeader(teacherToken));

    expect(res.status).toBe(400);
  });

  it('403 - rejects a student before exposing quiz ownership', async () => {
    const res = await request(app)
      .get(`/api/questions?quizId=${seededQuizId}`)
      .set(authHeader(studentToken));

    expect(res.status).toBe(403);
  });

  it('401 — rejects requests with no token', async () => {
    const res = await request(app).get(`/api/questions?quizId=${seededQuizId}`);
    expect(res.status).toBe(401);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// PATCH /api/questions/:id
// ─────────────────────────────────────────────────────────────────────────────

describe('PATCH /api/questions/:id', () => {
  it('200 — updates an owned question successfully', async () => {
    const updated = {
      questionText: 'Updated question text?',
      questionType: 'multiple_choice',
      correctAnswer: 'C',
      optionA: 'A option',
      optionB: 'B option',
      optionC: 'C option — correct',
      optionD: 'D option',
      quizId: seededQuizId,
      timeLimit: 122,
    };

    const res = await request(app)
      .patch(`/api/questions/${seededQuestionId}`)
      .set(authHeader(teacherToken))
      .send(updated);

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
  });

  it('404 — returns 404 for a non-existent question', async () => {
    const res = await request(app)
      .patch('/api/questions/999999')
      .set(authHeader(teacherToken))
      .send({ ...validQuestion(), quizId: seededQuizId });

    expect(res.status).toBe(404);
  });

  it('401 — rejects requests with no token', async () => {
    const res = await request(app)
      .patch(`/api/questions/${seededQuestionId}`)
      .send({ ...validQuestion(), quizId: seededQuizId });

    expect(res.status).toBe(401);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// DELETE /api/questions/:id
// ─────────────────────────────────────────────────────────────────────────────

describe('DELETE /api/questions/:id', () => {
  // Seed a fresh question per test so deletion doesn't affect other suites
  let questionToDeleteId: number;

  beforeEach(async () => {
    const [q] = await db
      .insert(questions_db)
      .values({
        quiz_id: seededQuizId,
        question_text: 'Temporary question to delete',
        question_type: 'multiple_choice',
        correct_answer: 'A',
        option_a: 'Yes',
        option_b: 'No',
        option_c: 'Maybe',
        option_d: 'Never',
        time_limit: 12,
      })
      .returning();

    if (!q) {
      throw new Error('Failed to seed question');
    }

    questionToDeleteId = q.id;
  });

  afterEach(async () => {
    //clean up seeded question
    await db
      .delete(questions_db)
      .where(eq(questions_db.id, questionToDeleteId));
  });

  it('200 — deletes an owned question successfully', async () => {
    const res = await request(app)
      .delete(`/api/questions/${questionToDeleteId}`)
      .set(authHeader(teacherToken));

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.message).toMatch(/deleted/i);
  });

  it('404 — returns 404 for a non-existent question', async () => {
    const res = await request(app)
      .delete('/api/questions/999999')
      .set(authHeader(teacherToken));

    expect(res.status).toBe(404);
  });

  it('401 — rejects requests with no token', async () => {
    const res = await request(app).delete(
      `/api/questions/${questionToDeleteId}`,
    );
    expect(res.status).toBe(401);
  });
});
