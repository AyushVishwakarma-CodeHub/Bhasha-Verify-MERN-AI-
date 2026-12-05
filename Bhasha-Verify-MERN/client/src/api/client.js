import axios from 'axios';

function resolveApiBaseUrl() {
  if (
    typeof window !== 'undefined' &&
    window.location.hostname.endsWith('.vercel.app') &&
    import.meta.env.VITE_DISABLE_VERCEL_PROXY !== 'true'
  ) {
    return '';
  }
  return (import.meta.env.VITE_API_URL || '').replace(/\/$/, '');
}

const API_BASE_URL = resolveApiBaseUrl();
const CSRF_STORAGE_KEY = 'bv_csrf_token';

let inMemoryAccessToken = null;
let inMemoryCsrfToken = null;
let onSessionExpiredHandler = null;
let refreshPromise = null;

function readCsrfCookie() {
  if (typeof document === 'undefined') return null;
  const match = document.cookie
    .split('; ')
    .find((row) => row.startsWith('csrf_token='));
  return match ? decodeURIComponent(match.split('=')[1]) : null;
}

export function getAccessToken() {
  return inMemoryAccessToken;
}

export function getCsrfToken() {
  if (inMemoryCsrfToken) return inMemoryCsrfToken;
  const fromCookie = readCsrfCookie();
  if (fromCookie) return fromCookie;
  try {
    return typeof sessionStorage !== 'undefined'
      ? sessionStorage.getItem(CSRF_STORAGE_KEY)
      : null;
  } catch {
    return null;
  }
}

export function setSessionTokens({ accessToken, csrfToken }) {
  if (accessToken !== undefined) {
    inMemoryAccessToken = accessToken || null;
  }
  if (csrfToken !== undefined) {
    inMemoryCsrfToken = csrfToken || null;
    try {
      if (typeof sessionStorage !== 'undefined') {
        if (csrfToken) {
          sessionStorage.setItem(CSRF_STORAGE_KEY, csrfToken);
        } else {
          sessionStorage.removeItem(CSRF_STORAGE_KEY);
        }
      }
    } catch {
      // Ignore storage restrictions
    }
  }
}

export function clearSessionTokens() {
  inMemoryAccessToken = null;
  inMemoryCsrfToken = null;
  try {
    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.removeItem(CSRF_STORAGE_KEY);
    }
  } catch {
    // Ignore storage restrictions
  }
}

export function registerSessionExpiredHandler(handler) {
  onSessionExpiredHandler = handler;
}

export const apiClient = axios.create({
  baseURL: API_BASE_URL,
  withCredentials: true,
  timeout: 60000,
});

const AUTH_SKIP_REFRESH_PATHS = [
  '/api/auth/login',
  '/api/auth/register',
  '/api/auth/google',
  '/api/auth/refresh',
];

apiClient.interceptors.request.use((config) => {
  const token = getAccessToken();
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }

  const url = config.url || '';
  if (url.includes('/api/auth/refresh') || url.includes('/api/auth/logout')) {
    const csrf = getCsrfToken();
    if (csrf) {
      config.headers['X-CSRF-Token'] = csrf;
    }
  }

  return config;
});

export async function performTokenRefresh() {
  if (!refreshPromise) {
    const csrf = getCsrfToken();
    refreshPromise = axios
      .post(
        `${API_BASE_URL}/api/auth/refresh`,
        {},
        {
          withCredentials: true,
          headers: csrf ? { 'X-CSRF-Token': csrf } : {},
          timeout: 60000,
        }
      )
      .then((res) => {
        setSessionTokens({
          accessToken: res.data.accessToken,
          csrfToken: res.data.csrfToken,
        });
        return res.data;
      })
      .finally(() => {
        refreshPromise = null;
      });
  }
  return refreshPromise;
}

apiClient.interceptors.response.use(
  (response) => response,
  async (error) => {
    const originalRequest = error.config;
    const status = error.response?.status;
    const url = originalRequest?.url || '';

    const shouldSkip = AUTH_SKIP_REFRESH_PATHS.some((p) => url.includes(p));

    if (status === 401 && !originalRequest?._retry && !shouldSkip) {
      originalRequest._retry = true;
      try {
        const refreshed = await performTokenRefresh();
        originalRequest.headers.Authorization = `Bearer ${refreshed.accessToken}`;
        return apiClient(originalRequest);
      } catch (refreshError) {
        clearSessionTokens();
        if (onSessionExpiredHandler) {
          onSessionExpiredHandler();
        }
        return Promise.reject(refreshError);
      }
    }

    return Promise.reject(error);
  }
);

export const authApi = {
  register: (payload) => apiClient.post('/api/auth/register', payload),
  login: (payload) => apiClient.post('/api/auth/login', payload),
  googleLogin: (idToken) => apiClient.post('/api/auth/google', { idToken }),
  refresh: () => performTokenRefresh(),
  logout: () => apiClient.post('/api/auth/logout', {}),
  me: () => apiClient.get('/api/auth/me'),
};

export const scansApi = {
  scanText: (payload) => apiClient.post('/api/scans/text', payload),
  scanAudio: (formData) =>
    apiClient.post('/api/scans/audio', formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
      timeout: 60000,
    }),
  getHistory: (params) => apiClient.get('/api/scans', { params }),
  getById: (id) => apiClient.get(`/api/scans/${encodeURIComponent(id)}`),
  getAnalytics: (scope = 'personal') =>
    apiClient.get('/api/analytics', { params: { scope } }),
};

export const userApi = {
  requestDelete: (reason) =>
    apiClient.post('/api/user/request-delete', reason ? { reason } : {}),
};

export const adminApi = {
  getUsers: () => apiClient.get('/api/admin/users'),
  getDeletionRequests: (status) =>
    apiClient.get('/api/admin/deletion-requests', {
      params: status ? { status } : undefined,
    }),
  deleteUser: (userId) =>
    apiClient.post('/api/admin/delete-user', { userId }),
};

export const whatsappApi = {
  getStatus: () => apiClient.get('/api/webhooks/whatsapp/status'),
  simulate: (message) =>
    apiClient.post('/api/webhooks/whatsapp/simulate', { message }),
};

