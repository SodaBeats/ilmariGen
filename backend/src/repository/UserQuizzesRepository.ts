import type { InferInsertModel } from 'drizzle-orm';
import {
  eq,
  count,
  and,
  desc,
  countDistinct,
  or,
  sql,
  gt,
  asc,
  lte,
  avg,
  max,
  ilike,
  inArray,
  exists,
} from 'drizzle-orm';
import { db, type QueryClient } from '../db/db.js';
import {
  quizzes_db,
  quiz_attempts_db,
  questions_db,
  classes_db,
  quiz_access_db,
  students_classes_db,
  users,
} from '../db/schema.js';
import { mergeJsonb } from './helper/mergeJsonb.js';

type QuizInputData = InferInsertModel<typeof quizzes_db>;
type QuizUpdateData = Partial<QuizInputData>;

export type StudentDashboardTab = 'todo' | 'completed' | 'missed';

// Optional filters for GET /api/quizzes (quizzes list sidebar). Every field
// absent = no filtering, which reproduces the pre-filter behavior exactly.
export type QuizListFilters = {
  /** Already trimmed by the route; '' / undefined = no search. */
  search?: string;
  status?: 'draft' | 'published';
  /** Non-empty = restricted quizzes assigned to ANY of these classes. */
  access?: number[];
  sort?: 'newest' | 'oldest';
};

// Shared WHERE for the filtered list and its count, so totalQuizzes always
// matches the rows the page can actually reach.
function buildQuizListWhere(userId: number, filters: QuizListFilters = {}) {
  const { search, status, access } = filters;

  return and(
    eq(quizzes_db.user_id, userId),
    search ? ilike(quizzes_db.quiz_title, `%${search}%`) : undefined,
    status ? eq(quizzes_db.status, status) : undefined,
    // EXISTS, not a join: the list query already left-joins quiz_access_db to
    // aggregate each quiz's classIds, and filtering that join would truncate
    // the aggregate. 'anyone' quizzes have no access rows, and the explicit
    // accessibility check keeps them out even if a stray row exists.
    access && access.length > 0
      ? and(
          eq(quizzes_db.accessibility, 'restricted'),
          exists(
            db
              .select({ one: sql`1` })
              .from(quiz_access_db)
              .where(
                and(
                  eq(quiz_access_db.quiz_id, quizzes_db.id),
                  inArray(quiz_access_db.class_id, access),
                ),
              ),
          ),
        )
      : undefined,
  );
}

// newest (default) = created_at DESC, id DESC; oldest mirrors it. The id
// tie-break keeps pages stable when timestamps collide.
function quizListOrderBy(sort?: 'newest' | 'oldest') {
  return sort === 'oldest'
    ? [asc(quizzes_db.created_at), asc(quizzes_db.id)]
    : [desc(quizzes_db.created_at), desc(quizzes_db.id)];
}

function getDashboardSubmissionCounts(userId: number) {
  const restrictedCounts = db
    .select({
      quizId: quiz_access_db.quiz_id,
      assignedCount: countDistinct(students_classes_db.student_id).as(
        'assignedCount',
      ),
      submittedCount:
        sql<number>`count(distinct case when ${quiz_attempts_db.id} is not null then ${students_classes_db.student_id} end)::int`.as(
          'restricted_submitted_count',
        ),
    })
    .from(quiz_access_db)
    .innerJoin(
      classes_db,
      and(
        eq(quiz_access_db.class_id, classes_db.id),
        eq(classes_db.teacher_id, userId),
      ),
    )
    .innerJoin(
      students_classes_db,
      eq(students_classes_db.class_id, classes_db.id),
    )
    .leftJoin(
      quiz_attempts_db,
      and(
        eq(quiz_attempts_db.quiz_id, quiz_access_db.quiz_id),
        eq(quiz_attempts_db.user_id, students_classes_db.student_id),
        eq(quiz_attempts_db.status, 'completed'),
      ),
    )
    .groupBy(quiz_access_db.quiz_id)
    .as('restricted_quiz_counts');

  const unrestrictedCounts = db
    .select({
      quizId: quiz_attempts_db.quiz_id,
      submittedCount: countDistinct(quiz_attempts_db.user_id).as(
        'unrestricted_submitted_count',
      ),
    })
    .from(quiz_attempts_db)
    .innerJoin(
      quizzes_db,
      and(
        eq(quiz_attempts_db.quiz_id, quizzes_db.id),
        eq(quizzes_db.user_id, userId),
        eq(quizzes_db.accessibility, 'anyone'),
      ),
    )
    .where(eq(quiz_attempts_db.status, 'completed'))
    .groupBy(quiz_attempts_db.quiz_id)
    .as('unrestricted_quiz_counts');

  return { restrictedCounts, unrestrictedCounts };
}

