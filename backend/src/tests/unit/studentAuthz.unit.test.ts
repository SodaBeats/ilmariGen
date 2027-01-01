// verifyStudent (middlewares/studentAuthz.middleware.ts): role → suspension
// gates, mirroring teacherAuthz.unit.test.ts. Unlike verifyTeacher there is
// no isVerified gate — students are not verified by admins, so an unverified
// student still passes (locked by the last case).

import type { Request, Response, NextFunction } from 'express';
import { verifyStudent } from '../../middlewares/studentAuthz.middleware.js';

interface MockResponse {
  res: Response;
  statusCode: () => number;
  body: () => unknown;
}

function makeRes(): MockResponse {
  const state = { statusCode: 0, body: undefined as unknown };
  const res = {
    status(code: number) {
      state.statusCode = code;
      return res;
    },
    json(payload: unknown) {
      state.body = payload;
      return res;
    },
  } as unknown as Response;

  return {
    res,
    statusCode: () => state.statusCode,
    body: () => state.body,
  };
}

function makeReq(user: Record<string, unknown>): Request {
  return {
    user: {
      id: 1,
      email: 'student@test.com',
      role: 'student',
      status: 'active',
      isVerified: false,
      ...user,
    },
  } as unknown as Request;
}

function run(user: Record<string, unknown>) {
  const { res, statusCode, body } = makeRes();
  let nextCalls = 0;
  const next: NextFunction = () => {
    nextCalls += 1;
  };

  verifyStudent(makeReq(user), res, next);

  return { nextCalls, statusCode: statusCode(), body: body() };
}

describe('verifyStudent', () => {
  it('blocks a teacher with 403 Forbidden action', () => {
    const result = run({ role: 'teacher', isVerified: true });

    expect(result.nextCalls).toBe(0);
    expect(result.statusCode).toBe(403);
    expect(result.body).toEqual({ success: false, message: 'Forbidden action' });
  });

  it('blocks an admin with 403 Forbidden action', () => {
    const result = run({ role: 'admin' });

    expect(result.nextCalls).toBe(0);
    expect(result.statusCode).toBe(403);
    expect(result.body).toEqual({ success: false, message: 'Forbidden action' });
  });

  it('blocks a suspended student with 403 Account Suspended', () => {
    const result = run({ status: 'suspended' });

    expect(result.nextCalls).toBe(0);
    expect(result.statusCode).toBe(403);
    expect(result.body).toEqual({ success: false, message: 'Account Suspended' });
  });

  it('reports the role failure before suspension when both apply', () => {
    const result = run({ role: 'teacher', status: 'suspended' });

    expect(result.nextCalls).toBe(0);
    expect(result.statusCode).toBe(403);
    expect(result.body).toEqual({ success: false, message: 'Forbidden action' });
  });

  it('lets an active student through — including an unverified one', () => {
    const result = run({});

    expect(result.nextCalls).toBe(1);
    expect(result.statusCode).toBe(0); // no res.status() call happened
    expect(result.body).toBeUndefined();
  });
});
