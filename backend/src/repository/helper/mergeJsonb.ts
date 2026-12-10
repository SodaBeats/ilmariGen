import { sql, type AnyColumn } from 'drizzle-orm';

export const mergeJsonb = (column: AnyColumn, patch: object) =>
  sql`${column} || ${JSON.stringify(patch)}::jsonb`;
