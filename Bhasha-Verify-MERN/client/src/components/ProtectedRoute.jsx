import React from 'react';
import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { Activity } from 'lucide-react';
import { useAuth } from '../context/useAuth';

export default function ProtectedRoute({ requireAdmin = false }) {
  const { isAuthenticated, isAdmin, loading } = useAuth();
  const location = useLocation();

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center flex-col gap-3 bg-dark">
        <Activity className="animate-spin text-neon-green" size={36} />
        <p className="text-gray-400 text-sm tracking-wider uppercase">
          Verifying session...
        </p>
      </div>
    );
  }

  if (!isAuthenticated) {
    return <Navigate to="/auth" replace state={{ from: location }} />;
  }

  if (requireAdmin && !isAdmin) {
    return <Navigate to="/scanner" replace />;
  }

  return <Outlet />;
}
