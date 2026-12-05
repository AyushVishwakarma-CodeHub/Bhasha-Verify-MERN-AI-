import React from 'react';
import { describe, test, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { AuthProvider } from '../context/AuthContext';
import { useAuth } from '../context/useAuth';
import ProtectedRoute from '../components/ProtectedRoute';
import RiskHighlights from '../components/RiskHighlights';
import UrlPreview from '../components/UrlPreview';
import RAGVerificationCard from '../components/RAGVerificationCard';
import Auth from '../pages/Auth';
import Home from '../pages/Home';
import Result from '../pages/Result';
import AdminDashboard from '../pages/AdminDashboard';
import Landing from '../pages/Landing';
import WhatsAppFAB from '../components/WhatsAppFAB';
import {
  apiClient,
  authApi,
  scansApi,
  adminApi,
  whatsappApi,
  clearSessionTokens,
  setSessionTokens,
} from '../api/client';

// Mock Recharts ResponsiveContainer so JSDOM renders charts cleanly without layout dimensions
vi.mock('recharts', async () => {
  const actual = await vi.importActual('recharts');
  return {
    ...actual,
    ResponsiveContainer: ({ children }) => (
      <div data-testid="responsive-chart">{children}</div>
    ),
  };
});

beforeEach(() => {
  vi.restoreAllMocks();
  clearSessionTokens();
  localStorage.clear();
  sessionStorage.clear();
});

describe('1. Authentication Context & Credential Hygiene', () => {
  test('Login stores user in memory and never stores passwords or tokens in localStorage', async () => {
    vi.spyOn(authApi, 'login').mockResolvedValueOnce({
      data: {
        success: true,
        accessToken: 'jwt-access-123',
        csrfToken: 'csrf-token-456',
        user: {
          _id: 'u1',
          fullName: 'Aarav',
          email: 'aarav@example.com',
          role: 'user',
        },
      },
    });

    function AuthProbe() {
      const { user, isAuthenticated, login } = useAuth();
      return (
        <div>
          <span data-testid="auth-state">{isAuthenticated ? user.email : 'anon'}</span>
          <button
            type="button"
            onClick={() =>
              login({ email: 'aarav@example.com', password: 'SecretPassword123!' })
            }
          >
            Do Login
          </button>
        </div>
      );
    }

    render(
      <AuthProvider skipInitialRefresh>
        <AuthProbe />
      </AuthProvider>
    );

    expect(screen.getByTestId('auth-state')).toHaveTextContent('anon');
    fireEvent.click(screen.getByText('Do Login'));

    await waitFor(() => {
      expect(screen.getByTestId('auth-state')).toHaveTextContent(
        'aarav@example.com'
      );
    });

    expect(localStorage.length).toBe(0);
    expect(sessionStorage.getItem('bv_csrf_token')).toBe('csrf-token-456');
    expect(JSON.stringify(sessionStorage)).not.toContain('SecretPassword123!');
    expect(JSON.stringify(sessionStorage)).not.toContain('jwt-access-123');
  });
});

describe('2. Login Flow & 401 Refresh-Token Rotation', () => {
  test('Auth page submits login credentials and navigates to /scanner', async () => {
    vi.spyOn(authApi, 'login').mockResolvedValueOnce({
      data: {
        success: true,
        accessToken: 'jwt-1',
        csrfToken: 'csrf-1',
        user: { _id: 'u1', fullName: 'Priya', email: 'priya@example.com', role: 'user' },
      },
    });

    render(
      <AuthProvider skipInitialRefresh>
        <MemoryRouter initialEntries={['/auth']}>
          <Routes>
            <Route path="/auth" element={<Auth />} />
            <Route path="/scanner" element={<div>Scanner Home</div>} />
          </Routes>
        </MemoryRouter>
      </AuthProvider>
    );

    fireEvent.change(screen.getByLabelText(/Email/i), {
      target: { value: 'priya@example.com' },
    });
    fireEvent.change(screen.getByLabelText(/Password/i), {
      target: { value: 'StrongPassword123!' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Access Scanner/i }));

    await waitFor(() => {
      expect(screen.getByText('Scanner Home')).toBeInTheDocument();
    });
  });

  test('Axios 401 response interceptor triggers token refresh and retries original request', async () => {
    setSessionTokens({ accessToken: 'expired-jwt', csrfToken: 'old-csrf' });

    const adapterSpy = vi
      .fn()
      .mockRejectedValueOnce({
        config: { url: '/api/scans', headers: {} },
        response: { status: 401 },
      })
      .mockResolvedValueOnce({
        status: 200,
        data: { success: true, scans: [] },
        headers: {},
        config: {},
      });

    apiClient.defaults.adapter = adapterSpy;

    const axiosPostSpy = vi.spyOn(
      (await import('axios')).default,
      'post'
    ).mockResolvedValueOnce({
      data: {
        success: true,
        accessToken: 'fresh-jwt',
        csrfToken: 'fresh-csrf',
        user: { _id: 'u1', role: 'user' },
      },
    });

    const res = await apiClient.get('/api/scans');
    expect(res.status).toBe(200);
    expect(axiosPostSpy).toHaveBeenCalledWith(
      expect.stringContaining('/api/auth/refresh'),
      {},
      expect.objectContaining({
        withCredentials: true,
        headers: expect.objectContaining({ 'X-CSRF-Token': 'old-csrf' }),
      })
    );
    expect(adapterSpy).toHaveBeenCalledTimes(2);

    delete apiClient.defaults.adapter;
  });
});

describe('3. Protected Routes & Role Handling', () => {
  test('Unauthenticated users redirect to /auth; non-admins redirect away from requireAdmin routes', async () => {
    render(
      <AuthProvider skipInitialRefresh>
        <MemoryRouter initialEntries={['/scanner']}>
          <Routes>
            <Route path="/auth" element={<div>Login Page</div>} />
            <Route element={<ProtectedRoute />}>
              <Route path="/scanner" element={<div>Private Scanner</div>} />
            </Route>
          </Routes>
        </MemoryRouter>
      </AuthProvider>
    );

    expect(screen.getByText('Login Page')).toBeInTheDocument();

    // Non-admin trying requireAdmin route redirects to /scanner
    vi.spyOn(authApi, 'login').mockResolvedValueOnce({
      data: {
        success: true,
        accessToken: 'jwt-u',
        csrfToken: 'csrf-u',
        user: { _id: 'u1', fullName: 'User', email: 'u@example.com', role: 'user' },
      },
    });

    function RoleTestWrapper() {
      const { login, isAuthenticated } = useAuth();
      return (
        <>
          <button
            type="button"
            onClick={() => login({ email: 'u@example.com', password: 'Password123!' })}
          >
            Login User
          </button>
          {isAuthenticated && (
            <MemoryRouter initialEntries={['/admin-only']}>
              <Routes>
                <Route path="/scanner" element={<div>Standard Scanner</div>} />
                <Route element={<ProtectedRoute requireAdmin />}>
                  <Route path="/admin-only" element={<div>Secret Admin</div>} />
                </Route>
              </Routes>
            </MemoryRouter>
          )}
        </>
      );
    }

    render(
      <AuthProvider skipInitialRefresh>
        <RoleTestWrapper />
      </AuthProvider>
    );

    fireEvent.click(screen.getByText('Login User'));
    await waitFor(() => {
      expect(screen.getByText('Standard Scanner')).toBeInTheDocument();
    });
    expect(screen.queryByText('Secret Admin')).not.toBeInTheDocument();
  });
});

describe('4. Scan Submission, Loading, Permalink Result & Error Handling', () => {
  test('Submits text scan, displays LoadingAnalyzer, and renders /result/:id permalink', async () => {
    vi.spyOn(authApi, 'login').mockResolvedValueOnce({
      data: {
        success: true,
        accessToken: 'jwt-scan',
        csrfToken: 'csrf-scan',
        user: { _id: 'u1', fullName: 'Tester', email: 't@example.com', role: 'user' },
      },
    });

    const sampleScan = {
      _id: 'scan123',
      source: 'text',
      originalMessage: 'Urgent SBI KYC blocked click http://sbi-kyc.xyz OTP [REDACTED_SECRET]',
      detectedLanguage: 'hinglish',
      detectionResult: 'Scam',
      riskScore: 91,
      explanations: ['Urgency tactics detected: urgent, blocked.'],
      engineBreakdown: {
        heuristic: { status: 'completed', matches: { urgency: ['urgent', 'blocked'] } },
        llm: {
          status: 'completed',
          provider: 'gemini',
          model: 'gemini-3.8-flash',
          latencyMs: 320,
          result: {
            intent: 'scam',
            urgency: 'high',
            sensitiveRequest: true,
            explanation: 'Impersonates SBI and demands urgent KYC.',
          },
        },
        ml: { status: 'not_operational' },
        rag: {
          status: 'completed',
          evidenceStatus: 'contradicts_official_advisory',
          mismatchFlags: ['Mentions SBI with unofficial domain(s): sbi-kyc.xyz.'],
          retrievedEvidence: [
            {
              id: 'sbi-001',
              source_organization: 'SBI',
              category: 'kyc_advisory',
              source_url: 'https://www.sbi.co.in',
              verified_date: '2026-12-01',
              content: 'SBI never sends SMS links to update KYC.',
              similarity_score: 0.88,
            },
          ],
        },
        operationalEngines: ['rule', 'llm', 'url', 'rag'],
        unavailableEngines: ['ml'],
      },
      urlAnalysis: [
        {
          url: 'http://sbi-kyc.xyz',
          reputationStatus: 'suspicious',
          riskSignals: ['Unofficial domain impersonating brand keyword (sbi)'],
        },
      ],
      telemetry: { totalMs: 410 },
    };

    vi.spyOn(scansApi, 'scanText').mockResolvedValueOnce({
      data: { success: true, scan: sampleScan },
    });
    vi.spyOn(scansApi, 'getById').mockResolvedValueOnce({
      data: { success: true, scan: sampleScan },
    });

    function ScanFlowHarness() {
      const { login, isAuthenticated } = useAuth();
      return isAuthenticated ? (
        <MemoryRouter initialEntries={['/scanner']}>
          <Routes>
            <Route path="/scanner" element={<Home />} />
            <Route path="/result/:id" element={<Result />} />
          </Routes>
        </MemoryRouter>
      ) : (
        <button
          type="button"
          onClick={() => login({ email: 't@example.com', password: 'Password123!' })}
        >
          Init Session
        </button>
      );
    }

    render(
      <AuthProvider skipInitialRefresh>
        <ScanFlowHarness />
      </AuthProvider>
    );

    fireEvent.click(screen.getByText('Init Session'));
    await waitFor(() => {
      expect(screen.getByLabelText(/Message to analyze/i)).toBeInTheDocument();
    });

    fireEvent.change(screen.getByLabelText(/Message to analyze/i), {
      target: { value: 'Urgent SBI KYC blocked click http://sbi-kyc.xyz' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Analyze/i }));

    await waitFor(() => {
      expect(screen.getByText('91%')).toBeInTheDocument();
      expect(screen.getByText('Scam')).toBeInTheDocument();
      expect(screen.getByText(/Impersonates SBI/i)).toBeInTheDocument();
    });

    // Direct permalink /result/scan123 loads via scansApi.getById
    render(
      <AuthProvider skipInitialRefresh>
        <MemoryRouter initialEntries={['/result/scan123']}>
          <Routes>
            <Route path="/result/:id" element={<Result />} />
          </Routes>
        </MemoryRouter>
      </AuthProvider>
    );

    await waitFor(() => {
      expect(scansApi.getById).toHaveBeenCalledWith('scan123');
    });
  });

  test('Displays error banner when scanText API fails', async () => {
    vi.spyOn(authApi, 'login').mockResolvedValueOnce({
      data: {
        success: true,
        accessToken: 'jwt-err',
        csrfToken: 'csrf-err',
        user: { _id: 'u1', fullName: 'Tester', email: 't@example.com', role: 'user' },
      },
    });
    vi.spyOn(scansApi, 'scanText').mockRejectedValueOnce({
      response: { data: { error: { message: 'Rate limit exceeded' } } },
    });

    function ErrHarness() {
      const { login, isAuthenticated } = useAuth();
      return isAuthenticated ? (
        <MemoryRouter initialEntries={['/scanner']}>
          <Home />
        </MemoryRouter>
      ) : (
        <button
          type="button"
          onClick={() => login({ email: 't@example.com', password: 'Password123!' })}
        >
          Init Err Session
        </button>
      );
    }

    render(
      <AuthProvider skipInitialRefresh>
        <ErrHarness />
      </AuthProvider>
    );

    fireEvent.click(screen.getByText('Init Err Session'));
    await waitFor(() => {
      expect(screen.getByLabelText(/Message to analyze/i)).toBeInTheDocument();
    });

    fireEvent.change(screen.getByLabelText(/Message to analyze/i), {
      target: { value: 'Hello test' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Analyze/i }));

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('Rate limit exceeded');
    });
  });
});

