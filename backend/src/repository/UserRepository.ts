import { and, eq, ilike, isNull, or, sql } from 'drizzle-orm';
import type { InferInsertModel } from 'drizzle-orm';
import { db } from '../db/db.js';
import { students_classes_db, users } from '../db/schema.js';

type UserRegistrationData = Omit<
  InferInsertModel<typeof users>,
  'id' | 'user_id' | 'created_at' | 'updated_at'
>;

export const UserRepository = {
  //find user by email
  async selectUserByEmail(email: string) {
    const [result] = await db
      .select({
        id: users.id,
        userId: users.user_id,
        firstName: users.first_name,
        lastName: users.last_name,
        email: users.email,
        passwordHash: users.password_hash,
        role: users.role,
        suspendedAt: users.suspended_at,
        isVerified: users.is_verified,
      })
      .from(users)
      .where(sql`lower(${users.email}) = lower(${email.trim()})`);
    return result ?? null;
  },

  async searchStudents(search: string, classId: number, limit = 10) {
    const pattern = `%${search.trim()}%`;
    const fullName = sql<string>`${users.first_name} || ' ' || ${users.last_name}`;

    return db
      .select({
        id: users.id,
        firstName: users.first_name,
        lastName: users.last_name,
        email: users.email,
        alreadyInClass: sql<boolean>`(${students_classes_db.id} is not null)`,
      })
      .from(users)
      .leftJoin(
        students_classes_db,
        and(
          eq(students_classes_db.student_id, users.id),
          eq(students_classes_db.class_id, classId),
        ),
      )
      .where(
        and(
          eq(users.role, 'student'),
          isNull(users.suspended_at),
          or(
            ilike(users.first_name, pattern),
            ilike(users.last_name, pattern),
            ilike(fullName, pattern),
            ilike(users.email, pattern),
          ),
        ),
      )
      .limit(limit);
  },

  //select a user by email (unique)
  async checkEmailUniqueness(email: string) {
    const result = await db.select().from(users).where(eq(users.email, email));
    return result;
  },

  //register user
  async registerUser(data: UserRegistrationData) {
    await db.insert(users).values(data);
  },

  //find user by refresh token
  async findRefreshTokenOwner(tokenUserId: number) {
    const [result] = await db
      .select()
      .from(users)
      .where(eq(users.id, tokenUserId));
    return result;
  },
};
