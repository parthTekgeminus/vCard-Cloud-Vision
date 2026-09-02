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

export const AuthContext = createContext<AuthContextType | undefined>(undefined);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [token, setToken] = useState<string | null>(localStorage.getItem("token"));
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const isAuthenticated = Boolean(user && token);

  useEffect(() => {
    async function loadUser() {
      if (!token) {
        setUser(null);
        setIsLoading(false);
        return;
      }
      try {
        const u = await getCurrentUser(token);
        setUser(u);
      } catch {
        setUser(null);
        setToken(null);
        localStorage.removeItem("token");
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
    return res;
  };

  const updateProfile = async (fullName: string) => {
    const updatedUser = await updateUserProfile({ full_name: fullName });
    setUser(updatedUser);
  };

  const logout = async () => {
    await logoutUser();
    setUser(null);
    setToken(null);
    localStorage.removeItem("token");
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
