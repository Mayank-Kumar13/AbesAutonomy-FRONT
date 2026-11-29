import { createContext, useContext, useState, useEffect, useCallback, useRef } from "react";
import { authApi } from "./authApi";
import { DEFAULT_ADS_SETTINGS, mergeAdsSettings } from "../utils/adConfig";

const AuthContext = createContext(null);
const HEARTBEAT_INTERVAL_MS = 60000;

export function AuthProvider({ children }) {
  const [user, setUser] = useState(() => {
    try {
      const saved = localStorage.getItem("abes_user");
      return saved ? JSON.parse(saved) : null;
    } catch {
      return null;
    }
  });
  const [token, setToken] = useState(() => localStorage.getItem("token"));
  const [loading, setLoading] = useState(true);
  const [websiteStatus, setWebsiteStatus] = useState('LIVE');
  const [adsSettings, setAdsSettings] = useState(DEFAULT_ADS_SETTINGS);
  const [currentWatchTime, setCurrentWatchTime] = useState(0);
  const heartbeatRef = useRef(null);
  const sessionStartTimeRef = useRef(Date.now());

  const lastProfileRefreshRef = useRef(0);

  const applyUserUpdate = useCallback((nextUser) => {
    if (!nextUser) return null;
    setUser(nextUser);
    try {
      localStorage.setItem("abes_user", JSON.stringify(nextUser));
    } catch {
      // ignore storage quota errors
    }
    return nextUser;
  }, []);

  const loadProfile = useCallback(async () => {
    const storedToken = localStorage.getItem("token");
    lastProfileRefreshRef.current = Date.now();

    // Always try /auth/profile (supports both Bearer token and HttpOnly OAuth cookies)
    try {
      const [profileResult, settingsRes] = await Promise.all([
        authApi
          .getProfile()
          .then((res) => ({ ok: true, data: res?.data || null }))
          .catch((err) => ({ ok: false, status: err?.status || 0 })),
        authApi.getSettings().catch(() => ({ data: { websiteStatus: 'LIVE' } })),
      ]);

      if (settingsRes && settingsRes.data) {
        setWebsiteStatus(settingsRes.data.websiteStatus);
        if (settingsRes.data.ads) {
          setAdsSettings(mergeAdsSettings(settingsRes.data.ads));
        }
      }

      if (profileResult.ok && profileResult.data) {
        return applyUserUpdate(profileResult.data);
      }

      // Only clear stored session when server explicitly rejected credentials (401)
      if (profileResult.status === 401) {
        if (storedToken) localStorage.removeItem("token");
        localStorage.removeItem("abes_user");
        setToken(null);
        setUser(null);
        return null;
      }

      // Transient network/server failure: keep cached user if available
      const saved = localStorage.getItem("abes_user");
      if (saved) {
        try {
          const parsed = JSON.parse(saved);
          setUser(parsed);
          return parsed;
        } catch {
          setUser(null);
        }
      }
      return null;
    } catch {
      const saved = localStorage.getItem("abes_user");
      if (saved) {
        try {
          const parsed = JSON.parse(saved);
          setUser(parsed);
          return parsed;
        } catch {
          setUser(null);
        }
      }
      return null;
    } finally {
      setLoading(false);
    }
  }, [applyUserUpdate]);

  const refreshProfile = useCallback(async () => {
    return await loadProfile();
  }, [loadProfile]);

  useEffect(() => {
    loadProfile();
  }, [loadProfile]);

  // Keep subscription & user profile fresh when returning to the tab (e.g. after UPI/payment/admin change)
  useEffect(() => {
    const handleFocusSync = () => {
      if (document.hidden) return;
      const hasSession = Boolean(localStorage.getItem("token") || localStorage.getItem("abes_user"));
      if (!hasSession) return;
      if (Date.now() - lastProfileRefreshRef.current < 15000) return;
      loadProfile();
    };
    window.addEventListener("focus", handleFocusSync);
    document.addEventListener("visibilitychange", handleFocusSync);
    return () => {
      window.removeEventListener("focus", handleFocusSync);
      document.removeEventListener("visibilitychange", handleFocusSync);
    };
  }, [loadProfile]);

  // Handle single-device active session invalidation
  useEffect(() => {
    const handleConcurrentLogout = (e) => {
      setUser(null);
      setToken(null);
      localStorage.removeItem("token");
      alert(e.detail || "Your account was logged in on another device. You have been logged out on this device.");
      window.location.href = '/login';
    };
    window.addEventListener('concurrent_session_logout', handleConcurrentLogout);
    return () => window.removeEventListener('concurrent_session_logout', handleConcurrentLogout);
  }, []);

  // Real-time watch time updater for the frontend
  useEffect(() => {
    if (user) {
      sessionStartTimeRef.current = Date.now();
      const interval = setInterval(() => {
        setCurrentWatchTime((user.totalWatchTimeMs || 0) + (Date.now() - sessionStartTimeRef.current));
      }, 1000);
      return () => clearInterval(interval);
    }
  }, [user?.totalWatchTimeMs, user?._id]);

  // Watch-time heartbeat — only while a user is logged in and actively using the tab
  useEffect(() => {
    if (heartbeatRef.current) {
      clearInterval(heartbeatRef.current);
      heartbeatRef.current = null;
    }
    if (!user) return;

    let lastInteraction = Date.now();
    const handleActivity = () => {
      lastInteraction = Date.now();
    };

    window.addEventListener('mousemove', handleActivity, { passive: true });
    window.addEventListener('keydown', handleActivity, { passive: true });
    window.addEventListener('scroll', handleActivity, { passive: true });
    window.addEventListener('touchstart', handleActivity, { passive: true });

    heartbeatRef.current = setInterval(() => {
      // Skip heartbeat if tab is in background or user has been idle for > 2 minutes
      const isIdle = Date.now() - lastInteraction > 120000;
      if (document.hidden || isIdle) return;

      authApi.heartbeat(HEARTBEAT_INTERVAL_MS).catch(() => {});
    }, HEARTBEAT_INTERVAL_MS);

    return () => {
      if (heartbeatRef.current) clearInterval(heartbeatRef.current);
      window.removeEventListener('mousemove', handleActivity);
      window.removeEventListener('keydown', handleActivity);
      window.removeEventListener('scroll', handleActivity);
      window.removeEventListener('touchstart', handleActivity);
    };
  }, [user]);

  const login = async (email, password, turnstileToken) => {
    const res = await authApi.login(email, password, turnstileToken);
    if (res.data && res.data.token) {
      localStorage.setItem("token", res.data.token);
      setToken(res.data.token);
    }
    return res.data;
  };

  const register = async (name, email, password, turnstileToken) => {
    const res = await authApi.register(name, email, password, turnstileToken);
    return res.data;
  };

  const verifyOtp = async (userId, otp, purpose = "signup") => {
    const res = await authApi.verifyOtp(userId, otp, purpose);
    localStorage.setItem("token", res.data.token);
    setToken(res.data.token);
    setUser(res.data.user);
    return res.data.user;
  };

  const resendOtp = async (userId, purpose = "signup") => {
    const res = await authApi.resendOtp(userId, purpose);
    return res.data;
  };

  const setTokenAndLoad = async (newToken) => {
    if (newToken) {
      localStorage.setItem("token", newToken);
      setToken(newToken);
    }
    return await loadProfile();
  };

  const logout = () => {
    localStorage.removeItem("token");
    localStorage.removeItem("abes_user");
    setToken(null);
    setUser(null);
  };

  const updateProfile = async (updates) => {
    const res = await authApi.updateProfile(updates);
    applyUserUpdate(res.data);
    return res.data;
  };

  const value = {
    user,
    token,
    loading,
    websiteStatus,
    adsSettings,
    currentWatchTime,
    setWebsiteStatus,
    setAdsSettings,
    isAuthenticated: !!user,
    login,
    register,
    verifyOtp,
    resendOtp,
    logout,
    setTokenAndLoad,
    refreshProfile,
    applyUserUpdate,
    updateProfile,
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}