import React, { Suspense, lazy } from 'react';
import { BrowserRouter as Router, Routes, Route, Navigate } from 'react-router-dom';
import { AuthProvider } from './context/AuthContext';
import ProtectedRoute from './components/ProtectedRoute';
import WhatsAppFAB from './components/WhatsAppFAB';

const Landing = lazy(() => import('./pages/Landing'));
const Auth = lazy(() => import('./pages/Auth'));
const DeveloperInfo = lazy(() => import('./pages/DeveloperInfo'));
const Privacy = lazy(() => import('./pages/Privacy'));
const Terms = lazy(() => import('./pages/Terms'));
const Home = lazy(() => import('./pages/Home'));
const Result = lazy(() => import('./pages/Result'));
const AdminDashboard = lazy(() => import('./pages/AdminDashboard'));

function RouteLoader() {
  return (
    <div className="min-h-screen flex items-center justify-center bg-dark">
      <div className="w-10 h-10 border-4 border-neon-green/30 border-t-neon-green rounded-full animate-spin" />
    </div>
  );
}

export function AppRoutes() {
  return (
    <div className="relative min-h-screen bg-dark">
      <div className="absolute top-[-10%] left-[-10%] w-[40%] h-[40%] bg-neon-green/10 rounded-full blur-[120px] pointer-events-none" />
      <div className="absolute bottom-[-10%] right-[-10%] w-[40%] h-[40%] bg-neon-red/10 rounded-full blur-[120px] pointer-events-none" />

      <div className="relative z-10">
        <Suspense fallback={<RouteLoader />}>
          <Routes>
            <Route path="/" element={<Landing />} />
            <Route path="/auth" element={<Auth />} />
            <Route path="/developer" element={<DeveloperInfo />} />
            <Route path="/privacy" element={<Privacy />} />
            <Route path="/terms" element={<Terms />} />

            <Route element={<ProtectedRoute />}>
              <Route path="/scanner" element={<Home />} />
              <Route path="/result" element={<Result />} />
              <Route path="/result/:id" element={<Result />} />
              <Route path="/admin" element={<AdminDashboard />} />
            </Route>
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </Suspense>
      </div>

      <WhatsAppFAB />
    </div>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <Router>
        <AppRoutes />
      </Router>
    </AuthProvider>
  );
}
