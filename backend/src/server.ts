import express from 'express';
import type { Request, Response, NextFunction } from 'express';
import { ipRateLimiter } from './middlewares/ipBasedRateLimiter.middleware.js';
import cors from 'cors';
import multer from 'multer';
import cookieParser from 'cookie-parser';
import healthRoutes from './routes/health.js';
import uploadRoutes from './routes/teacher-upload.route.js';
import questionRoute from './routes/teacher-question.route.js';
import loginRoute from './routes/login.route.js';
import signupRoute from './routes/signup.route.js';
import refreshRoute from './routes/refresh.route.js';
import logoutRoute from './routes/logout.route.js';
import documentRoute from './routes/document.route.js';
import tokenUsageRoute from './routes/tokenUsage.route.js';
import quizzesRoute from './routes/teacher-quiz.route.js';
import quizAccessRoute from './routes/quizAccess.route.js';
import quizSubmitRoute from './routes/quizSubmit.route.js';
import studentDashboardRoute from './routes/student-dashboard.route.js';
import classesRoute from './routes/teacher-classes.route.js';
import dashboardRoute from './routes/teacher-dashboards.route.js';
import adminRoute from './routes/admin.route.js';
import { isSdkServiceError } from './lib/bucketClient.js';

const app = express();

interface AppError extends Error {
  status?: number;
  code?: string;
}

//allowing react and express to communicate
app.use(
  cors({
    origin: process.env.CORS_ORIGIN || 'http://localhost:5173', // React dev server
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS', 'PATCH'],
    allowedHeaders: ['Content-Type', 'Authorization'],
  }),
);

app.use(ipRateLimiter(60, 2000)); // Ip-based Rate Limiter

app.use(express.json()); // middleware for parsing json
app.use(cookieParser()); //middleware for parsing cookies (refresh/access)

// health
app.use('/api', healthRoutes);

//API
app.use('/api/upload', uploadRoutes); // teacher route: file uploads
app.use('/api/questions', questionRoute); // teacher route: manually made questions
app.use('/api/documents', documentRoute); // teacher route: getting/deleting documents
app.use('/api/token-usage', tokenUsageRoute); // teacher route: daily token budget usage
app.use('/api/quizzes', quizzesRoute); // teacher route: for making/updating/getting/deleting quizzes
app.use('/api/classes', classesRoute); // teacher route: for making/updating/getting/deleting classes
app.use('/api/dashboard', dashboardRoute); // teacher route: for fetching home dashboard data
app.use('/api/student/quiz-access', quizAccessRoute); //student route: inputting token and adding attempt
app.use('/api/student/quiz-submit', quizSubmitRoute); //student route: fetch quiz data and submitting quiz attempt
app.use('/api/student/dashboard', studentDashboardRoute); //student route: dashboard tabs (todo/completed/missed)

//Admin
app.use('/admin', adminRoute);

//Auth
app.use('/auth/login', loginRoute);
app.use('/auth/signup', signupRoute);
app.use('/auth/logout', logoutRoute);
app.use('/auth/refresh', refreshRoute);

//Central Error Handler
app.use((err: AppError, req: Request, res: Response, next: NextFunction) => {
  if (err instanceof multer.MulterError) {
    if (err.code === 'LIMIT_FILE_SIZE') {
      return res.status(413).json({ error: 'File too large (max 2MB)' });
    }
    if (err.code === 'LIMIT_FILE_COUNT') {
      return res.status(400).json({ error: 'Only one file allowed' });
    }
  }

  if (isSdkServiceError(err)) {
    console.error(err);
    return res.status(err.$metadata?.httpStatusCode || 500).json({
      success: false,
      error:
        'Something went wrong with the file storage. Please try again later',
    });
  }

  if (err.code === 'INVALID_FILE_TYPE') {
    return res.status(400).json({ error: err.message });
  }

  console.error(err);
  const status = err.status || 500;
  res.status(status).json({
    message: err.message || 'Internal Server Error',
    error: err.message || 'Internal Server Error',
  });
});

export default app;
