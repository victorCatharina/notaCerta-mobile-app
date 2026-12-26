import {
  AuthIdentity,
  EmailNotConfirmedError,
  IAuthService,
} from "../../domain/ports/IAuthService";
import { supabase } from "./client";

function formatAuthError(message: string | undefined, fallback: string): string {
  if (!message) return fallback;
  const lower = message.toLowerCase();
  if (
    lower.includes("token has expired") ||
    lower.includes("otp_expired") ||
    lower.includes("invalid") && lower.includes("otp") ||
    lower.includes("token") && lower.includes("invalid")
  ) {
    return "Código inválido ou expirado. Confira o e-mail ou solicite um novo código.";
  }
  if (
    lower.includes("rate limit") ||
    lower.includes("security purposes") ||
    lower.includes("after")
  ) {
    return "Aguarde alguns segundos antes de solicitar um novo código.";
  }
  if (lower.includes("invalid login credentials")) {
    return "E-mail ou senha inválidos.";
  }
  return message;
}

export class SupabaseAuthService implements IAuthService {
  async getCurrentIdentity(): Promise<AuthIdentity | null> {
    const { data, error } = await supabase.auth.getClaims();
    if (error || !data?.claims?.sub) return null;
    return {
      userId: data.claims.sub,
      email: (data.claims.email as string | undefined) ?? null,
    };
  }

  onAuthChange(cb: (identity: AuthIdentity | null) => void): () => void {
    const { data } = supabase.auth.onAuthStateChange(async () => {
      const identity = await this.getCurrentIdentity();
      cb(identity);
    });
    return () => {
      data.subscription.unsubscribe();
    };
  }

  async signIn(email: string, password: string): Promise<AuthIdentity> {
    const { data, error } = await supabase.auth.signInWithPassword({
      email: email.trim(),
      password,
    });
    if (
      error?.code === "email_not_confirmed" ||
      error?.message.toLowerCase().includes("email not confirmed")
    ) {
      throw new EmailNotConfirmedError(
        "Seu e-mail ainda não foi confirmado. Insira o código de 8 dígitos enviado para o seu e-mail."
      );
    }
    if (error || !data.user) {
      throw new Error(
        formatAuthError(error?.message, "Falha ao entrar com e-mail e senha.")
      );
    }
    return {
      userId: data.user.id,
      email: data.user.email ?? null,
    };
  }

  async signUp(
    email: string,
    password: string,
    fullName?: string
  ): Promise<{
    identity: AuthIdentity | null;
    requiresEmailConfirmation: boolean;
  }> {
    const { data, error } = await supabase.auth.signUp({
      email: email.trim(),
      password,
      options: {
        data: { full_name: fullName?.trim() ?? "" },
      },
    });
    if (error) {
      throw new Error(formatAuthError(error.message, "Não foi possível criar a conta."));
    }
    if (!data.session || !data.user) {
      return { identity: null, requiresEmailConfirmation: true };
    }
    return {
      identity: {
        userId: data.user.id,
        email: data.user.email ?? null,
      },
      requiresEmailConfirmation: false,
    };
  }

  async verifySignupOtp(email: string, token: string): Promise<AuthIdentity> {
    const { data, error } = await supabase.auth.verifyOtp({
      email: email.trim(),
      token: token.trim(),
      type: "email",
    });
    if (error || !data.user) {
      throw new Error(
        formatAuthError(error?.message, "Código inválido ou expirado.")
      );
    }
    return {
      userId: data.user.id,
      email: data.user.email ?? null,
    };
  }

  async resendSignupOtp(email: string): Promise<void> {
    const { error } = await supabase.auth.resend({
      type: "signup",
      email: email.trim(),
    });
    if (error) {
      throw new Error(
        formatAuthError(error.message, "Não foi possível reenviar o código.")
      );
    }
  }

  async signOut(): Promise<void> {
    const { error } = await supabase.auth.signOut();
    if (error) throw new Error(error.message);
  }
}