describe('5. XSS Neutralization, URL Reputation & RAG Evidence Rendering', () => {
  test('RiskHighlights neutralizes HTML/XSS payloads using safe React text rendering', () => {
    const xssPayload =
      'URGENT <img src=x onerror=alert(1)> <script>alert("xss")</script> share OTP now';

    const { container } = render(
      <RiskHighlights
        message={xssPayload}
        heuristics={{ urgency: ['URGENT'], otpRequests: ['OTP'] }}
      />
    );

    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('script')).toBeNull();
    expect(screen.getByTestId('highlighted-message-body')).toHaveTextContent(
      '<img src=x onerror=alert(1)>'
    );
    expect(screen.getByText('URGENT')).toBeInTheDocument();
    expect(screen.getByText('OTP')).toBeInTheDocument();
  });

  test('UrlPreview accurately renders malicious, suspicious, and unverified statuses without claiming unverified is safe', () => {
    render(
      <UrlPreview
        urlAnalysis={[
          {
            url: 'https://bad-phish.example',
            reputationStatus: 'malicious',
            riskSignals: ['Flagged as malicious by URLhaus'],
          },
          {
            url: 'https://unknown-site.example',
            reputationStatus: 'unverified',
            riskSignals: [],
          },
        ]}
      />
    );

    expect(screen.getByText('Malicious')).toBeInTheDocument();
    expect(screen.getByText('Unverified')).toBeInTheDocument();
    expect(
      screen.getByText(/Absence of a listing does NOT prove safety/i)
    ).toBeInTheDocument();
  });

  test('UrlPreview renders all 4 fetch states, webpage metadata, and neutralizes XSS in retrieved HTML fields', () => {
    const { container } = render(
      <UrlPreview
        urlAnalysis={[
          {
            url: 'http://short.example/go',
            resolvedUrl: 'https://sbi-kyc-phish.tk/login',
            domain: 'short.example',
            reputationStatus: 'suspicious',
            fetchStatus: 'retrieved',
            redirectChain: [
              'http://short.example/go',
              'https://sbi-kyc-phish.tk/login',
            ],
            riskSignals: ['Cross-domain redirect detected (short.example -> sbi-kyc-phish.tk)'],
            webpage: {
              title: 'SBI KYC Verify <script>alert(1)</script>',
              metaDescription: '<img src=x onerror=alert(2)> Enter your OTP now',
              originalDomain: 'short.example',
              finalDomain: 'sbi-kyc-phish.tk',
              finalUrl: 'https://sbi-kyc-phish.tk/login',
              httpStatus: 200,
              screenshotDataUrl: 'data:image/png;base64,iVBORw0KGgo=',
              headings: ['Verify KYC Now'],
              domStats: {
                bytesFetched: 2048,
                formCount: 1,
                sensitiveInputCount: 2,
                scriptCountStripped: 3,
                totalLinkCount: 4,
              },
              contentSummary: 'Urgent SBI KYC update <svg onload=alert(3)> Enter OTP and UPI PIN',
              suspiciousIndicators: ['OTP/PIN/KYC input field hosted on non-official domain'],
              embeddedLinks: [
                {
                  url: 'https://evil-collector.tk/steal',
                  reason: 'Abused TLD (.tk)',
                },
              ],
              limitations: ['Static HTML inspection only; scripts are never executed.'],
            },
          },
          {
            url: 'https://partial.example/long',
            reputationStatus: 'unverified',
            fetchStatus: 'partial',
            webpage: {
              title: 'Long Notice',
              originalDomain: 'partial.example',
              finalDomain: 'partial.example',
              screenshotDataUrl: 'data:image/svg+xml;base64,PHN2Zz4=',
              contentSummary: 'Truncated body',
              limitations: ['Extracted content was truncated.'],
            },
          },
          {
            url: 'https://slow.example/down',
            reputationStatus: 'unverified',
            fetchStatus: 'unavailable',
            webpage: {
              originalDomain: 'slow.example',
              limitations: ['Webpage content could not be retrieved (timeout).'],
            },
          },
          {
            url: 'http://169.254.169.254/latest/meta-data/',
            reputationStatus: 'suspicious',
            fetchStatus: 'blocked',
            riskSignals: ['Blocked unsafe URL destination (SSRF_BLOCKED_IP)'],
            webpage: {
              originalDomain: '169.254.169.254',
              limitations: ['URL fetch blocked for security (SSRF_BLOCKED_IP).'],
            },
          },
        ]}
      />
    );

    expect(container.querySelector('script')).toBeNull();
    // Only the validated raster data:image/png screenshot renders; injected SVG/XSS <img> stays blocked
    const renderedImgs = container.querySelectorAll('img');
    expect(renderedImgs).toHaveLength(1);
    expect(renderedImgs[0].getAttribute('src')).toBe('data:image/png;base64,iVBORw0KGgo=');
    expect(screen.getByText('DO NOT VISIT THIS SITE')).toBeInTheDocument();
    expect(screen.getByText('Content Retrieved')).toBeInTheDocument();
    expect(screen.getByText('Content Partially Retrieved')).toBeInTheDocument();
    expect(screen.getByText('Content Unavailable')).toBeInTheDocument();
    expect(screen.getByText('Blocked for Security')).toBeInTheDocument();
    expect(screen.getByText(/SBI KYC Verify <script>alert\(1\)<\/script>/i)).toBeInTheDocument();
    expect(screen.getAllByText('Visual Link Proof')).toHaveLength(2);
    expect(screen.getByText('Verify KYC Now')).toBeInTheDocument();
    expect(screen.getByText(/https:\/\/evil-collector\.tk\/steal/i)).toBeInTheDocument();
    expect(screen.getByText(/Static HTML inspection only/i)).toBeInTheDocument();
  });

  test('RAGVerificationCard displays official source attribution and blocks unsafe non-HTTP URLs', () => {
    render(
      <RAGVerificationCard
        ragBreakdown={{
          status: 'completed',
          evidenceStatus: 'contradicts_official_advisory',
          mismatchFlags: ['Contradicts SBI advisory'],
          retrievedEvidence: [
            {
              id: 'sbi-001',
              source_organization: 'SBI',
              category: 'kyc_advisory',
              source_url: 'https://www.sbi.co.in',
              verified_date: '2026-12-01',
              content: 'SBI never asks for OTP.',
              similarity_score: 0.91,
            },
            {
              id: 'bad-url',
              source_organization: 'Test',
              source_url: 'javascript:alert(1)',
              content: 'Ignored unsafe URL link.',
            },
          ],
        }}
      />
    );

    const link = screen.getByRole('link', { name: /Official Source/i });
    expect(link).toHaveAttribute('href', 'https://www.sbi.co.in/');
    expect(screen.queryAllByRole('link')).toHaveLength(1);
  });
});

