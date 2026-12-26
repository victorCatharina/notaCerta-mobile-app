import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import {
  AuthIdentity,
  EmailNotConfirmedError,
  IAuthService,
} from "../domain/ports/IAuthService";
import { SupabaseAuthService } from "../infrastructure/supabase/supabaseAuthService";
import { telemetry } from "../infrastructure/telemetry/telemetryService";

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
    telemetry.setUser(identity ? { id: identity.userId } : null);
  }, [identity]);

  useEffect(() => {
    let active = true;
    authService
      .getCurrentIdentity()
      .then((id) => {
        if (active) setIdentity(id);
      })
      .catch((err) => {
        telemetry.captureException(err, {
          area: "auth",
          eventName: "auth_error",
          extra: { op: "getCurrentIdentity" },
        });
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
      telemetry.addBreadcrumb("auth", "sign_in_started");
      try {
        const id = await authService.signIn(email, password);
        setIdentity(id);
        setIsDemoMode(false);
        telemetry.addBreadcrumb("auth", "sign_in_succeeded");
      } catch (err) {
        if (!(err instanceof EmailNotConfirmedError)) {
          telemetry.captureException(err, {
            area: "auth",
            severity: "warn",
            eventName: "auth_error",
            extra: { op: "signIn" },
          });
        }
        throw err;
      }
    },
    [authService]
  );

  const signUp = useCallback(
    async (email: string, password: string, fullName?: string) => {
      telemetry.addBreadcrumb("auth", "sign_up_started");
      try {
        const res = await authService.signUp(email, password, fullName);
        if (res.identity) {
          setIdentity(res.identity);
          setIsDemoMode(false);
        }
        telemetry.addBreadcrumb("auth", "sign_up_succeeded", {
          requiresEmailConfirmation: res.requiresEmailConfirmation,
        });
        return { requiresEmailConfirmation: res.requiresEmailConfirmation };
      } catch (err) {
        telemetry.captureException(err, {
          area: "auth",
          severity: "warn",
          eventName: "auth_error",
          extra: { op: "signUp" },
        });
        throw err;
      }
    },
    [authService]
  );

  const verifySignupOtp = useCallback(
    async (email: string, token: string) => {
      telemetry.addBreadcrumb("auth", "verify_otp_started");
      try {
        const id = await authService.verifySignupOtp(email, token);
        setIdentity(id);
        setIsDemoMode(false);
        telemetry.addBreadcrumb("auth", "verify_otp_succeeded");
      } catch (err) {
        telemetry.captureException(err, {
          area: "auth",
          severity: "warn",
          eventName: "auth_error",
          extra: { op: "verifySignupOtp" },
        });
        throw err;
      }
    },
    [authService]
  );

  const resendSignupOtp = useCallback(
    async (email: string) => {
      telemetry.addBreadcrumb("auth", "resend_otp_started");
      try {
        await authService.resendSignupOtp(email);
      } catch (err) {
        telemetry.captureException(err, {
          area: "auth",
          severity: "warn",
          eventName: "auth_error",
          extra: { op: "resendSignupOtp" },
        });
        throw err;
      }
    },
    [authService]
  );

  const signOut = useCallback(async () => {
    telemetry.addBreadcrumb("auth", "sign_out_started");
    await telemetry.flush();
    if (identity) {
      try {
        await authService.signOut();
      } catch (err) {
        telemetry.captureException(err, {
          area: "auth",
          eventName: "auth_error",
          extra: { op: "signOut" },
        });
        throw err;
      }
    }
    setIdentity(null);
    setIsDemoMode(false);
  }, [authService, identity]);

  const enterDemoMode = useCallback(() => {
    telemetry.addBreadcrumb("auth", "enter_demo_mode");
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
