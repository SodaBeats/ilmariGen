import { apiRequest } from "../../../lib/api.js";

// Maps one server item (quizTitle) to the exact shape StudentQuizCard
// consumes; `anyone` quizzes arrive with className/subject null and
// needs-review-only quizzes with null score fields — both pass through.
function mapDashboardQuiz(item) {
  return {
    id: item.id,
    title: item.quizTitle,
    shareToken: item.shareToken,
    className: item.className,
    subject: item.subject,
    teacherName: item.teacherName,
    dueDate: item.dueDate,
    questionCount: item.questionCount,
    attemptsUsed: item.attemptsUsed,
    maxAttempts: item.maxAttempts,
    lastAttemptAt: item.lastAttemptAt,
    hasInProgressAttempt: item.hasInProgressAttempt,
    score: item.score,
    rawScore: item.rawScore,
    maxPossibleScore: item.maxPossibleScore,
  };
}

export const studentDashboardApi = {
  async fetchDashboard({ tab, page = 1 } = {}) {
    const params = new URLSearchParams({ tab, page: String(page) });
    const data = await apiRequest(`/api/student/dashboard?${params}`, {}, {
      fallbackMessage: "Failed to load quizzes",
    });
    return {
      items: (data.items ?? []).map(mapDashboardQuiz),
      total: data.total,
      page: data.page,
      totalPages: data.totalPages,
    };
  },

  // Same POST the token page uses: creates the in-progress attempt row
  // server-side and returns the quiz's shareToken to navigate to.
  startQuiz(shareToken) {
    return apiRequest(
      "/api/student/quiz-access",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token: shareToken }),
      },
      { fallbackMessage: "Failed to start quiz" },
    );
  },
};
