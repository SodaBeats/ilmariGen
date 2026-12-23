// src/tests/integration/setup/testTables.js
//
// Shared table list for globalSetup and globalTeardown.
//
// WHY THIS FILE EXISTS:
//   Both files used to keep their own hardcoded TRUNCATE lists and they
//   drifted (teardown was missing attempt_answers_db and document_chunks_db;
//   both missed classes_db, students_classes_db, quiz_access_db and
//   token_usage_db). One constant, two call sites — no more drift.
//
// WHY IT IS .js AND NOT .ts:
//   globalSetup/globalTeardown are loaded by Jest outside the module
//   registry where moduleNameMapper (which maps './x.js' → './x.ts') applies,
//   so their relative imports are resolved by native Node ESM — the target
//   file must exist on disk with the exact specifier. That is also why
//   ../db/schema.js is a .js file. Keep this file dependency-free
//   (drizzle-orm only): it must never reach src/db/db.ts or src/server.js,
//   which would load backend/.env before .env.test (dotenv never overrides)
//   and risk pointing the wipe at the wrong database.

import { sql } from 'drizzle-orm';

/**
 * Every table in src/db/schema.js. TRUNCATE ... CASCADE would also reach
 * tables that reference these via FK, but the list is kept explicit so a
 * future FK-less table is still wiped.
 * @type {readonly string[]}
 */
export const TEST_TABLES = [
  'uploaded_files',
  'questions_db',
  'users',
  'refresh_tokens',
  'quizzes_db',
  // 'quiz_questions_db' was dropped from schema.js in 2f40027 — never list
  // a table here that drizzle-kit push would have removed, or TRUNCATE fails
  // in globalSetup (seen 2026-12-23: whole int suite died before test 1).
  'quiz_attempts_db',
  'attempt_answers_db',
  'document_chunks_db',
  'classes_db',
  'students_classes_db',
  'quiz_access_db',
  'token_usage_db',
];

// Shared TRUNCATE statement — RESTART IDENTITY CASCADE resets sequences too.
export const truncateTestTables = sql`
  TRUNCATE TABLE
    ${sql.join(TEST_TABLES.map((table) => sql.identifier(table)), sql`, `)}
  RESTART IDENTITY CASCADE;
`;
