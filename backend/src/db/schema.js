import {
  pgTable,
  serial,
  text,
  timestamp,
  varchar,
  integer,
  uuid,
  boolean,
  unique,
  index,
  vector,
  primaryKey,
  date,
  jsonb,
} from 'drizzle-orm/pg-core';
import { sql, relations } from 'drizzle-orm';

export const uploaded_files = pgTable('uploaded_files', {
  id: serial('id').primaryKey(),
  user_id: integer('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  filename: varchar('filename', { length: 255 }).notNull(),
  mime_type: varchar('mime_type', { length: 255 }).notNull(),
  file_size: integer('file_size').notNull(),
  storage_key: text('storage_key').notNull(),
  file_hash: varchar('file_hash', { length: 64 }).notNull(),
  extracted_text: text('extracted_text'),
  created_at: timestamp('created_at').defaultNow().notNull(),
});

export const questions_db = pgTable('questions_db', {
  id: serial('id').primaryKey(),
  quiz_id: integer('quiz_id')
    .notNull()
    .references(() => quizzes_db.id, { onDelete: 'cascade' }),
  question_text: text('question_text').notNull(),
  question_type: varchar('question_type', { length: 50 }).notNull(),
  time_limit: integer('time_limit').default(30), // in seconds
  correct_answer: text('correct_answer'),
  option_a: text('option_a'),
  option_b: text('option_b'),
  option_c: text('option_c'),
  option_d: text('option_d'),
  created_at: timestamp('created_at').defaultNow().notNull(),
});

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  user_id: uuid('user_id').unique().notNull().defaultRandom(),
  first_name: varchar('first_name', { length: 64 }).notNull(),
  last_name: varchar('last_name', { length: 64 }).notNull(),
  email: text('email').unique().notNull(),
  password_hash: varchar('password_hash', { length: 255 }).notNull(),
  role: text('role', { enum: ['student', 'teacher', 'admin'] })
    .default('student')
    .notNull(),
  is_verified: boolean('is_verified').default(false).notNull(),
  suspended_at: timestamp('suspended_at', { withTimezone: true }),
  created_at: timestamp('created_at').defaultNow().notNull(),
  updated_at: timestamp('updated_at')
    .defaultNow()
    .notNull()
    .$onUpdate(() => new Date()),
});

