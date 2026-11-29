import { lazy, Suspense } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { isConfigured } from './lib/supabase.js';
import { AuthProvider, useAuth } from './lib/auth.jsx';
import { ToastProvider, Loading, ErrorBoundary } from './components/ui.jsx';
import Layout from './components/Layout.jsx';

const Login = lazy(() => import('./pages/Login.jsx'));
const Account = lazy(() => import('./pages/Account.jsx'));
const StudentHome = lazy(() => import('./pages/student/Home.jsx'));
const StudentCourse = lazy(() => import('./pages/student/Course.jsx'));
const TakeQuiz = lazy(() => import('./pages/student/TakeQuiz.jsx'));
const ReviewQuiz = lazy(() => import('./pages/student/ReviewQuiz.jsx'));
const Grades = lazy(() => import('./pages/student/Grades.jsx'));
const ThesisPortal = lazy(() => import('./pages/student/ThesisPortal.jsx'));
const Dashboard = lazy(() => import('./pages/lecturer/Dashboard.jsx'));
const ManageCourse = lazy(() => import('./pages/lecturer/ManageCourse.jsx'));
const LabsHub = lazy(() => import('./pages/lecturer/LabsHub.jsx'));
const ThesisHub = lazy(() => import('./pages/lecturer/ThesisHub.jsx'));
const QuizBuilder = lazy(() => import('./pages/lecturer/QuizBuilder.jsx'));
const QuizResults = lazy(() => import('./pages/lecturer/QuizResults.jsx'));
const AssignmentMarking = lazy(() => import('./pages/lecturer/AssignmentMarking.jsx'));
const VerifyTranscript = lazy(() => import('./pages/VerifyTranscript.jsx'));
const ExternalExaminerPortal = lazy(() => import('./pages/ExternalExaminerPortal.jsx'));

function NotConfigured() {
  return (
    <div className="auth-main" style={{ minHeight: '100vh' }}>
      <div className="card stack" style={{ maxWidth: 560 }}>
        <h1>PSCM E-class is almost ready</h1>
        <p className="muted">
          The site cannot find its connection settings. Add <span className="mono">VITE_SUPABASE_URL</span>,{' '}
          <span className="mono">VITE_SUPABASE_ANON_KEY</span> and <span className="mono">VITE_STUDENT_EMAIL_BASE</span>{' '}
          as environment variables (see SETUP.md, step 5), then redeploy.
        </p>
      </div>
    </div>
  );
}

function Gate() {
  const { session, profile, loading, profileError, isLecturer, isStaff, signOut } = useAuth();
  if (loading) return <Loading label="Opening PSCM E-class…" />;

  if (!session) {
    return (
      <Suspense fallback={<Loading label="Opening PSCM E-class…" />}>
        <Routes>
          <Route path="/login" element={<Login mode="signin" />} />
          <Route path="/activate" element={<Login mode="activate" />} />
          <Route path="/staff" element={<Login mode="staff" />} />
          <Route path="/verify/:code" element={<VerifyTranscript />} />
          <Route path="/examine/:token" element={<ExternalExaminerPortal />} />
          <Route path="*" element={<Navigate to="/login" replace />} />
        </Routes>
      </Suspense>
    );
  }

  if (!profile) {
    return (
      <div className="auth-main" style={{ minHeight: '100vh' }}>
        <div className="card stack" style={{ maxWidth: 480 }}>
          <h1>Account not ready</h1>
          <p className="muted">{profileError || 'Loading your profile…'}</p>
          <button type="button" className="btn" onClick={signOut}>
            Sign out
          </button>
        </div>
      </div>
    );
  }

  return (
    <ErrorBoundary>
      <Suspense fallback={<Loading label="Loading page…" />}>
        <Routes>
          {!isStaff && <Route path="/quiz/:attemptId" element={<ErrorBoundary><TakeQuiz /></ErrorBoundary>} />}
          <Route path="/verify/:code" element={<VerifyTranscript />} />
          <Route path="/examine/:token" element={<ExternalExaminerPortal />} />
          <Route element={<Layout />}>
            {isStaff ? (
              <>
                <Route index element={<Dashboard />} />
                <Route path="teach/labs" element={<LabsHub />} />
                <Route path="teach/thesis" element={<ThesisHub />} />
                <Route path="teach/course/:courseId" element={<ManageCourse />} />
                <Route path="teach/quiz/:quizId" element={<QuizBuilder />} />
                <Route path="teach/quiz/:quizId/results" element={<QuizResults />} />
                <Route path="teach/assignment/:assignmentId" element={<AssignmentMarking />} />
              </>
            ) : (
              <>
                <Route index element={<StudentHome />} />
                <Route path="course/:courseId" element={<StudentCourse />} />
                <Route path="review/:attemptId" element={<ReviewQuiz />} />
                <Route path="grades" element={<Grades />} />
                <Route path="thesis" element={<ThesisPortal />} />
              </>
            )}
            <Route path="account" element={<Account />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Route>
        </Routes>
      </Suspense>
    </ErrorBoundary>
  );
}

export default function App() {
  if (!isConfigured) return <NotConfigured />;
  return (
    <ToastProvider>
      <AuthProvider>
        <Gate />
      </AuthProvider>
    </ToastProvider>
  );
}
