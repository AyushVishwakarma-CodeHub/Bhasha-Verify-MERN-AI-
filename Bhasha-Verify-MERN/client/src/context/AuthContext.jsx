import React, { useState, useEffect, useCallback } from 'react';
import {
  authApi,
  clearSessionTokens,
  getCsrfToken,
  registerSessionExpiredHandler,
  setSessionTokens,
} from '../api/client';
import { AuthContext } from './useAuth';

export function AuthProvider({ children, skipInitialRefresh = false }) {
  const shouldRestore = !skipInitialRefresh && Boolean(getCsrfToken());
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(shouldRestore);

  const handleSessionExpired = useCallback(() => {
    clearSessionTokens();
    setUser(null);
  }, []);

  useEffect(() => {
    registerSessionExpiredHandler(handleSessionExpired);
    return () => registerSessionExpiredHandler(null);
  }, [handleSessionExpired]);

  useEffect(() => {
    if (!shouldRestore) return;

    let cancelled = false;
    const restoreSession = async () => {
      try {
        const data = await authApi.refresh();
        if (!cancelled) {
          setUser(data.user || null);
        }
      } catch {
        if (!cancelled) {
          clearSessionTokens();
          setUser(null);
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    };

    restoreSession();
    return () => {
      cancelled = true;
    };
  }, [shouldRestore]);

  const applyAuthSession = useCallback((data) => {
    setSessionTokens({
      accessToken: data.accessToken,
      csrfToken: data.csrfToken,
    });
    setUser(data.user);
    return data.user;
  }, []);

  const login = useCallback(
    async ({ email, password }) => {
      const res = await authApi.login({ email, password });
      return applyAuthSession(res.data);
    },
    [applyAuthSession]
  );

  const register = useCallback(
    async ({ fullName, email, password }) => {
      const res = await authApi.register({ fullName, email, password });
      return applyAuthSession(res.data);
    },
    [applyAuthSession]
  );

  const loginWithGoogle = useCallback(
    async (idToken) => {
      const res = await authApi.googleLogin(idToken);
      return applyAuthSession(res.data);
    },
    [applyAuthSession]
  );

  const refreshSession = useCallback(async () => {
    const data = await authApi.refresh();
    setUser(data.user || null);
    return data;
  }, []);

  const logout = useCallback(async () => {
    try {
      await authApi.logout();
    } catch {
      // Clear local session state even if network call fails
    } finally {
      clearSessionTokens();
      setUser(null);
    }
  }, []);

  const value = {
    user,
    isAuthenticated: Boolean(user),
    isAdmin: user?.role === 'admin',
    loading,
    login,
    register,
    loginWithGoogle,
    refreshSession,
    logout,
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