describe('6. Admin Dashboard RBAC Restrictions', () => {
  test('Non-admin users only fetch personal analytics and cannot see admin tabs', async () => {
    vi.spyOn(authApi, 'login').mockResolvedValueOnce({
      data: {
        success: true,
        accessToken: 'jwt-user',
        csrfToken: 'csrf-user',
        user: { _id: 'u1', fullName: 'Normal', email: 'normal@example.com', role: 'user' },
      },
    });
    const analyticsSpy = vi
      .spyOn(scansApi, 'getAnalytics')
      .mockResolvedValueOnce({
        data: {
          success: true,
          scope: 'personal',
          analytics: {
            totalScans: 4,
            avgProbability: 25,
            riskDistribution: { Safe: 3, Suspicious: 1, Scam: 0 },
            sourceDistribution: { text: 4, audio: 0 },
            recentActivity: [{ date: '2026-12-01', count: 4 }],
          },
        },
      });
    const adminUsersSpy = vi.spyOn(adminApi, 'getUsers');

    function DashboardHarness() {
      const { login, isAuthenticated } = useAuth();
      return isAuthenticated ? (
        <MemoryRouter initialEntries={['/admin']}>
          <AdminDashboard />
        </MemoryRouter>
      ) : (
        <button
          type="button"
          onClick={() => login({ email: 'normal@example.com', password: 'Password123!' })}
        >
          Login NonAdmin
        </button>
      );
    }

    render(
      <AuthProvider skipInitialRefresh>
        <DashboardHarness />
      </AuthProvider>
    );

    fireEvent.click(screen.getByText('Login NonAdmin'));

    await waitFor(() => {
      expect(screen.getByText('My Analytics')).toBeInTheDocument();
    });

    expect(analyticsSpy).toHaveBeenCalledWith('personal');
    expect(adminUsersSpy).not.toHaveBeenCalled();
    expect(screen.queryByText(/Deletion Requests/i)).not.toBeInTheDocument();
    expect(screen.getByText(/Request Account Deletion/i)).toBeInTheDocument();
  });
});

