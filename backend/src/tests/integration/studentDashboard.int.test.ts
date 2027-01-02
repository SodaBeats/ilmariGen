import request from 'supertest';
import bcrypt from 'bcrypt';
import { eq } from 'drizzle-orm';
import app from '../../server.js';
import { db, pool } from '../../db/db.js';
import {
  classes_db,
  questions_db,
  quiz_access_db,
  quiz_attempts_db,
  quizzes_db,
  refresh_tokens,
  students_classes_db,
  users,
} from '../../db/schema.js';
import {
  ADMIN_CREDS,
  authHeader,
  loginAs,
} from './setup/testHelpers.js';

// Student dashboard endpoint: scope, status-aware tabs, aggregates,
// ordering/pagination, validation, and the verifyStudent sweep.
// Fixtures use their own teacher/students/classes (not the seeded users) so
// parallel suites enrolling the seeded students can't pollute the counts.

const PASSWORD = 'StuDashPass1!';
const dayMs = 24 * 60 * 60 * 1000;
const inDays = (days: number) => new Date(Date.now() + days * dayMs);
const daysAgo = (days: number) => new Date(Date.now() - days * dayMs);
const hoursAgo = (hours: number) =>
  new Date(Date.now() - hours * 60 * 60 * 1000);

let teacherId: number;
let teacherToken: string;
let studentId: number;
let studentToken: string;
let student2Id: number;
let student2Token: string;
let adminToken: string;

let classAId: number;
let classBId: number;
let classCId: number;
let bestScoreLastAttemptAt: Date;

const quizIdByTitle = new Map<string, number>();
const shareTokenByTitle = new Map<string, string>();

const titleOf = (item: { quizTitle: string }) => item.quizTitle;

async function seedUser(
  firstName: string,
  lastName: string,
  email: string,
  role: 'teacher' | 'student',
  passwordHash: string,
) {
  const [user] = await db
    .insert(users)
    .values({
      first_name: firstName,
      last_name: lastName,
      email,
      password_hash: passwordHash,
      role,
      // Teachers log in and hit verifyTeacher elsewhere; students have no
      // verification gate, but keep every fixture explicit.
      is_verified: true,
    })
    .returning({ id: users.id });
  if (!user) throw new Error(`Failed to seed user ${email}`);
  return user.id;
}

