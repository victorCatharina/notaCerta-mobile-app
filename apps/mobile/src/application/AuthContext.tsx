import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { AuthIdentity, IAuthService } from "../domain/ports/IAuthService";
import { SupabaseAuthService } from "../infrastructure/supabase/supabaseAuthService";

interface AuthContextValue {
  identity: AuthIdentity | null;
  isDemoMode: boolean;
  isAuthReady: boolean;
  signIn: (email: string, password: string) => Promise<void>;
  signUp: (email: string, password: string, fullName?: string) => Promise<{
    requiresEmailConfirmation: boolean;
  }>;
  verifySignupOtp: (email: string, token: string) => Promise<void>;
  resendSignupOtp: (email: string) => Promise<void>;
  signOut: () => Promise<void>;
  enterDemoMode: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const authService: IAuthService = useMemo(() => new SupabaseAuthService(), []);
  const [identity, setIdentity] = useState<AuthIdentity | null>(null);
  const [isDemoMode, setIsDemoMode] = useState(false);
  const [isAuthReady, setIsAuthReady] = useState(false);

  useEffect(() => {
    let active = true;
    authService
      .getCurrentIdentity()
      .then((id) => {
        if (active) setIdentity(id);
      })
      .finally(() => {
        if (active) setIsAuthReady(true);
      });

    const unsubscribe = authService.onAuthChange((id) => {
      setIdentity(id);
      if (id) setIsDemoMode(false);
    });

    return () => {
      active = false;
      unsubscribe();
    };
  }, [authService]);

  const signIn = useCallback(
    async (email: string, password: string) => {
      const id = await authService.signIn(email, password);
      setIdentity(id);
      setIsDemoMode(false);
    },
    [authService]
  );

  const signUp = useCallback(
    async (email: string, password: string, fullName?: string) => {
      const res = await authService.signUp(email, password, fullName);
      if (res.identity) {
        setIdentity(res.identity);
        setIsDemoMode(false);
      }
      return { requiresEmailConfirmation: res.requiresEmailConfirmation };
    },
    [authService]
  );

  const verifySignupOtp = useCallback(
    async (email: string, token: string) => {
      const id = await authService.verifySignupOtp(email, token);
      setIdentity(id);
      setIsDemoMode(false);
    },
    [authService]
  );

  const resendSignupOtp = useCallback(
    async (email: string) => {
      await authService.resendSignupOtp(email);
    },
    [authService]
  );

  const signOut = useCallback(async () => {
    if (identity) {
      await authService.signOut();
    }
    setIdentity(null);
    setIsDemoMode(false);
  }, [authService, identity]);

  const enterDemoMode = useCallback(() => {
    setIsDemoMode(true);
  }, []);

  return (
    <AuthContext.Provider
      value={{
        identity,
        isDemoMode,
        isAuthReady,
        signIn,
        signUp,
        verifySignupOtp,
        resendSignupOtp,
        signOut,
        enterDemoMode,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth deve ser usado dentro de AuthProvider.");
  return ctx;
}
