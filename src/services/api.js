/**
 * Centralized API client for ABES Autonomy.
 * All backend requests go through this module.
 */

// Production:
// https://abes-autonomy-backend.onrender.com/api
//
// Local:
// http://localhost:5000/api
const envApiBase = import.meta.env.VITE_API_URL;
const API_BASE = (envApiBase && envApiBase.includes("abes.work")) ? "/api" : (envApiBase || "/api");

const isBrowserLocalhost =
  typeof window !== 'undefined' && /^(localhost|127\.0\.0\.1)$/i.test(window.location.hostname);

// Large multipart uploads on deployed domains bypass Vercel's 4.5MB /api/* proxy limit & timeout
const DIRECT_UPLOAD_BASE =
  !isBrowserLocalhost && envApiBase && /^https?:\/\//i.test(envApiBase)
    ? envApiBase.replace(/\/+$/, '')
    : API_BASE;

/**
 * Get auth token from localStorage.
 */
const getToken = () => localStorage.getItem('token');

/**
 * Set auth token in localStorage.
 */
export const setToken = (token) => {
  localStorage.setItem('token', token);
};

/**
 * Remove auth token from localStorage.
 */
export const removeToken = () => {
  localStorage.removeItem('token');
};

/**
 * Check if user is logged in.
 */
export const isLoggedIn = () => {
  return !!getToken();
};

/**
 * Get stored user data.
 */
export const getStoredUser = () => {
  try {
    const data = localStorage.getItem('abes_user');
    return data ? JSON.parse(data) : null;
  } catch {
    return null;
  }
};

/**
 * Store user data.
 */
export const setStoredUser = (user) => {
  localStorage.setItem('abes_user', JSON.stringify(user));
};

/**
 * Clear all auth data.
 */
export const clearAuth = () => {
  removeToken();
  localStorage.removeItem('abes_user');
};

/**
 * Core fetch wrapper with auth header injection and error handling.
 */
async function request(url, options = {}, retries = 3, backoff = 1000) {
  const headers = {
    ...(options.headers || {}),
  };

  // Don't set Content-Type for FormData.
  // Browser automatically sets the correct multipart boundary.
  if (!(options.body instanceof FormData)) {
    headers['Content-Type'] = 'application/json';
  }

  const token = getToken();

  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }

  const response = await fetch(`${API_BASE}${url}`, {
    ...options,
    headers,
    credentials: 'include',
  });

  // Handle empty responses safely.
  const contentType = response.headers.get('content-type');

  let data;

  if (contentType && contentType.includes('application/json')) {
    data = await response.json();
  } else {
    data = await response.text();
  }

  if (!response.ok) {
    if (response.status === 401) {
      if (
        data?.code === 'CONCURRENT_SESSION_LOGOUT' ||
        (typeof data?.message === 'string' && data.message.includes('another device'))
      ) {
        clearAuth();
        window.dispatchEvent(
          new CustomEvent('concurrent_session_logout', {
            detail: data?.message || 'Your account has been logged in on another device. You have been logged out on this device.',
          })
        );
      }
    }

    if (response.status === 429 && retries > 0) {
      console.warn(`Rate limited (429). Retrying in ${backoff}ms...`);
      await new Promise(resolve => setTimeout(resolve, backoff));
      return request(url, options, retries - 1, backoff * 2);
    }

    const message =
      typeof data === 'object' && data?.message
        ? data.message
        : 'Request failed';

    const error = new Error(message);

    error.status = response.status;
    error.data = data;

    throw error;
  }

  return data;
}

// ─────────────────────────────────────────────────────
// Auth API
// ─────────────────────────────────────────────────────

export const authApi = {
  async register(name, email, password) {
    const data = await request('/auth/register', {
      method: 'POST',
      body: JSON.stringify({
        name,
        email,
        password,
      }),
    });

    if (data.data?.token) {
      setToken(data.data.token);
      setStoredUser(data.data.user);
    }

    return data;
  },

  async login(email, password) {
    const data = await request('/auth/login', {
      method: 'POST',
      body: JSON.stringify({
        email,
        password,
      }),
    });

    if (data.data?.token) {
      setToken(data.data.token);
      setStoredUser(data.data.user);
    }

    return data;
  },

  async getProfile() {
    return request('/auth/profile');
  },

  async updateProfile(updates) {
    const data = await request('/auth/profile', {
      method: 'PATCH',
      body: JSON.stringify(updates),
    });

    if (data.data) {
      setStoredUser(data.data);
    }

    return data;
  },

  logout() {
    clearAuth();
  },
};

