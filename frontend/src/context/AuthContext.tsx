import { createContext, useState, useEffect, ReactNode, useContext } from "react";
import {
  sendOtp as apiSendOtp,
  verifyOtp as apiVerifyOtp,
  getCurrentUser,
  updateUserProfile,
  logoutUser,
  deleteAccount as apiDeleteAccount,
} from "../api";
import { User, SendOtpResponse, VerifyOtpResponse } from "../types";

interface AuthContextType {
  user: User | null;
  token: string | null;
  isAuthenticated: boolean;
  isLoading: boolean;
  sendOtp: (phone: string, countryCode?: string) => Promise<SendOtpResponse["data"]>;
  verifyOtp: (challengeId: string, otp: string, fullName?: string) => Promise<VerifyOtpResponse>;
  updateProfile: (fullName: string) => Promise<void>;
  logout: () => Promise<void>;
  deleteAccount: () => Promise<void>;
}

const MOCK_DEV_USER: User = {
  id: "local-dev-user",
  phone: "919876543210",
  email: "dev@bizscan.jsgbiznetwork.com",
  full_name: "Local Dev User",
  is_verified: true,
};

const isDevAuthBypass =
  import.meta.env.VITE_DEV_AUTH_BYPASS === "true" ||
  import.meta.env.DEV_AUTH_BYPASS === "true";

function getStoredUser(): User | null {
  try {
    const raw = localStorage.getItem("user");
    if (raw) return JSON.parse(raw);
  } catch {}
  return isDevAuthBypass ? MOCK_DEV_USER : null;
}

export const AuthContext = createContext<AuthContextType | undefined>(undefined);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [token, setToken] = useState<string | null>(() => localStorage.getItem("token") || (isDevAuthBypass ? "dev-bypass-token" : null));
  const [user, setUser] = useState<User | null>(() => getStoredUser());
  const [isLoading, setIsLoading] = useState<boolean>(() => isDevAuthBypass ? false : Boolean(token && !getStoredUser()));

  const isAuthenticated = isDevAuthBypass || Boolean(token);

  useEffect(() => {
    async function loadUser() {
      if (!token || isDevAuthBypass) {
        if (isDevAuthBypass && !user) {
          setUser(MOCK_DEV_USER);
        }
        setIsLoading(false);
        return;
      }
      try {
        const u = await getCurrentUser(token);
        setUser(u);
        localStorage.setItem("user", JSON.stringify(u));
      } catch (err: any) {
        if (isDevAuthBypass) {
          setUser(MOCK_DEV_USER);
          setIsLoading(false);
          return;
        }
        const msg = String(err?.message || "");
        // Only clear credentials if explicitly unauthorized / token invalid
        if (msg.includes("401") || msg.includes("Unauthorized") || msg.includes("Invalid token") || msg.includes("expired")) {
          setUser(null);
          setToken(null);
          localStorage.removeItem("token");
          localStorage.removeItem("user");
        }
      } finally {
        setIsLoading(false);
      }
    }
    loadUser();
  }, [token]);

  const sendOtp = async (phone: string, countryCode: string = "+91") => {
    const res = await apiSendOtp(phone, countryCode);
    return res.data;
  };

  const verifyOtp = async (challengeId: string, otp: string, fullName?: string) => {
    const res: VerifyOtpResponse = await apiVerifyOtp(challengeId, otp, fullName);
    setToken(res.access_token);
    setUser(res.user);
    localStorage.setItem("token", res.access_token);
    if (res.user) {
      localStorage.setItem("user", JSON.stringify(res.user));
    }
    return res;
  };

  const updateProfile = async (fullName: string) => {
    const updatedUser = await updateUserProfile({ full_name: fullName });
    setUser(updatedUser);
    localStorage.setItem("user", JSON.stringify(updatedUser));
  };

  const logout = async () => {
    await logoutUser();
    setUser(null);
    setToken(null);
    localStorage.removeItem("token");
    localStorage.removeItem("user");
  };

  const deleteAccount = async () => {
    if (token) {
      await apiDeleteAccount(token);
    }
    await logout();
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        token,
        isAuthenticated,
        isLoading,
        sendOtp,
        verifyOtp,
        updateProfile,
        logout,
        deleteAccount,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error("useAuth must be used within an AuthProvider");
  }
  return context;
};
