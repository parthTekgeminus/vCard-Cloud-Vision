import { createContext, useState, useEffect, ReactNode, useContext } from "react";
import { updatePassword, deleteAccount as apiDeleteAccount, login as apiLogin, signup as apiSignup, getCurrentUser } from "../api";
import { User, LoginCredentials, SignupCredentials } from "../types";

interface AuthContextType {
  user: User | null;
  token: string | null;
  isAuthenticated: boolean;
  isLoading: boolean;
  login: (credentials: LoginCredentials) => Promise<void>;
  signup: (credentials: SignupCredentials) => Promise<void>;
  logout: () => void;
  deleteAccount: () => Promise<void>;
}

export const AuthContext = createContext<AuthContextType | undefined>(undefined);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [token, setToken] = useState<string | null>(localStorage.getItem("token"));
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const isAuthenticated = !!token;

  useEffect(() => {
    async function loadUser() {
      if (!token) {
        setIsLoading(false);
        return;
      }
      try {
        const u = await getCurrentUser(token);
        setUser(u);
      } catch (err) {
        setToken(null);
        localStorage.removeItem("token");
      } finally {
        setIsLoading(false);
      }
    }
    loadUser();
  }, [token]);

  const login = async (credentials: LoginCredentials) => {
    const res = await apiLogin(credentials);
    setToken(res.access_token);
    localStorage.setItem("token", res.access_token);
  };

  const signup = async (credentials: SignupCredentials) => {
    await apiSignup(credentials);
    // Auto-login after successful registration
    const res = await apiLogin({ email: credentials.email, password: credentials.password });
    setToken(res.access_token);
    localStorage.setItem("token", res.access_token);
  };

  const logout = () => {
    setUser(null);
    setToken(null);
    localStorage.removeItem("token");
  };

  const deleteAccount = async () => {
    if (!token) return;
    await apiDeleteAccount(token);
    logout();
  };

  return (
    <AuthContext.Provider value={{ user, token, isAuthenticated, isLoading, login, signup, logout, deleteAccount }}>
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
