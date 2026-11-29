// In development, Vite proxies /api → http://localhost:5000 (see vite.config.js).
// For production builds, set VITE_API_URL to the full backend URL.
const envApiUrl = import.meta.env.VITE_API_URL; const API_URL = (envApiUrl && envApiUrl.includes("abes.work")) ? "/api" : (envApiUrl || "/api");

async function request(path, options = {}, retries = 3, backoff = 1000) {
  const token = localStorage.getItem("token");

  const res = await fetch(`${API_URL}${path}`, {
    ...options,
    credentials: "include",
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...options.headers,
    },
  });

  const data = await res.json().catch(() => ({}));

  if (!res.ok) {
    if (res.status === 429 && retries > 0) {
      console.warn(`Rate limited (429). Retrying in ${backoff}ms...`);
      await new Promise(resolve => setTimeout(resolve, backoff));
      return request(path, options, retries - 1, backoff * 2);
    }
    const err = new Error(data.message || "Something went wrong");
    err.status = res.status;
    err.data = data;
    throw err;
  }

  return data;
}

function buildOAuthUrl(provider) {
  const url = `${API_URL}${provider}`;
  if (url.includes("undefined")) {
    throw new Error(
      `[authApi] OAuth URL contains "undefined": "${url}". ` +
      `Check that VITE_API_URL is set correctly in your .env file.`
    );
  }
  return url;
}

export const authApi = {
  register: (name, email, password, turnstileToken = '') =>
    request("/auth/register", {
      method: "POST",
      body: JSON.stringify({ name, email, password, turnstileToken }),
    }),

  login: (email, password, turnstileToken = '') =>
    request("/auth/login", {
      method: "POST",
      body: JSON.stringify({ email, password, turnstileToken }),
    }),


  verifyOtp: (userId, otp, purpose = "signup") =>
    request("/auth/verify-otp", {
      method: "POST",
      body: JSON.stringify({ userId, otp, purpose }),
    }),

  resendOtp: (userId, purpose = "signup") =>
    request("/auth/resend-otp", {
      method: "POST",
      body: JSON.stringify({ userId, purpose }),
    }),

  getProfile: () => request("/auth/profile"),

  updateProfile: (updates) =>
    request("/auth/profile", {
      method: "PATCH",
      body: JSON.stringify(updates),
    }),

  forgotPassword: (email, turnstileToken = '') =>
    request("/auth/forgot-password", {
      method: "POST",
      body: JSON.stringify({ email, turnstileToken }),
    }),

  resetPassword: (token, newPassword) =>
    request("/auth/reset-password", {
      method: "POST",
      body: JSON.stringify({ token, newPassword }),
    }),

  googleLoginUrl: () => buildOAuthUrl("/auth/google"),
  githubLoginUrl: () => buildOAuthUrl("/auth/github"),

  exchangeCode: (provider, code) =>
    request(`/auth/${provider}/callback`, {
      method: "POST",
      body: JSON.stringify({ code }),
    }),

  heartbeat: (intervalMs = 20000) =>
    request("/activity/heartbeat", {
      method: "POST",
      body: JSON.stringify({ intervalMs }),
    }),

  getAdminStats: () => request("/admin/stats"),
  getAdminUsers: () => request("/admin/users"),
  deleteAdminUser: (id) => request(`/admin/users/${id}`, { method: "DELETE" }),
  updateAdminUserRole: (id, role) => request(`/admin/users/${id}/role`, { method: "PATCH", body: JSON.stringify({ role }) }),
  getAdminLogs: () => request("/admin/logs"),
  clearAdminLogs: () => request("/admin/logs", { method: "DELETE" }),
  getAdminReviews: (page = 1, limit = 50) => request(`/admin/reviews?page=${page}&limit=${limit}`),
  deleteAdminReview: (id) => request(`/admin/reviews/${id}`, { method: "DELETE" }),
  getSettings: () => request('/settings'),
  updateSettings: (websiteStatus) => request('/settings', { method: "PATCH", body: JSON.stringify({ websiteStatus }) }),
  getAdminActivities: (limit = 50) => request(`/admin/activities?limit=${limit}`),
  getAdminSuspiciousIPs: (limit = 50) => request(`/admin/suspicious-ips?limit=${limit}`),
  clearAdminSuspiciousIPs: () => request('/admin/suspicious-ips', { method: 'DELETE' }),
  getAdminEmailLogs: (page = 1, limit = 50, search = '', status = '', template = '') => {
    const params = new URLSearchParams({ page, limit });
    if (search) params.append('search', search);
    if (status) params.append('status', status);
    if (template) params.append('template', template);
    return request(`/admin/email-logs?${params.toString()}`);
  },
  getAdminEmailQuota: () => request('/admin/email-quota'),
  getTopReaders: (timeframe = '24h') => request(`/admin/top-readers?timeframe=${timeframe}`),
};