export const UserQuizzesRepository = {
  //insert quiz to table
  async insertNewQuiz(data: QuizInputData, tx: QueryClient = db) {
    const [quiz] = await tx.insert(quizzes_db).values(data).returning({
      id: quizzes_db.id,
      userId: quizzes_db.user_id,
      quizTitle: quizzes_db.quiz_title,
      quizDescription: quizzes_db.quiz_description,
      shareToken: quizzes_db.share_token,
      accessibility: quizzes_db.accessibility,
      maxAttempts: quizzes_db.max_attempts,
      status: quizzes_db.status,
      dueDate: quizzes_db.due_date,
      misc: quizzes_db.misc,
      gradingDefaults: quizzes_db.grading_defaults,
    });
    return quiz ?? null;
  },

  //get all quizzes related to user
  async getAllUserQuizzes(
    userId: number,
    limit: number = 20,
    offset: number = 0,
    filters: QuizListFilters = {},
  ) {
    const quizzes = await db
      .select({
        id: quizzes_db.id,
        quizTitle: quizzes_db.quiz_title,
        description: quizzes_db.quiz_description,
        shareToken: quizzes_db.share_token,
        maxAttempts: quizzes_db.max_attempts,
        dueDate: quizzes_db.due_date,
        status: quizzes_db.status,
        accessibility: quizzes_db.accessibility,
        questionCount: countDistinct(questions_db.id),
        attemptCount: countDistinct(quiz_attempts_db.user_id),
        misc: quizzes_db.misc,
        gradingDefaults: quizzes_db.grading_defaults,
        // Aggregate class_id integers into a array of numbers
        classIds: sql<number[]>`
        COALESCE(
          json_agg(DISTINCT ${quiz_access_db.class_id}) 
          FILTER (WHERE ${quiz_access_db.class_id} IS NOT NULL), 
          '[]'::json
        )
      `.as('class_ids'),
      })
      .from(quizzes_db)
      .leftJoin(questions_db, eq(quizzes_db.id, questions_db.quiz_id))
      .leftJoin(quiz_access_db, eq(quizzes_db.id, quiz_access_db.quiz_id))
      .leftJoin(quiz_attempts_db, eq(quizzes_db.id, quiz_attempts_db.quiz_id))
      .where(buildQuizListWhere(userId, filters))
      .groupBy(quizzes_db.id)
      .orderBy(...quizListOrderBy(filters.sort))
      .limit(limit)
      .offset(offset);

    return quizzes ?? null;
  },

  //update quiz and return all data
  async updateQuizDataReturnAll(
    data: QuizUpdateData,
    quizId: number,
    tx: QueryClient = db,
  ) {
    const { misc, ...rest } = data;
    const [updated] = await tx
      .update(quizzes_db)
      .set({
        ...rest,
        misc: misc ? mergeJsonb(quizzes_db.misc, misc) : undefined,
      })
      .where(eq(quizzes_db.id, quizId))
      .returning();
    return updated ?? null;
  },

  // get quiz data and attempt count
  async getQuizInfo(token: string, userId: number) {
    const [result] = await db
      .select({
        id: quizzes_db.id,
        userId: quizzes_db.user_id,
        quizTitle: quizzes_db.quiz_title,
        quizDescription: quizzes_db.quiz_description,
        accessibility: quizzes_db.accessibility,
        shareToken: quizzes_db.share_token,
        maxAttempts: quizzes_db.max_attempts,
        status: quizzes_db.status,
        dueDate: quizzes_db.due_date,
        misc: quizzes_db.misc,
        totalAttempts: count(quiz_attempts_db.id),
        totalTimeLimit: sql<number>`(
          SELECT COALESCE(SUM(${questions_db.time_limit}), 0)
          FROM ${questions_db}
          WHERE ${questions_db.quiz_id} = ${quizzes_db.id}
        )`.mapWith(Number),
      })
      .from(quizzes_db)
      .leftJoin(
        quiz_attempts_db,
        and(
          eq(quiz_attempts_db.quiz_id, quizzes_db.id),
          eq(quiz_attempts_db.user_id, userId),
        ),
      )
      .where(eq(quizzes_db.share_token, token.toLowerCase()))
      .groupBy(quizzes_db.id);

    return result;
  },

  //get quiz by token, return quiz id
  async getQuizByToken(token: string | string[]) {
    const actualToken = Array.isArray(token) ? token[0] : token;
    if (!actualToken) return null;

    const [result] = await db
      .select({ id: quizzes_db.id })
      .from(quizzes_db)
      .where(eq(quizzes_db.share_token, actualToken.toLowerCase()));
    return result?.id ?? null;
  },

  //get quiz by id, return user id
  async getQuizById(quizId: number) {
    if (!quizId || Number.isNaN(quizId)) return null;

    const [result] = await db
      .select()
      .from(quizzes_db)
      .where(eq(quizzes_db.id, quizId));
    return result ?? null;
  },

  //get one quiz with question count and allowed class names (exam attempts page)
  async getQuizDetails(quizId: number) {
    if (!quizId || Number.isNaN(quizId)) return null;

    const [result] = await db
      .select({
        id: quizzes_db.id,
        title: quizzes_db.quiz_title,
        description: quizzes_db.quiz_description,
        shareToken: quizzes_db.share_token,
        maxAttempts: quizzes_db.max_attempts,
        dueDate: quizzes_db.due_date,
        createdAt: quizzes_db.created_at,
        status: quizzes_db.status,
        accessibility: quizzes_db.accessibility,
        questionCount: countDistinct(questions_db.id),
        // Aggregate allowed classes into [{ id, name }] (empty array when open)
        allowedClasses: sql<{ id: number; name: string }[]>`
        COALESCE(
          json_agg(DISTINCT jsonb_build_object(
            'id', ${classes_db.id}, 'name', ${classes_db.class_name}
          ))
          FILTER (WHERE ${quiz_access_db.class_id} IS NOT NULL),
          '[]'::json
        )
      `.as('allowed_classes'),
      })
      .from(quizzes_db)
      .leftJoin(questions_db, eq(quizzes_db.id, questions_db.quiz_id))
      .leftJoin(quiz_access_db, eq(quizzes_db.id, quiz_access_db.quiz_id))
      .leftJoin(classes_db, eq(quiz_access_db.class_id, classes_db.id))
      .where(eq(quizzes_db.id, quizId))
      .groupBy(quizzes_db.id);

    return result ?? null;
  },

  async countTotalQuizzes(userId: number, filters: QuizListFilters = {}) {
    const [result] = await db
      .select({ totalQuizzes: count(quizzes_db.id) })
      .from(quizzes_db)
      .where(buildQuizListWhere(userId, filters));
    return result ? result.totalQuizzes : 0;
  },

  async deleteQuiz(userId: number, quizId: number) {
    const [result] = await db
      .delete(quizzes_db)
      .where(and(eq(quizzes_db.user_id, userId), eq(quizzes_db.id, quizId)))
      .returning();

    return result ? { quizId: result.id } : null;
  },

  async countActiveExams(userId: number) {
    const [result] = await db
      .select({ activeExams: count(quizzes_db.id) })
      .from(quizzes_db)
      .where(
        and(
          eq(quizzes_db.user_id, userId),
          eq(quizzes_db.status, 'published'),
          gt(quizzes_db.due_date, new Date()),
        ),
      );
    return result ? result.activeExams : 0;
  },

  async countDraftQuizzes(userId: number) {
    const [result] = await db
      .select({ drafts: count(quizzes_db.id) })
      .from(quizzes_db)
      .where(
        and(eq(quizzes_db.user_id, userId), eq(quizzes_db.status, 'draft')),
      );
    return result?.drafts ?? 0;
  },

  async getAverageScoreUsingBestAttempts(userId: number) {
    const bestAttempts = db
      .select({
        quizId: quiz_attempts_db.quiz_id,
        studentId: quiz_attempts_db.user_id,
        bestScore: max(quiz_attempts_db.score).mapWith(Number).as('bestScore'),
      })
      .from(quiz_attempts_db)
      .innerJoin(quizzes_db, eq(quiz_attempts_db.quiz_id, quizzes_db.id))
      .where(
        and(
          eq(quizzes_db.user_id, userId),
          eq(quiz_attempts_db.status, 'completed'),
        ),
      )
      .groupBy(quiz_attempts_db.quiz_id, quiz_attempts_db.user_id)
      .as('best_attempts');

    const quizAverages = db
      .select({ average: avg(bestAttempts.bestScore).as('average') })
      .from(bestAttempts)
      .groupBy(bestAttempts.quizId)
      .as('quiz_averages');

    const [result] = await db
      .select({
        averageScore:
          sql<number>`COALESCE(ROUND(AVG(${quizAverages.average}), 1), 0)::float`.mapWith(
            Number,
          ),
      })
      .from(quizAverages);

    return result?.averageScore ?? 0;
  },

  async getActiveExams(userId: number, page: number = 1, pageSize: number = 5) {
    const now = new Date();
    const activeFilter = and(
      eq(quizzes_db.user_id, userId),
      eq(quizzes_db.status, 'published'),
      gt(quizzes_db.due_date, now),
    );
    const [{ total } = { total: 0 }] = await db
      .select({ total: count(quizzes_db.id) })
      .from(quizzes_db)
      .where(activeFilter);
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const currentPage = Math.min(Math.max(page, 1), totalPages);

    const { restrictedCounts, unrestrictedCounts } =
      getDashboardSubmissionCounts(userId);

    const items = await db
      .select({
        id: quizzes_db.id,
        quizTitle: quizzes_db.quiz_title,
        dueDate: quizzes_db.due_date,
        accessibility: quizzes_db.accessibility,
        assignedCount:
          sql<number>`case when ${quizzes_db.accessibility} = 'restricted' then coalesce(${restrictedCounts.assignedCount}, 0) else 0 end`.mapWith(
            Number,
          ),
        submittedCount:
          sql<number>`case when ${quizzes_db.accessibility} = 'restricted' then coalesce(${restrictedCounts.submittedCount}, 0) else coalesce(${unrestrictedCounts.submittedCount}, 0) end`.mapWith(
            Number,
          ),
      })
      .from(quizzes_db)
      .leftJoin(restrictedCounts, eq(restrictedCounts.quizId, quizzes_db.id))
      .leftJoin(
        unrestrictedCounts,
        eq(unrestrictedCounts.quizId, quizzes_db.id),
      )
      .where(activeFilter)
      .orderBy(asc(quizzes_db.due_date), asc(quizzes_db.id))
      .limit(pageSize)
      .offset((currentPage - 1) * pageSize);

    return {
      items,
      total,
      page: currentPage,
      pageSize,
      totalPages,
    };
  },

  // Student dashboard: one tab of quizzes visible to the student, paginated.
  // Scope = published quizzes assigned (restricted) to one of the student's
  // classes, plus 'anyone' quizzes the student has any attempt row on.
  // Counted attempts are completed + needs-review only (in-progress/grading
  // rows are ignored for the tab and the attempt count; they only set
  // hasInProgressAttempt). Aggregates live in subqueries so joining classes/
  // questions can't multiply attempt rows, and the tab filter, total count,
  // sort, and page slice all read the same derived per-quiz rows.
  async getStudentDashboardQuizzes(
    studentId: number,
    tab: StudentDashboardTab,
    page: number = 1,
    pageSize: number = 10,
  ) {
    const now = new Date();

    const buildPerQuiz = () => {
      const attemptAgg = db
        .select({
          quizId: quiz_attempts_db.quiz_id,
          attemptsUsed:
            sql<number>`count(*) FILTER (WHERE ${quiz_attempts_db.status} IN ('completed', 'needs-review'))::int`.as(
              'attemptsUsed',
            ),
          lastAttemptAt:
            sql<Date>`max(${quiz_attempts_db.created_at}) FILTER (WHERE ${quiz_attempts_db.status} IN ('completed', 'needs-review'))`.as(
              'lastAttemptAt',
            ),
          hasInProgressAttempt:
            sql<boolean>`coalesce(bool_or(${quiz_attempts_db.status} IN ('in-progress', 'grading')), false)`.as(
              'hasInProgressAttempt',
            ),
        })
        .from(quiz_attempts_db)
        .where(eq(quiz_attempts_db.user_id, studentId))
        .groupBy(quiz_attempts_db.quiz_id)
        .as('student_attempt_agg');

      // Highest-scoring completed attempt per quiz (its own score/raw/max,
      // not independent MAXes). Latest created_at breaks score ties.
      const rankedBest = db
        .select({
          quizId: quiz_attempts_db.quiz_id,
          score: quiz_attempts_db.score,
          rawScore: quiz_attempts_db.raw_score,
          maxPossibleScore: quiz_attempts_db.max_possible_score,
          rank: sql<number>`row_number() OVER (PARTITION BY ${quiz_attempts_db.quiz_id} ORDER BY ${quiz_attempts_db.score} DESC, ${quiz_attempts_db.created_at} DESC)::int`.as(
            'rank',
          ),
        })
        .from(quiz_attempts_db)
        .where(
          and(
            eq(quiz_attempts_db.user_id, studentId),
            eq(quiz_attempts_db.status, 'completed'),
          ),
        )
        .as('student_best_attempt_ranked');
      const bestAttempt = db
        .select({
          quizId: rankedBest.quizId,
          score: rankedBest.score,
          rawScore: rankedBest.rawScore,
          maxPossibleScore: rankedBest.maxPossibleScore,
        })
        .from(rankedBest)
        .where(eq(rankedBest.rank, 1))
        .as('student_best_attempt');

      const questionCounts = db
        .select({
          quizId: questions_db.quiz_id,
          questionCount:
            sql<number>`count(${questions_db.id})::int`.as('questionCount'),
        })
        .from(questions_db)
        .groupBy(questions_db.quiz_id)
        .as('student_question_counts');

      // First matching class = lowest class id among the student's enrolled
      // classes this quiz is assigned to (array_agg ordered by class id).
      const firstClass = db
        .select({
          quizId: quiz_access_db.quiz_id,
          className:
            sql<string>`(array_agg(${classes_db.class_name} ORDER BY ${classes_db.id}))[1]`.as(
              'className',
            ),
          subject:
            sql<string>`(array_agg(${classes_db.class_subject} ORDER BY ${classes_db.id}))[1]`.as(
              'subject',
            ),
        })
        .from(quiz_access_db)
        .innerJoin(
          students_classes_db,
          and(
            eq(students_classes_db.class_id, quiz_access_db.class_id),
            eq(students_classes_db.student_id, studentId),
          ),
        )
        .innerJoin(classes_db, eq(classes_db.id, quiz_access_db.class_id))
        .groupBy(quiz_access_db.quiz_id)
        .as('student_first_class');

      const assignedToStudent = exists(
        db
          .select({ one: sql`1` })
          .from(quiz_access_db)
          .innerJoin(
            students_classes_db,
            and(
              eq(students_classes_db.class_id, quiz_access_db.class_id),
              eq(students_classes_db.student_id, studentId),
            ),
          )
          .where(eq(quiz_access_db.quiz_id, quizzes_db.id)),
      );

      return db
        .select({
          id: quizzes_db.id,
          quizTitle: quizzes_db.quiz_title,
          shareToken: quizzes_db.share_token,
          className: firstClass.className,
          subject: firstClass.subject,
          teacherName:
            sql<string>`${users.first_name} || ' ' || ${users.last_name}`.as(
              'teacherName',
            ),
          dueDate: quizzes_db.due_date,
          questionCount:
            sql<number>`coalesce(${questionCounts.questionCount}, 0)`.as(
              'questionCount',
            ),
          attemptsUsed:
            sql<number>`coalesce(${attemptAgg.attemptsUsed}, 0)`.as(
              'attemptsUsed',
            ),
          maxAttempts: quizzes_db.max_attempts,
          lastAttemptAt: attemptAgg.lastAttemptAt,
          hasInProgressAttempt:
            sql<boolean>`coalesce(${attemptAgg.hasInProgressAttempt}, false)`.as(
              'hasInProgressAttempt',
            ),
          score: bestAttempt.score,
          rawScore: bestAttempt.rawScore,
          maxPossibleScore: bestAttempt.maxPossibleScore,
        })
        .from(quizzes_db)
        .innerJoin(users, eq(users.id, quizzes_db.user_id))
        .leftJoin(firstClass, eq(firstClass.quizId, quizzes_db.id))
        .leftJoin(questionCounts, eq(questionCounts.quizId, quizzes_db.id))
        .leftJoin(attemptAgg, eq(attemptAgg.quizId, quizzes_db.id))
        .leftJoin(bestAttempt, eq(bestAttempt.quizId, quizzes_db.id))
        .where(
          and(
            eq(quizzes_db.status, 'published'),
            // EXISTS for restricted (mirrors buildQuizListWhere): the
            // firstClass left join must not decide scope, and 'anyone'
            // quizzes have no access rows even if a stray one exists. An
            // 'anyone' quiz is in scope with ANY attempt row by this student
            // (attemptAgg is grouped per student over all statuses, so a
            // non-null quizId means at least one row exists — including
            // in-progress-only, which lands in To do with Start disabled).
            or(
              and(
                eq(quizzes_db.accessibility, 'restricted'),
                assignedToStudent,
              ),
              and(
                eq(quizzes_db.accessibility, 'anyone'),
                sql`${attemptAgg.quizId} IS NOT NULL`,
              ),
            ),
          ),
        )
        .as('student_dashboard_quizzes');
    };

    const tabFilterFor = (pq: ReturnType<typeof buildPerQuiz>) =>
      tab === 'todo'
        ? and(eq(pq.attemptsUsed, 0), gt(pq.dueDate, now))
        : tab === 'missed'
          ? and(eq(pq.attemptsUsed, 0), lte(pq.dueDate, now))
          : gt(pq.attemptsUsed, 0);

    const orderFor = (pq: ReturnType<typeof buildPerQuiz>) =>
      tab === 'todo'
        ? [asc(pq.dueDate), asc(pq.id)]
        : tab === 'missed'
          ? [desc(pq.dueDate), desc(pq.id)]
          : [desc(pq.lastAttemptAt), desc(pq.id)];

    const perQuizForCount = buildPerQuiz();
    const [{ total } = { total: 0 }] = await db
      .select({ total: sql<number>`count(*)::int`.as('total') })
      .from(perQuizForCount)
      .where(tabFilterFor(perQuizForCount));
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const currentPage = Math.min(Math.max(page, 1), totalPages);

    const perQuiz = buildPerQuiz();
    const items = await db
      .select({
        id: perQuiz.id,
        quizTitle: perQuiz.quizTitle,
        shareToken: perQuiz.shareToken,
        className: perQuiz.className,
        subject: perQuiz.subject,
        teacherName: perQuiz.teacherName,
        dueDate: perQuiz.dueDate,
        questionCount: perQuiz.questionCount,
        attemptsUsed: perQuiz.attemptsUsed,
        maxAttempts: perQuiz.maxAttempts,
        lastAttemptAt: perQuiz.lastAttemptAt,
        hasInProgressAttempt: perQuiz.hasInProgressAttempt,
        score: perQuiz.score,
        rawScore: perQuiz.rawScore,
        maxPossibleScore: perQuiz.maxPossibleScore,
      })
      .from(perQuiz)
      .where(tabFilterFor(perQuiz))
      .orderBy(...orderFor(perQuiz))
      .limit(pageSize)
      .offset((currentPage - 1) * pageSize);

    return { items, total, page: currentPage, pageSize, totalPages };
  },

  async getExpiringExams(
    userId: number,
    page: number = 1,
    pageSize: number = 5,
    hours: number = 72,
  ) {
    const now = new Date();
    const cutoff = new Date(now.getTime() + hours * 60 * 60 * 1000);
    const expiringFilter = and(
      eq(quizzes_db.user_id, userId),
      eq(quizzes_db.status, 'published'),
      gt(quizzes_db.due_date, now),
      lte(quizzes_db.due_date, cutoff),
    );
    const [{ total } = { total: 0 }] = await db
      .select({ total: count(quizzes_db.id) })
      .from(quizzes_db)
      .where(expiringFilter);
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const currentPage = Math.min(Math.max(page, 1), totalPages);
    const { restrictedCounts, unrestrictedCounts } =
      getDashboardSubmissionCounts(userId);
    const items = await db
      .select({
        id: quizzes_db.id,
        quizTitle: quizzes_db.quiz_title,
        dueDate: quizzes_db.due_date,
        accessibility: quizzes_db.accessibility,
        assignedCount:
          sql<number>`case when ${quizzes_db.accessibility} = 'restricted' then coalesce(${restrictedCounts.assignedCount}, 0) else 0 end`.mapWith(
            Number,
          ),
        submittedCount:
          sql<number>`case when ${quizzes_db.accessibility} = 'restricted' then coalesce(${restrictedCounts.submittedCount}, 0) else coalesce(${unrestrictedCounts.submittedCount}, 0) end`.mapWith(
            Number,
          ),
      })
      .from(quizzes_db)
      .leftJoin(restrictedCounts, eq(restrictedCounts.quizId, quizzes_db.id))
      .leftJoin(
        unrestrictedCounts,
        eq(unrestrictedCounts.quizId, quizzes_db.id),
      )
      .where(expiringFilter)
      .orderBy(asc(quizzes_db.due_date), asc(quizzes_db.id))
      .limit(pageSize)
      .offset((currentPage - 1) * pageSize);

    return {
      items,
      total,
      page: currentPage,
      pageSize,
      totalPages,
    };
  },
};