describe('7. Landing Page Animations & Interactive Preview', () => {
  test('renders animated hero, interactive Live Shield Preview switcher, and footer links', async () => {
    render(
      <AuthProvider skipInitialRefresh>
        <MemoryRouter initialEntries={['/']}>
          <Landing />
        </MemoryRouter>
      </AuthProvider>
    );

    expect(screen.getByText(/Stop Scams in Your/i)).toBeInTheDocument();
    expect(screen.getByText(/Regional Language/i)).toBeInTheDocument();
    expect(screen.getByText(/Live Shield Preview/i)).toBeInTheDocument();

    // Default scenario: Hinglish KYC (91%, SCAM)
    expect(screen.getByText('Risk Score: 91%')).toBeInTheDocument();
    expect(screen.getByText('SCAM')).toBeInTheDocument();

    // Switch to Hindi OTP scenario (wait for AnimatePresence mode="wait" exit transition)
    fireEvent.click(screen.getByRole('button', { name: 'Hindi OTP' }));
    expect(await screen.findByText('Risk Score: 89%')).toBeInTheDocument();

    // Switch to .bank.in Verified scenario
    fireEvent.click(screen.getByRole('button', { name: '.bank.in Verified' }));
    expect(await screen.findByText('Risk Score: 5%')).toBeInTheDocument();
    expect(screen.getByText('SAFE')).toBeInTheDocument();

    // Footer links remain accessible
    expect(screen.getByRole('link', { name: 'Privacy' })).toHaveAttribute('href', '/privacy');
    expect(screen.getByRole('link', { name: 'Terms' })).toHaveAttribute('href', '/terms');
    expect(screen.getByRole('link', { name: /Know about Developer/i })).toHaveAttribute('href', '/developer');
  });
});

