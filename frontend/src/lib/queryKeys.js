/* One vocabulary for every cached endpoint (Phase 2.1 / F1).

   Each URL has exactly one key builder. Prefix keys (`all`) are what
   invalidations target, so an edit in the quiz maker also reaches the
   quizzes page even though they mount different queries. */

export const quizKeys = {
  all: ["quizzes"],
  // Every quiz-list cache (unpaginated + each page) shares this prefix.
  lists: ["quizzes", "list"],
  // list() = GET /api/quizzes (unpaginated)
  // list({ page, ...filters }) = GET /api/quizzes?limit=&offset=&filters… —
  // the sidebar's filters live IN the key (documents-list pattern), so each
  // filter combo is its own cache entry and one `quizKeys.lists` invalidation
  // still clears all of them; the quiz picker modal passes no filters.
  list: (params = null) => [...quizKeys.lists, params],
  detail: (id) => [...quizKeys.all, "detail", id],
  // ONE key for GET /api/quizzes/questions?quizId=… (was queryQuestions + quizQuestions)
  questions: (id) => [...quizKeys.all, id, "questions"],
  dashboard: (id) => [...quizKeys.all, id, "dashboard"],
};

export const classKeys = {
  all: ["classes"],
  list: ["classes", "list"],
  detail: (id) => [...classKeys.all, "detail", id],
  studentLookup: (classId, email) => [
    ...classKeys.all,
    "student-lookup",
    classId,
    email,
  ],
};

export const docKeys = {
  all: ["documents"],
  // list({ page, search, type, sort }) = paginated document picker with its
  // filters in the key, so each filter combo is its own cache entry and one
  // `docKeys.all` invalidation still clears all of them; the content sources
  // dropdown reads the whole list under allList.
  list: (params = null) => [...docKeys.all, "list", params],
  allList: ["documents", "list", "all"],
  content: (id) => [...docKeys.all, "content", id],
  download: (id) => [...docKeys.all, "download", id],
};

// Daily token budget: one cache for GET /api/token-usage, shared by the
// FileViewer (embedding) and QuestionEditor (generation) headers.
export const tokenUsageKeys = {
  all: ["token-usage"],
  usage: ["token-usage", "usage"],
};

export const attemptKeys = {
  all: ["attempts"],
  quiz: (token) => [...attemptKeys.all, "quiz", token],
  // Student results page: GET /api/student/quiz-access/:quizToken/summary
  // attemptId in the key: one cached summary per attempt (polling + retry)
  summary: (token, attemptId) => [...attemptKeys.all, "summary", token, attemptId],
  // Exam attempts page: exam metadata + full attempt list share the "exam"
  // prefix so one invalidation refreshes both.
  examDetail: (quizId) => [...attemptKeys.all, "exam", quizId],
  examList: (quizId) => [...attemptKeys.all, "exam", quizId, "list"],
  detail: (quizId, attemptId) => [
    ...attemptKeys.all,
    "exam",
    quizId,
    "attempt",
    attemptId,
  ],
};

// Teacher dashboard: stats + both paginated lists share `all`, so one
// invalidation refreshes the whole dashboard.
export const dashboardKeys = {
  all: ["dashboard"],
  stats: ["dashboard", "stats"],
  // list({ page }) = paginated exam list
  activeExams: (params = null) => [...dashboardKeys.all, "active-exams", params],
  expiring: (params = null) => [...dashboardKeys.all, "expiring", params],
};

// Student dashboard: every tab/page list shares `all`, so one invalidation
// refreshes whichever tab is visible.
export const studentDashboardKeys = {
  all: ["student-dashboard"],
  // list({ tab, page }) = GET /api/student/dashboard?tab=&page=
  list: (params = null) => [...studentDashboardKeys.all, "list", params],
};

// Admin panel: stats, every users-list page/tab, and the exams list share
// `all`, so one user mutation refreshes the stat cards and the visible list.
export const adminKeys = {
  all: ["admin"],
  stats: ["admin", "stats"],
  // users({ role, page, limit, verified }) = GET /admin/users?…
  users: (params = null) => [...adminKeys.all, "users", params],
  // exams({ page, limit }) = GET /admin/exams?…
  exams: (params = null) => [...adminKeys.all, "exams", params],
};