// ─────────────────────────────────────────────────────
// Notes API
// ─────────────────────────────────────────────────────

export const notesApi = {
  async list(filters = {}, options = {}) {
    const params = new URLSearchParams();

    for (const [key, value] of Object.entries(filters)) {
      if (
        value !== undefined &&
        value !== null &&
        value !== ''
      ) {
        params.append(key, value);
      }
    }

    const qs = params.toString();

    return request(`/notes${qs ? `?${qs}` : ''}`, options);
  },

  async get(id) {
    return request(`/notes/${id}`);
  },

  async search(query, page = 1, limit = 20) {
    const params = new URLSearchParams({
      q: query,
      page: String(page),
      limit: String(limit),
    });

    return request(`/notes/search?${params.toString()}`);
  },

  async create(noteData) {
    return request('/notes', {
      method: 'POST',
      body: JSON.stringify(noteData),
    });
  },

  async update(id, updates) {
    return request(`/notes/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(updates),
    });
  },

  async reorder(noteIds, meta = {}) {
    return request('/notes/reorder', {
      method: 'PUT',
      body: JSON.stringify({ noteIds, ...meta }),
    });
  },

  async delete(id, deleteFile = true) {
    return request(
      `/notes/${id}?deleteFile=${deleteFile}`,
      {
        method: 'DELETE',
      }
    );
  },

  async incrementView(id) {
    return request(`/notes/${id}/view`, {
      method: 'POST',
    });
  },

  async checkAccess(id) {
    return request(`/notes/${id}/access`);
  },
};

// ─────────────────────────────────────────────────────
// Meta API
// ─────────────────────────────────────────────────────

export const metaApi = {
  async getSubjects(filters = {}, options = {}) {
    const params = new URLSearchParams();

    for (const [key, value] of Object.entries(filters)) {
      if (
        value !== undefined &&
        value !== null &&
        value !== ''
      ) {
        params.append(key, value);
      }
    }

    const qs = params.toString();

    return request(
      `/meta/subjects${qs ? `?${qs}` : ''}`,
      options
    );
  },

  async getBranches() {
    return request('/meta/branches');
  },

  async getStats() {
    return request('/meta/stats');
  },
};

// ─────────────────────────────────────────────────────
// Subjects API
// ─────────────────────────────────────────────────────

export const subjectsApi = {
  async getSubjects(filters = {}, options = {}) {
    const params = new URLSearchParams();

    for (const [key, value] of Object.entries(filters)) {
      if (
        value !== undefined &&
        value !== null &&
        value !== ''
      ) {
        params.append(key, value);
      }
    }

    const qs = params.toString();
    return request(`/subjects${qs ? `?${qs}` : ''}`, options);
  },
  
  async getAllSubjects(options = {}) {
    return request('/subjects/all', options);
  },

  async createSubject(subjectData) {
    return request('/subjects', {
      method: 'POST',
      body: JSON.stringify(subjectData),
    });
  },

  async updateSubject(id, updates) {
    return request(`/subjects/${id}`, {
      method: 'PUT',
      body: JSON.stringify(updates),
    });
  },

  async deleteSubject(id) {
    return request(`/subjects/${id}`, {
      method: 'DELETE',
    });
  },
};

// ─────────────────────────────────────────────────────
// Upload API
// ─────────────────────────────────────────────────────

const buildUploadFormData = (file, metadata = {}) => {
  const formData = new FormData();
  formData.append('file', file);
  for (const [key, value] of Object.entries(metadata)) {
    formData.append(key, typeof value === 'object' ? JSON.stringify(value) : value);
  }
  return formData;
};

const postFormWithProgress = (url, formData, { onProgress, timeoutMs = 180000 } = {}) =>
  new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', url, true);
    xhr.withCredentials = true;
    xhr.timeout = timeoutMs;

    const token = getToken();
    if (token) {
      xhr.setRequestHeader('Authorization', `Bearer ${token}`);
    }

    if (xhr.upload && typeof onProgress === 'function') {
      xhr.upload.onprogress = (event) => {
        if (event.lengthComputable && event.total > 0) {
          onProgress({
            loaded: event.loaded,
            total: event.total,
            percent: Math.min(100, Math.round((event.loaded / event.total) * 100)),
          });
        }
      };
    }

    xhr.onload = () => {
      let data = {};
      try {
        data = xhr.responseText ? JSON.parse(xhr.responseText) : {};
      } catch {
        data = { message: xhr.responseText };
      }

      if (xhr.status >= 200 && xhr.status < 300) {
        resolve(data);
        return;
      }

      const fallbackMsg =
        xhr.status === 413
          ? 'File is too large for upload proxy (413). Enable compression or reduce size below 25 MB.'
          : xhr.status === 504
          ? 'Upload timed out waiting for storage server (504). Please try again.'
          : `Upload failed with status ${xhr.status}`;
      const error = new Error(data?.message || fallbackMsg);
      error.status = xhr.status;
      error.data = data;
      reject(error);
    };

    xhr.onerror = () => {
      const error = new Error('Network error while uploading file to server.');
      error.status = 0;
      reject(error);
    };

    xhr.ontimeout = () => {
      const error = new Error('Upload timed out after 3 minutes. Please check your connection or compress the PDF further.');
      error.status = 408;
      reject(error);
    };

    xhr.send(formData);
  });

export const uploadApi = {
  async uploadPdf(file, metadata = {}, options = {}) {
    const formData = buildUploadFormData(file, metadata);
    const primaryUrl = `${DIRECT_UPLOAD_BASE}/upload/pdf`;
    try {
      return await postFormWithProgress(primaryUrl, formData, options);
    } catch (err) {
      // Fallback via same-origin proxy only when direct host fails at network level for <= 4 MB files
      if (DIRECT_UPLOAD_BASE !== API_BASE && err.status === 0 && file.size <= 4 * 1024 * 1024) {
        return await postFormWithProgress(`${API_BASE}/upload/pdf`, buildUploadFormData(file, metadata), options);
      }
      throw err;
    }
  },

  async registerExisting(noteData) {
    return request('/upload/register', {
      method: 'POST',
      body: JSON.stringify(noteData),
    });
  },

  async deleteFile(fileId) {
    return request(`/upload/${fileId}`, {
      method: 'DELETE',
    });
  },

  async syncToSupabase() {
    return request('/upload/sync-to-supabase', {
      method: 'POST',
    });
  },
};


// ─────────────────────────────────────────────────────
// Reviews API
// ─────────────────────────────────────────────────────

export const reviewApi = {
  async list(page = 1, limit = 50) {
    const params = new URLSearchParams({
      page: String(page),
      limit: String(limit),
    });

    return request(`/reviews?${params.toString()}`);
  },

  async create(rating, content) {
    return request('/reviews', {
      method: 'POST',
      body: JSON.stringify({ rating, content }),
    });
  },

  async remove() {
    return request('/reviews', {
      method: 'DELETE',
    });
  },

  async toggleReaction(reviewId) {
    return request(`/reviews/${reviewId}/react`, {
      method: 'POST',
    });
  },
};

// ─────────────────────────────────────────────────────
// Tracking API
// ─────────────────────────────────────────────────────

export const trackingApi = {
  async ping(location, pdfId, pdfTitle, subject, extra = {}) {
    return request('/reader/status', {
      method: 'POST',
      body: JSON.stringify({ location, pdfId, pdfTitle, subject, ...extra }),
    });
  },
  async getLiveUsers() {
    return request('/reader/active');
  },
  async getLogs() {
    return request('/reader/history');
  },
  async recordVisit() {
    return request('/tracking/visit', {
      method: 'POST',
    });
  },
};

// ─────────────────────────────────────────────────────
// Settings API
// ─────────────────────────────────────────────────────

export const settingsApi = {
  async getSettings() {
    return request('/settings');
  },
  async updateSettings(updates) {
    return request('/settings', {
      method: 'PATCH',
      body: JSON.stringify(updates),
    });
  },
  async reactToAnnouncement() {
    return request('/settings/react', {
      method: 'POST',
    });
  },
};

// ─────────────────────────────────────────────────────
// Credits API
// ─────────────────────────────────────────────────────

export const creditsApi = {
  async getPublicCredits() {
    return request('/credits/public');
  },
  async getAllSections() {
    return request('/credits/sections');
  },
  async reorderSections(sectionIds) {
    return request('/credits/sections/reorder', {
      method: 'PUT',
      body: JSON.stringify({ sectionIds }),
    });
  },
  async createSection(data) {
    return request('/credits/sections', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },
  async updateSection(id, data) {
    return request(`/credits/sections/${id}`, {
      method: 'PUT',
      body: JSON.stringify(data),
    });
  },
  async deleteSection(id) {
    return request(`/credits/sections/${id}`, {
      method: 'DELETE',
    });
  },
  async getMembersBySection(sectionId) {
    return request(`/credits/sections/${sectionId}/members`);
  },
  async createMember(sectionId, formData) {
    return request(`/credits/sections/${sectionId}/members`, {
      method: 'POST',
      body: formData, // FormData
    });
  },
  async updateMember(id, formData) {
    return request(`/credits/members/${id}`, {
      method: 'PUT',
      body: formData, // FormData
    });
  },
  async deleteMember(id) {
    return request(`/credits/members/${id}`, {
      method: 'DELETE',
    });
  },
};

// ─────────────────────────────────────────────────────
// Analytics API
// ─────────────────────────────────────────────────────

export const analyticsApi = {
  async getOverview(params = {}) {
    const qs = new URLSearchParams(params).toString();
    return request(`/analytics/overview?${qs}`);
  },
  async getActivityGraph(params = {}) {
    const qs = new URLSearchParams(params).toString();
    return request(`/analytics/activity-graph?${qs}`);
  },
  async getContentEngagement(params = {}) {
    const qs = new URLSearchParams(params).toString();
    return request(`/analytics/content-engagement?${qs}`);
  },
  async getUserActivity(params = {}) {
    const qs = new URLSearchParams(params).toString();
    return request(`/analytics/users?${qs}`);
  }
};

// ─────────────────────────────────────────────────────
// Premium & Payment API
// ─────────────────────────────────────────────────────

export const paymentApi = {
  async getPlans() {
    return request('/payments/plans');
  },
  async validateCoupon(code, planId = null) {
    return request('/payments/validate-coupon', {
      method: 'POST',
      body: JSON.stringify({ code, ...(planId ? { planId } : {}) }),
    });
  },
  async createOrder(planId, couponCode = null) {
    return request('/payments/create-order', {
      method: 'POST',
      body: JSON.stringify({ planId, ...(couponCode ? { couponCode } : {}) }),
    });
  },
  async verifyPayment(verificationData) {
    return request('/payments/verify', {
      method: 'POST',
      body: JSON.stringify(verificationData),
    });
  },
  async getSubscriptionStatus() {
    return request('/payments/subscription-status');
  },
};

// ─────────────────────────────────────────────────────
// AI Integrations API (Premium Only)
// ─────────────────────────────────────────────────────

export const aiApi = {
  async chatAssistant(payload) {
    return request('/ai/assistant/chat', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },
  async summarize(payload) {
    return request('/ai/summarize', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  // Chat about the PDF that is open in the viewer. retries=0: request() would otherwise
  // auto-retry 429s, which for AI means burning the user's daily allowance / shared quota.
  async pdfChatStatus(noteId) {
    return request(`/ai/pdf-chat/${encodeURIComponent(noteId)}/status`, {}, 0);
  },
  async pdfChat({ noteId, message, history }) {
    return request('/ai/pdf-chat', {
      method: 'POST',
      body: JSON.stringify({ noteId, message, history }),
    }, 0);
  },
};

// ─────────────────────────────────────────────────────
// Admin Premium Management API
// ─────────────────────────────────────────────────────

export const adminPremiumApi = {
  async getAnalytics() {
    return request('/admin/premium/analytics');
  },
  async getUsers(params = {}) {
    const qs = new URLSearchParams(params).toString();
    return request(`/admin/premium/users?${qs}`);
  },
  async getUserDetails(userId) {
    return request(`/admin/premium/users/${userId}/details`);
  },
  async manualActivate(userId, data) {
    return request(`/admin/premium/users/${userId}/manual-activate`, {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },
  async manualExtend(userId, data) {
    return request(`/admin/premium/users/${userId}/extend`, {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },
  async manualRevoke(userId, data) {
    return request(`/admin/premium/users/${userId}/revoke`, {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },
  async getPayments(params = {}) {
    const qs = new URLSearchParams(params).toString();
    return request(`/admin/premium/payments?${qs}`);
  },
  async getAuditLogs(params = {}) {
    const qs = new URLSearchParams(params).toString();
    return request(`/admin/premium/audit-logs?${qs}`);
  },
  async getNotifications() {
    return request('/admin/premium/notifications');
  },
  async markNotificationRead(data) {
    return request('/admin/premium/notifications/mark-read', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },
  async getCoupons(params = {}) {
    const qs = new URLSearchParams(params).toString();
    return request(`/admin/premium/coupons?${qs}`);
  },
  async createCoupon(data) {
    return request('/admin/premium/coupons', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },
  async updateCoupon(id, data) {
    return request(`/admin/premium/coupons/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    });
  },
  async deleteCoupon(id) {
    return request(`/admin/premium/coupons/${id}`, {
      method: 'DELETE',
    });
  },
  async getCouponRedemptions(id) {
    return request(`/admin/premium/coupons/${id}/redemptions`);
  },
};