export const refresh_tokens = pgTable('refresh_tokens', {
  id: serial('id').primaryKey(),
  user_id: integer('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  token: text('token').notNull(),
  expires_at: timestamp('expires_at').notNull(),
  created_at: timestamp('created_at').defaultNow().notNull(),
  revoked: boolean('revoked').default(false),
});

export const quizzes_db = pgTable(
  'quizzes_db',
  {
    id: serial('id').primaryKey(),
    user_id: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    quiz_title: varchar('quiz_title', { length: 255 }).notNull(),
    quiz_description: text('quiz_description'),
    share_token: varchar('share_token', { length: 12 })
      .unique()
      .notNull()
      .default(sql`substring(md5(random()::text), 1, 12)`),
    max_attempts: integer('max_attempts').default(1).notNull(),
    accessibility: text('accessibility', { enum: ['anyone', 'restricted'] })
      .default('anyone')
      .notNull(),
    misc: jsonb('misc').default({ show_student_summary: false }).notNull(),
    status: text('status').notNull().default('draft'),
    due_date: timestamp('due_date', { withTimezone: true }).notNull(),
    created_at: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('quiz_token_idx').on(table.share_token)],
);

export const quiz_questions_db = pgTable(
  'quiz_questions_db',
  {
    id: serial('id').primaryKey(),
    quiz_id: integer('quiz_id')
      .references(() => quizzes_db.id, { onDelete: 'cascade' })
      .notNull(),
    question_id: integer('question_id')
      .references(() => questions_db.id, { onDelete: 'cascade' })
      .notNull(),
  },
  (table) => [
    // This index to speed up extraction of questions assigned  to the same quiz id
    index('quiz_id_idx').on(table.quiz_id),

    // Prevent the same question from being added to the same quiz twice
    unique('unique_quiz_question').on(table.quiz_id, table.question_id),
  ],
);

export const quiz_attempts_db = pgTable('quiz_attempts_db', {
  id: serial('id').primaryKey(),
  quiz_id: integer('quiz_id')
    .references(() => quizzes_db.id, { onDelete: 'cascade' })
    .notNull(),
  user_id: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  score: integer('score').default(0),
  raw_score: integer('raw_score').default(0),
  max_possible_score: integer('max_possible_score').default(0),
  status: text('status').default('completed'), // 'in-progress' or 'completed',
  attempt_remarks: text('attempt_remarks').default('none'),
  expires_at: timestamp('expires_at', { withTimezone: true }),
  created_at: timestamp('created_at').defaultNow().notNull(),
});

export const attempt_answers_db = pgTable(
  'attempt_answers_db',
  {
    id: serial('id').primaryKey(),
    quiz_id: integer('quiz_id')
      .notNull()
      .references(() => quizzes_db.id, { onDelete: 'cascade' }),
    attempt_id: integer('attempt_id')
      .notNull()
      .references(() => quiz_attempts_db.id, { onDelete: 'cascade' }),
    user_id: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    question_id: integer('question_id')
      .notNull()
      .references(() => questions_db.id, { onDelete: 'cascade' }),
    chosen_answer: text('chosen_answer'),
    correct_answer: text('correct_answer').notNull(),
    is_correct: boolean('is_correct').notNull().default(false),
    remarks: text('remarks'),
    points: integer('points').default(0),
    created_at: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    // Speed up the dashboard query
    index('attempt_answers_quiz_id_idx').on(table.quiz_id),

    // Speed up per-question aggregation
    index('attempt_answers_question_id_idx').on(table.question_id),

    // Prevent a student from submitting the same question twice in the same attempt
    unique('unique_attempt_question').on(table.attempt_id, table.question_id),
  ],
);

// document chunks table with vector
export const document_chunks_db = pgTable(
  'document_chunks_db',
  {
    id: serial('id').primaryKey(),
    document_id: integer('document_id')
      .references(() => uploaded_files.id, { onDelete: 'cascade' })
      .notNull(),
    user_id: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    content: text('content').notNull(),
    embedding: vector('embedding', { dimensions: 1024 }),
  },
  (table) => [
    index('embedding_idx').using(
      'hnsw',
      table.embedding.op('vector_cosine_ops'),
    ),
    index('document_chunks_user_document_idx').on(
      table.user_id,
      table.document_id,
    ),
  ],
);

// classes table
export const classes_db = pgTable(
  'classes_db',
  {
    id: serial('id').primaryKey(),
    teacher_id: integer('teacher_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    class_name: text('class_name').notNull(),
    class_subject: text('class_subject').notNull(),
    created_at: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('teacher_idx').on(table.teacher_id)],
);

// classes and students junction table
export const students_classes_db = pgTable(
  'students_classes_db',
  {
    id: serial('id').primaryKey(),
    class_id: integer('class_id')
      .references(() => classes_db.id, { onDelete: 'cascade' })
      .notNull(),
    student_id: integer('student_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
  },
  (table) => [
    index('class_junction_idx').on(table.class_id),
    index('student_junction_idx').on(table.student_id),
    unique().on(table.class_id, table.student_id),
  ],
);

// quiz access junction table
export const quiz_access_db = pgTable(
  'quiz_access_db',
  {
    quiz_id: integer('quiz_id')
      .references(() => quizzes_db.id, { onDelete: 'cascade' })
      .notNull(),
    class_id: integer('class_id')
      .references(() => classes_db.id, { onDelete: 'cascade' })
      .notNull(),
  },
  (table) => [
    primaryKey({
      name: 'quiz_access_pk',
      columns: [table.quiz_id, table.class_id],
    }),
  ],
);

// daily token usage per user (one row per user per day)
export const token_usage_db = pgTable(
  'token_usage_db',
  {
    id: serial('id').primaryKey(),
    user_id: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    usage_date: date('usage_date').notNull(),
    embedding_tokens: integer('embedding_tokens').notNull().default(0),
    generation_tokens: integer('generation_tokens').notNull().default(0),
  },
  (table) => [
    // required for the upsert, and prevents duplicate rows per day
    unique('unique_user_usage_date').on(table.user_id, table.usage_date),
  ],
);

// --RELATIONS

export const quizzesRelations = relations(quizzes_db, ({ many }) => ({
  quiz_questions_db: many(quiz_questions_db),
}));

export const questionsRelations = relations(questions_db, ({ many }) => ({
  quiz_questions_db: many(quiz_questions_db),
}));

export const quizQuestionsRelations = relations(
  quiz_questions_db,
  ({ one }) => ({
    quiz: one(quizzes_db, {
      fields: [quiz_questions_db.quiz_id],
      references: [quizzes_db.id],
    }),
    question: one(questions_db, {
      fields: [quiz_questions_db.question_id],
      references: [questions_db.id],
    }),
  }),
);