beforeAll(async () => {
  const stamp = Date.now();
  const passwordHash = await bcrypt.hash(PASSWORD, 1);

  teacherId = await seedUser(
    'StuDash',
    'Teacher',
    `studash-teacher-${stamp}@test.com`,
    'teacher',
    passwordHash,
  );
  studentId = await seedUser(
    'Pane',
    'Student',
    `studash-student-${stamp}@test.com`,
    'student',
    passwordHash,
  );
  student2Id = await seedUser(
    'Second',
    'Student',
    `studash-student2-${stamp}@test.com`,
    'student',
    passwordHash,
  );

  const [teacherLogin, studentLogin, student2Login, adminLogin] =
    await Promise.all([
      loginAs(`studash-teacher-${stamp}@test.com`, PASSWORD),
      loginAs(`studash-student-${stamp}@test.com`, PASSWORD),
      loginAs(`studash-student2-${stamp}@test.com`, PASSWORD),
      loginAs(ADMIN_CREDS.email, ADMIN_CREDS.password),
    ]);
  teacherToken = teacherLogin.accessToken;
  studentToken = studentLogin.accessToken;
  student2Token = student2Login.accessToken;
  adminToken = adminLogin.accessToken;

  const classes = await db
    .insert(classes_db)
    .values([
      {
        teacher_id: teacherId,
        class_name: 'StuDash Class A',
        class_subject: 'Algebra',
      },
      {
        teacher_id: teacherId,
        class_name: 'StuDash Class B',
        class_subject: 'Biology',
      },
      {
        teacher_id: teacherId,
        class_name: 'StuDash Class C',
        class_subject: 'History',
      },
    ])
    .returning({ id: classes_db.id, class_name: classes_db.class_name });
  const classA = classes.find((c) => c.class_name === 'StuDash Class A');
  const classB = classes.find((c) => c.class_name === 'StuDash Class B');
  const classC = classes.find((c) => c.class_name === 'StuDash Class C');
  if (!classA || !classB || !classC) throw new Error('Failed to seed classes');
  classAId = classA.id;
  classBId = classB.id;
  classCId = classC.id;

  // Student 1 is enrolled in A and B; student 2 only in C.
  await db.insert(students_classes_db).values([
    { class_id: classAId, student_id: studentId },
    { class_id: classBId, student_id: studentId },
    { class_id: classCId, student_id: student2Id },
  ]);

  const sharedTieDue = inDays(30);
  bestScoreLastAttemptAt = daysAgo(1);
  const quizDefs: {
    title: string;
    accessibility: 'anyone' | 'restricted';
    due: Date;
    classIds: number[];
    status?: string;
    maxAttempts?: number;
  }[] = [
    // To do (student 1): nearest due first; the in-progress-only quiz leads.
    { title: 'StuDash In Progress Todo', accessibility: 'restricted', due: inDays(1), classIds: [classAId] },
    { title: 'StuDash Todo Early', accessibility: 'restricted', due: inDays(2), classIds: [classAId] },
    { title: 'StuDash Todo Late', accessibility: 'restricted', due: inDays(5), classIds: [classBId] },
    // Anyone quiz with only an in-progress attempt: any attempt row brings
    // it into scope (To do, Start disabled downstream, no class/subject).
    { title: 'StuDash Anyone In Progress', accessibility: 'anyone', due: new Date(inDays(3).getTime() + 12 * 3600000), classIds: [] },
    // Scope exclusions.
    { title: 'StuDash Anyone Untouched', accessibility: 'anyone', due: inDays(3), classIds: [] },
    { title: 'StuDash Other Class', accessibility: 'restricted', due: inDays(2), classIds: [classCId] },
    { title: 'StuDash Draft', accessibility: 'restricted', due: inDays(2), classIds: [classAId], status: 'draft' },
    // Missed (student 1): newest due first.
    { title: 'StuDash Missed Recent', accessibility: 'restricted', due: inDays(-1), classIds: [classAId] },
    { title: 'StuDash Missed Old', accessibility: 'restricted', due: inDays(-4), classIds: [classBId] },
    // Completed (student 1), by last counted attempt desc:
    // needs-review (-12h) > best-score (-1d) > anyone-done (-2d) > closed (-4d).
    { title: 'StuDash Needs Review', accessibility: 'restricted', due: inDays(3), classIds: [classAId] },
    { title: 'StuDash Best Score', accessibility: 'restricted', due: inDays(6), classIds: [classAId, classBId], maxAttempts: 3 },
    { title: 'StuDash Anyone Done', accessibility: 'anyone', due: inDays(4), classIds: [], maxAttempts: 2 },
    { title: 'StuDash Closed Completed', accessibility: 'restricted', due: inDays(-2), classIds: [classAId] },
    ...Array.from({ length: 11 }, (_, i) => ({
      title: `StuDash Page ${String(i + 1).padStart(2, '0')}`,
      accessibility: 'restricted' as const,
      // Pages 10 and 11 share a due date to lock the id tie-break.
      due: i < 9 ? new Date(inDays(20).getTime() + (i + 1) * 3600000) : sharedTieDue,
      classIds: [classAId],
    })),
  ];

  const inserted = await db
    .insert(quizzes_db)
    .values(
      quizDefs.map((quiz) => ({
        user_id: teacherId,
        quiz_title: quiz.title,
        status: quiz.status ?? 'published',
        accessibility: quiz.accessibility,
        due_date: quiz.due,
        max_attempts: quiz.maxAttempts ?? 1,
      })),
    )
    .returning({
      id: quizzes_db.id,
      quizTitle: quizzes_db.quiz_title,
      shareToken: quizzes_db.share_token,
    });
  for (const quiz of inserted) {
    quizIdByTitle.set(quiz.quizTitle, quiz.id);
    shareTokenByTitle.set(quiz.quizTitle, quiz.shareToken);
  }
  const quizId = (title: string) => {
    const id = quizIdByTitle.get(title);
    if (!id) throw new Error(`Missing fixture quiz ${title}`);
    return id;
  };

  await db.insert(
    quiz_access_db,
  ).values(
    quizDefs.flatMap((quiz) =>
      quiz.classIds.map((classId) => ({
        quiz_id: quizId(quiz.title),
        class_id: classId,
      })),
    ),
  );

  await db.insert(questions_db).values([
    ...[1, 2, 3].map((n) => ({
      quiz_id: quizId('StuDash Todo Early'),
      question_text: `StuDash early question ${n}`,
      question_type: 'multiple-choice',
      correct_answer: 'a',
    })),
    ...[1, 2].map((n) => ({
      quiz_id: quizId('StuDash Anyone Done'),
      question_text: `StuDash anyone question ${n}`,
      question_type: 'multiple-choice',
      correct_answer: 'a',
    })),
  ]);

  await db.insert(quiz_attempts_db).values([
    // In-progress only: To do with attemptsUsed 0, Start disabled downstream.
    {
      quiz_id: quizId('StuDash In Progress Todo'),
      user_id: studentId,
      status: 'in-progress',
      created_at: hoursAgo(2),
    },
    {
      quiz_id: quizId('StuDash Anyone In Progress'),
      user_id: studentId,
      status: 'in-progress',
      created_at: hoursAgo(3),
    },
    // Best Score: two completed (best row wins) + an in-progress retake start.
    {
      quiz_id: quizId('StuDash Best Score'),
      user_id: studentId,
      score: 40,
      raw_score: 8,
      max_possible_score: 20,
      status: 'completed',
      created_at: daysAgo(3),
    },
    {
      quiz_id: quizId('StuDash Best Score'),
      user_id: studentId,
      score: 85,
      raw_score: 17,
      max_possible_score: 20,
      status: 'completed',
      created_at: bestScoreLastAttemptAt,
    },
    {
      quiz_id: quizId('StuDash Best Score'),
      user_id: studentId,
      status: 'in-progress',
      created_at: hoursAgo(1),
    },
    // Another student's higher score must not leak into student 1's card.
    {
      quiz_id: quizId('StuDash Best Score'),
      user_id: student2Id,
      score: 100,
      raw_score: 20,
      max_possible_score: 20,
      status: 'completed',
      created_at: hoursAgo(0.5),
    },
    // Needs-review only: Completed tab, but no score fields yet.
    {
      quiz_id: quizId('StuDash Needs Review'),
      user_id: studentId,
      status: 'needs-review',
      created_at: hoursAgo(12),
    },
    // Anyone quiz attempted by both students (isolation check uses this).
    {
      quiz_id: quizId('StuDash Anyone Done'),
      user_id: studentId,
      score: 70,
      raw_score: 14,
      max_possible_score: 20,
      status: 'completed',
      created_at: daysAgo(2),
    },
    {
      quiz_id: quizId('StuDash Anyone Done'),
      user_id: student2Id,
      score: 100,
      raw_score: 20,
      max_possible_score: 20,
      status: 'completed',
      created_at: hoursAgo(0.25),
    },
    // Past due with a completed attempt: Completed, not Missed.
    {
      quiz_id: quizId('StuDash Closed Completed'),
      user_id: studentId,
      score: 55,
      raw_score: 11,
      max_possible_score: 20,
      status: 'completed',
      created_at: daysAgo(4),
    },
  ]);
});

