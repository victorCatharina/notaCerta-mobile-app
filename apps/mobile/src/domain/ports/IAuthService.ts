export interface AuthIdentity {
  userId: string;
  email: string | null;
}

export class EmailNotConfirmedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EmailNotConfirmedError";
  }
}

export interface IAuthService {
  getCurrentIdentity(): Promise<AuthIdentity | null>;
  onAuthChange(cb: (identity: AuthIdentity | null) => void): () => void;
  signIn(email: string, password: string): Promise<AuthIdentity>;
  signUp(email: string, password: string, fullName?: string): Promise<{
    identity: AuthIdentity | null;
    requiresEmailConfirmation: boolean;
  }>;
  verifySignupOtp(email: string, token: string): Promise<AuthIdentity>;
  resendSignupOtp(email: string): Promise<void>;
  signOut(): Promise<void>;
}
