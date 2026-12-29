import { and, eq, exists, inArray, lt, sql } from 'drizzle-orm';
import { type DB } from '../db/db.js';
import { attempt_answers_db, quiz_attempts_db } from '../db/schema.js';

export async function finalizeExpiredAttempts(db: DB) {
  const closed = await db
    .update(quiz_attempts_db)
    .set({
      status: 'completed',
      attempt_remarks: 'auto-closed (time expired)',
    })
    .where(
      and(
        eq(quiz_attempts_db.status, 'in-progress'),
        lt(quiz_attempts_db.expires_at, sql`now() - interval '30 seconds'`),
      ),
    )
    .returning({ id: quiz_attempts_db.id });

  // Sweep stale grading attempts: a 'grading' attempt (save-first submit
  // claimed it, then the request died) with at least one pending answer
  // older than 15 minutes. The attempt goes to needs-review (totals
  // untouched) and all of its pending answers are marked failed — points
  // and criteria_results stay null, never converted to 0. Fresh grading
  // attempts and non-grading attempts are not touched.
  const swept = await db
    .update(quiz_attempts_db)
    .set({
      status: 'needs-review',
      attempt_remarks:
        'Automated grading was interrupted. Attempt needs manual review by the teacher.',
    })
    .where(
      and(
        eq(quiz_attempts_db.status, 'grading'),
        exists(
          db
            .select({ one: sql`1` })
            .from(attempt_answers_db)
            .where(
              and(
                eq(attempt_answers_db.attempt_id, quiz_attempts_db.id),
                eq(attempt_answers_db.grading_status, 'pending'),
                lt(
                  attempt_answers_db.created_at,
                  sql`now() - interval '15 minutes'`,
                ),
              ),
            ),
        ),
      ),
    )
    .returning({ id: quiz_attempts_db.id });

  if (swept.length > 0) {
    await db
      .update(attempt_answers_db)
      .set({ grading_status: 'failed' })
      .where(
        and(
          inArray(
            attempt_answers_db.attempt_id,
            swept.map((row) => row.id),
          ),
          eq(attempt_answers_db.grading_status, 'pending'),
        ),
      );
  }

  return closed;
}