afterAll(async () => {
  // Deleting the teacher cascades to classes, quizzes, questions, access
  // rows, enrollments, and attempts on those quizzes.
  if (teacherId) await db.delete(users).where(eq(users.id, teacherId));
  for (const id of [studentId, student2Id]) {
    if (id) {
      await db.delete(refresh_tokens).where(eq(refresh_tokens.user_id, id));
      await db.delete(users).where(eq(users.id, id));
    }
  }
  if (pool) await pool.end();
});

const getDashboard = (tab: string, token: string, page?: number) =>
  request(app)
    .get(
      `/api/student/dashboard?tab=${tab}${page !== undefined ? `&page=${page}` : ''}`,
    )
    .set(authHeader(token));

describe('student dashboard endpoint', () => {
  it('requires a student token (401 unauthenticated, 403 teacher/admin)', async () => {
    const unauthenticated = await request(app).get(
      '/api/student/dashboard?tab=todo',
    );
    expect(unauthenticated.status).toBe(401);

    const teacher = await getDashboard('todo', teacherToken);
    expect(teacher.status).toBe(403);
    expect(teacher.body).toEqual({
      success: false,
      message: 'Forbidden action',
    });

    const admin = await getDashboard('todo', adminToken);
    expect(admin.status).toBe(403);
    expect(admin.body).toEqual({
      success: false,
      message: 'Forbidden action',
    });
  });

  it('rejects a teacher on the existing student quiz-access route (verifyStudent sweep)', async () => {
    const res = await request(app)
      .post('/api/student/quiz-access')
      .set(authHeader(teacherToken))
      .send({ token: 'abc123' });

    expect(res.status).toBe(403);
    expect(res.body).toEqual({ success: false, message: 'Forbidden action' });
  });

  it('validates tab and page', async () => {
    const missingTab = await request(app)
      .get('/api/student/dashboard')
      .set(authHeader(studentToken));
    expect(missingTab.status).toBe(400);

    const bogusTab = await getDashboard('bogus', studentToken);
    expect(bogusTab.status).toBe(400);

    const malformedPage = await request(app)
      .get('/api/student/dashboard?tab=todo&page=abc')
      .set(authHeader(studentToken));
    expect(malformedPage.status).toBe(400);

    const clampedLow = await getDashboard('todo', studentToken, 0);
    expect(clampedLow.status).toBe(200);
    expect(clampedLow.body.page).toBe(1);
  });

  it('returns To do nearest-due first, in-progress-only included with attemptsUsed 0', async () => {
    const page1 = await getDashboard('todo', studentToken, 1);
    const page2 = await getDashboard('todo', studentToken, 2);

    expect(page1.status).toBe(200);
    expect(page1.body).toMatchObject({ total: 15, page: 1, pageSize: 10, totalPages: 2 });
    expect(page1.body.items).toHaveLength(10);
    expect(page1.body.items.map(titleOf)).toEqual([
      'StuDash In Progress Todo',
      'StuDash Todo Early',
      'StuDash Anyone In Progress',
      'StuDash Todo Late',
      ...[1, 2, 3, 4, 5, 6].map((n) => `StuDash Page ${String(n).padStart(2, '0')}`),
    ]);

    const first = page1.body.items[0];
    expect(first).toMatchObject({
      quizTitle: 'StuDash In Progress Todo',
      attemptsUsed: 0,
      hasInProgressAttempt: true,
      lastAttemptAt: null,
      score: null,
      className: 'StuDash Class A',
      subject: 'Algebra',
      teacherName: 'StuDash Teacher',
    });

    const early = page1.body.items[1];
    expect(early).toMatchObject({
      quizTitle: 'StuDash Todo Early',
      questionCount: 3,
      attemptsUsed: 0,
      hasInProgressAttempt: false,
      shareToken: shareTokenByTitle.get('StuDash Todo Early'),
    });

    // Anyone + in-progress-only: in scope (any attempt row), To do,
    // counted attempts still 0, no class/subject.
    expect(page1.body.items[2]).toMatchObject({
      quizTitle: 'StuDash Anyone In Progress',
      className: null,
      subject: null,
      attemptsUsed: 0,
      hasInProgressAttempt: true,
      score: null,
    });

    expect(page2.body).toMatchObject({ page: 2, totalPages: 2 });
    expect(page2.body.items.map(titleOf)).toEqual([
      'StuDash Page 07',
      'StuDash Page 08',
      'StuDash Page 09',
      'StuDash Page 10',
      'StuDash Page 11',
    ]);
    // Pages 10/11 share a due date: id-ascending tie-break.
    const [p10, p11] = page2.body.items.slice(2);
    expect(p10.id).toBeLessThan(p11.id);
  });

  it('clamps an out-of-range page to the last page', async () => {
    const clamped = await getDashboard('todo', studentToken, 99);
    const page2 = await getDashboard('todo', studentToken, 2);

    expect(clamped.body.page).toBe(2);
    expect(clamped.body.items.map((item: { id: number }) => item.id)).toEqual(
      page2.body.items.map((item: { id: number }) => item.id),
    );
  });

  it('returns Missed newest-due first', async () => {
    const res = await getDashboard('missed', studentToken);

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ total: 2, page: 1, totalPages: 1 });
    expect(res.body.items.map(titleOf)).toEqual([
      'StuDash Missed Recent',
      'StuDash Missed Old',
    ]);
    expect(res.body.items[0]).toMatchObject({
      attemptsUsed: 0,
      hasInProgressAttempt: false,
    });
  });

  it('returns Completed by last counted attempt, with best-row scores and nulls where unscored', async () => {
    const res = await getDashboard('completed', studentToken);

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ total: 4, page: 1, totalPages: 1 });
    expect(res.body.items.map(titleOf)).toEqual([
      'StuDash Needs Review',
      'StuDash Best Score',
      'StuDash Anyone Done',
      'StuDash Closed Completed',
    ]);

    const needsReview = res.body.items[0];
    expect(needsReview).toMatchObject({
      attemptsUsed: 1,
      score: null,
      rawScore: null,
      maxPossibleScore: null,
    });

    const best = res.body.items[1];
    expect(best).toMatchObject({
      // Two matching classes (A id < B id): first class wins.
      className: 'StuDash Class A',
      subject: 'Algebra',
      attemptsUsed: 2,
      maxAttempts: 3,
      score: 85,
      rawScore: 17,
      maxPossibleScore: 20,
      hasInProgressAttempt: true,
    });
    // created_at is a naive timestamp: the round-trip shifts by the local
    // UTC offset, so assert within half a day — still separates the -1d
    // attempt from the -3d one (2 days apart).
    const received = new Date(best.lastAttemptAt).getTime();
    expect(Math.abs(received - bestScoreLastAttemptAt.getTime())).toBeLessThan(
      dayMs / 2,
    );

    const anyoneDone = res.body.items[2];
    expect(anyoneDone).toMatchObject({
      className: null,
      subject: null,
      teacherName: 'StuDash Teacher',
      attemptsUsed: 1,
      maxAttempts: 2,
      score: 70,
      rawScore: 14,
      maxPossibleScore: 20,
      questionCount: 2,
    });
  });

  it('never scopes in untouched anyone quizzes, other-class restricted quizzes, or drafts', async () => {
    const titles: string[] = [];
    for (const tab of ['todo', 'completed', 'missed']) {
      for (const page of [1, 2]) {
        const res = await getDashboard(tab, studentToken, page);
        titles.push(...res.body.items.map(titleOf));
      }
    }

    expect(titles).not.toContain('StuDash Anyone Untouched');
    expect(titles).not.toContain('StuDash Other Class');
    expect(titles).not.toContain('StuDash Draft');
  });

  it('isolates students: student 2 sees only their class quizzes and their own scores', async () => {
    const todo = await getDashboard('todo', student2Token);
    expect(todo.body.items.map(titleOf)).toEqual(['StuDash Other Class']);

    const completed = await getDashboard('completed', student2Token);
    expect(completed.body.items.map(titleOf)).toEqual(['StuDash Anyone Done']);
    expect(completed.body.items[0]).toMatchObject({
      attemptsUsed: 1,
      score: 100,
      rawScore: 20,
      maxPossibleScore: 20,
    });
  });
});
