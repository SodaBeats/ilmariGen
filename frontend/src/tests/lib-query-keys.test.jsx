import { describe, it, expect } from "vitest";
import {
  attemptKeys,
  classKeys,
  dashboardKeys,
  docKeys,
  quizKeys,
} from "../lib/queryKeys.js";

const startsWith = (key, prefix) =>
  JSON.stringify(key.slice(0, prefix.length)) === JSON.stringify(prefix);

describe("lib/queryKeys — invalidation prefixes", () => {
  it("puts every quiz list variant under the shared lists prefix", () => {
    expect(startsWith(quizKeys.list(), quizKeys.lists)).toBe(true);
    expect(startsWith(quizKeys.list({ page: 2 }), quizKeys.lists)).toBe(true);
    // Unpaginated and paginated are distinct caches but share invalidation.
    expect(quizKeys.list()).not.toEqual(quizKeys.list({ page: 2 }));
  });

  it("puts questions/dashboard under quizKeys.all", () => {
    expect(startsWith(quizKeys.questions(7), quizKeys.all)).toBe(true);
    expect(startsWith(quizKeys.dashboard(7), quizKeys.all)).toBe(true);
  });

  it("keeps class list, document content, and attempt keys under their all prefixes", () => {
    expect(startsWith(classKeys.list, classKeys.all)).toBe(true);
    expect(startsWith(docKeys.content(3), docKeys.all)).toBe(true);
    expect(startsWith(docKeys.list({ page: 1 }), docKeys.all)).toBe(true);
    // Each filter combo is a distinct cache sharing one invalidation prefix.
    expect(docKeys.list({ page: 1, search: "bio" })).not.toEqual(
      docKeys.list({ page: 1 }),
    );
    expect(startsWith(attemptKeys.quiz("TOKEN"), attemptKeys.all)).toBe(true);
    // Exam-attempts page: detail + list are distinct caches sharing one
    // invalidation prefix (list nests under detail).
    expect(startsWith(attemptKeys.examDetail(7), attemptKeys.all)).toBe(true);
    expect(startsWith(attemptKeys.examList(7), attemptKeys.all)).toBe(true);
    expect(attemptKeys.examList(7)).not.toEqual(attemptKeys.examDetail(7));
    // Per-attempt detail nests under the exam prefix too (shared invalidation)
    // but stays a distinct cache per attempt.
    expect(startsWith(attemptKeys.detail(7, 99), attemptKeys.all)).toBe(true);
    expect(attemptKeys.detail(7, 99)).not.toEqual(attemptKeys.detail(7, 100));
  });

  it("keeps dashboard stats and both paginated lists under dashboardKeys.all", () => {
    expect(startsWith(dashboardKeys.stats, dashboardKeys.all)).toBe(true);
    expect(
      startsWith(dashboardKeys.activeExams({ page: 2 }), dashboardKeys.all),
    ).toBe(true);
    expect(startsWith(dashboardKeys.expiring({ page: 1 }), dashboardKeys.all)).toBe(
      true,
    );
    // Distinct caches per page and per list, shared invalidation prefix.
    expect(dashboardKeys.activeExams({ page: 1 })).not.toEqual(
      dashboardKeys.activeExams({ page: 2 }),
    );
    expect(dashboardKeys.activeExams({ page: 1 })).not.toEqual(
      dashboardKeys.expiring({ page: 1 }),
    );
  });
});
