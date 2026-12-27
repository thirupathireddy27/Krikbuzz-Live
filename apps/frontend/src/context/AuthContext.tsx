import {
  createContext,
  useContext,
  useMemo,
  useState,
  type ReactNode
} from "react";
import type { AuthUser } from "../types";
import { clearAuth, saveAuth } from "../lib/api";

interface AuthContextValue {
  user: AuthUser | null;
  token: string | null;
  login: (token: string, user: AuthUser) => void;
  logout: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

function readStoredAuth(): { token: string | null; user: AuthUser | null } {
  const token = localStorage.getItem("krikbuzz_token");
  const rawUser = localStorage.getItem("krikbuzz_user");
  try {
    return { token, user: rawUser ? (JSON.parse(rawUser) as AuthUser) : null };
  } catch {
    clearAuth();
    return { token: null, user: null };
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [auth, setAuth] = useState(readStoredAuth);

  const value = useMemo<AuthContextValue>(
    () => ({
      ...auth,
      login(token, user) {
        saveAuth(token, user);
        setAuth({ token, user });
      },
      logout() {
        clearAuth();
        setAuth({ token: null, user: null });
      }
    }),
    [auth]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const value = useContext(AuthContext);
  if (!value) {
    throw new Error("useAuth must be used inside AuthProvider.");
  }
  return value;
}