describe('8. Interactive WhatsApp Bot Modal & Simulator', () => {
  test('WhatsAppFAB opens modal, displays honest webhook status, sandbox join link, and simulates authenticated WhatsApp scan', async () => {
    vi.spyOn(authApi, 'login').mockResolvedValueOnce({
      data: {
        success: true,
        accessToken: 'jwt-wa',
        csrfToken: 'csrf-wa',
        user: { _id: 'u1', fullName: 'WA Tester', email: 'wa@example.com', role: 'user' },
      },
    });
    const statusSpy = vi.spyOn(whatsappApi, 'getStatus').mockResolvedValueOnce({
      data: {
        success: true,
        status: {
          twilioConfigured: false,
          whatsappFromConfigured: false,
          webhookUrlConfigured: false,
          readyForLiveTwilio: false,
          webhookPath: '/api/webhooks/whatsapp',
        },
      },
    });
    const simulateSpy = vi.spyOn(whatsappApi, 'simulate').mockResolvedValueOnce({
      data: {
        success: true,
        reply: '*Bhasha-Verify Result*\n🚨 *Risk:* Scam (90%)',
        scan: {
          _id: 'scan_wa_1',
          detectionResult: 'Scam',
          riskScore: 90,
          source: 'whatsapp_text',
        },
      },
    });

    function WhatsAppHarness() {
      const { login, isAuthenticated } = useAuth();
      return (
        <div>
          {!isAuthenticated && (
            <button
              type="button"
              onClick={() => login({ email: 'wa@example.com', password: 'Password123!' })}
            >
              Login WA
            </button>
          )}
          <WhatsAppFAB />
        </div>
      );
    }

    render(
      <AuthProvider skipInitialRefresh>
        <MemoryRouter initialEntries={['/']}>
          <WhatsAppHarness />
        </MemoryRouter>
      </AuthProvider>
    );

    fireEvent.click(screen.getByText('Login WA'));
    await waitFor(() => expect(screen.queryByText('Login WA')).not.toBeInTheDocument());

    fireEvent.click(screen.getByRole('button', { name: /Open Bhasha-Verify WhatsApp Bot/i }));

    await waitFor(() => {
      expect(statusSpy).toHaveBeenCalledTimes(1);
    });

    expect(
      screen.getByText(/Sandbox Config Required for External Twilio/i)
    ).toBeInTheDocument();

    const waLink = screen.getByRole('link', { name: /Open in WhatsApp/i });
    expect(waLink).toHaveAttribute(
      'href',
      'https://wa.me/14155238886?text=join%20interior-famous'
    );

    fireEvent.change(
      screen.getByPlaceholderText(/Paste suspicious WhatsApp text or URL/i),
      { target: { value: 'Urgent SBI KYC blocked share OTP' } }
    );
    fireEvent.click(screen.getByRole('button', { name: /Send/i }));

    await waitFor(() => {
      expect(simulateSpy).toHaveBeenCalledWith('Urgent SBI KYC blocked share OTP');
    });

    expect(await screen.findByText(/\*Bhasha-Verify Result\*/i)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /View Full Forensic Report/i })).toHaveAttribute(
      'href',
      '/result/scan_wa_1'
    );
  });
});
