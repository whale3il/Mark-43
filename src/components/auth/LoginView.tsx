import React, { useState } from 'react';
import {
  Lock,
  Mail,
  Eye,
  EyeOff,
  ArrowRight,
  CheckCircle2,
  AlertCircle,
  RefreshCw,
  Send,
} from 'lucide-react';
import { GoogleIcon } from './GoogleIcon';
import { AuthSplitLayout } from './AuthSplitLayout';
import { AuthService } from '../../services/authService';
import { AuthUser, LoginPayload } from '../../types/auth';
import { supabase } from '../../lib/supbase';

interface LoginViewProps {
  onSuccess: (user: AuthUser) => void;
  onNavigateToSignUp: () => void;
  onBackToLanding?: () => void;
  theme?: 'dark' | 'light';
  toggleTheme?: () => void;
}

export const LoginView: React.FC<LoginViewProps> = ({
  onSuccess,
  onNavigateToSignUp,
  onBackToLanding,
  theme = 'dark',
}) => {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  const [loading, setLoading] = useState(false);
  const [loginSuccess, setLoginSuccess] = useState<AuthUser | null>(null);
  const [error, setError] = useState<{
    code: string;
    message: string;
  } | null>(null);
  const [showVerificationAlert, setShowVerificationAlert] = useState(false);

  const [googleLoading, setGoogleLoading] = useState(false);
  const [googleError, setGoogleError] = useState<string | null>(null);

  const [showForgotPassword, setShowForgotPassword] = useState(false);
  const [forgotEmail, setForgotEmail] = useState('');
  const [forgotLoading, setForgotLoading] = useState(false);
  const [forgotSentMessage, setForgotSentMessage] = useState<string | null>(null);
  const [forgotError, setForgotError] = useState<string | null>(null);

  const triggerGoogleAuth = async () => {
    if (!supabase) {
      setGoogleError(
        'Google sign-in is not configured in this environment.'
      );
      return;
    }

    setGoogleLoading(true);
    setGoogleError(null);

    try {
      const { error: oauthError } = await supabase.auth.signInWithOAuth({
        provider: 'google',
        options: {
          redirectTo: window.location.origin,
          queryParams: {
            prompt: 'select_account',
          },
        },
      });

      if (oauthError) throw oauthError;
    } catch (err) {
      setGoogleError(
        err instanceof Error ? err.message : 'Google authentication failed.'
      );
      setGoogleLoading(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setShowVerificationAlert(false);

    const normalizedEmail = email.trim();
    if (!normalizedEmail) {
      setError({
        code: 'VALIDATION_ERROR',
        message: 'Please enter your email address.',
      });
      return;
    }

    if (!password) {
      setError({
        code: 'VALIDATION_ERROR',
        message: 'Please enter your password.',
      });
      return;
    }

    setLoading(true);

    const payload: LoginPayload = {
      email: normalizedEmail,
      password,
    };

    try {
      const response = await AuthService.login(payload);

      if (response.success && response.user) {
        setLoginSuccess(response.user);
        onSuccess(response.user);
        return;
      }

      const errCode =
        typeof response.error === 'object' && response.error?.code
          ? response.error.code
          : 'INVALID_CREDENTIALS';
      const errMessage =
        typeof response.error === 'string'
          ? response.error
          : response.error?.message ||
            'Invalid email or password. Please check your credentials and try again.';

      if (errCode === 'EMAIL_VERIFICATION_REQUIRED') {
        setShowVerificationAlert(true);
      }

      setError({
        code: errCode,
        message: errMessage,
      });
    } catch {
      setError({
        code: 'NETWORK_ERROR',
        message: 'Unable to reach WhalesVault right now. Please try again.',
      });
    } finally {
      setLoading(false);
    }
  };

  const handleForgotPasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetEmail = forgotEmail.trim();
    if (!targetEmail) return;

    setForgotLoading(true);
    setForgotError(null);

    try {
      const response = await AuthService.forgotPassword({ email: targetEmail });
      if (response.success) {
        setForgotSentMessage(
          response.message ||
            `Password reset instructions have been sent to ${targetEmail}.`
        );
      } else {
        setForgotError(
          typeof response.error === 'string'
            ? response.error
            : response.error?.message || 'Unable to process password reset request.'
        );
      }
    } catch {
      setForgotError('Unable to send password reset instructions. Please retry.');
    } finally {
      setForgotLoading(false);
    }
  };

  const isLight = theme === 'light';

  return (
    <AuthSplitLayout
      onBackToLanding={onBackToLanding}
      theme={theme}
      headline="Steward your capital"
      subtitle="Sign in to access your Naira accounts and USD wallet."
      topActionLabel="Create account"
      onTopAction={onNavigateToSignUp}
      videoEyebrow="NGN · USDC TREASURY"
      videoCaption="Private banking and digital settlement in one vault."
    >
      {/* Success Feedback */}
      {loginSuccess && (
        <div
          className={`mb-4 p-3 rounded-xl border flex items-center gap-2.5 text-xs ${
            isLight
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300'
          }`}
        >
          <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />
          <span>
            Signed in{loginSuccess.firstName ? ` as ${loginSuccess.firstName}` : ''}. Opening vault…
          </span>
        </div>
      )}

      {/* Error Message Banner */}
      {error && (
        <div
          role="alert"
          className="mb-4 p-3 rounded-xl bg-red-500/10 border border-red-500/30 flex items-start gap-2.5 text-xs text-red-600 dark:text-red-300"
        >
          <AlertCircle className="w-4 h-4 text-red-500 shrink-0 mt-0.5" />
          <span>{error.message}</span>
        </div>
      )}

      {/* Email Verification Required Alert */}
      {showVerificationAlert && (
        <div className="mb-4 p-3 rounded-xl bg-sky-500/10 border border-sky-500/30 flex items-start gap-2.5 text-xs text-sky-700 dark:text-sky-300">
          <Mail className="w-4 h-4 text-sky-500 shrink-0 mt-0.5" />
          <span>
            Please verify your email address before signing in.
          </span>
        </div>
      )}

      {/* Continue with Google */}
      <button
        type="button"
        onClick={(e) => {
          e.preventDefault();
          void triggerGoogleAuth();
        }}
        disabled={loading || googleLoading}
        className={`w-full py-2.5 px-4 rounded-xl border text-xs font-semibold flex items-center justify-center gap-2.5 transition-colors disabled:opacity-50 ${
          isLight
            ? 'border-slate-200 bg-slate-50/70 hover:bg-slate-100 text-slate-800'
            : 'border-neutral-800 bg-neutral-950 hover:bg-neutral-800/80 text-neutral-100'
        }`}
      >
        {googleLoading ? (
          <RefreshCw className="w-4 h-4 animate-spin text-neutral-400" />
        ) : (
          <GoogleIcon className="w-4 h-4" />
        )}
        <span>Continue with Google</span>
      </button>

      {googleError && (
        <div className="mt-2.5 p-2.5 rounded-xl bg-red-500/10 border border-red-500/30 flex items-start gap-2 text-xs text-red-500">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{googleError}</span>
        </div>
      )}

      {/* Divider */}
      <div className="relative my-5">
        <div className="absolute inset-0 flex items-center">
          <div className={`w-full border-t ${isLight ? 'border-slate-200' : 'border-neutral-800'}`} />
        </div>
        <div className="relative flex justify-center text-[10px] font-mono uppercase tracking-[0.2em]">
          <span className={`px-3 ${isLight ? 'bg-white text-slate-400' : 'bg-neutral-900 text-neutral-500'}`}>
            or
          </span>
        </div>
      </div>

      {/* Email & Password Form */}
      <form onSubmit={handleSubmit} noValidate className="space-y-4">
        <div>
          <label
            htmlFor="login-email"
            className={`block text-xs font-medium mb-1.5 ${isLight ? 'text-slate-700' : 'text-neutral-300'}`}
          >
            Email address
          </label>
          <div className="relative">
            <input
              id="login-email"
              name="email"
              type="email"
              autoComplete="email"
              value={email}
              onChange={(e) => {
                setEmail(e.target.value);
                if (error) setError(null);
              }}
              placeholder="you@domain.com"
              disabled={loading}
              className={`w-full pl-9 pr-3 py-2.5 rounded-xl border text-xs focus:outline-none transition-colors ${
                isLight
                  ? 'border-slate-200 bg-slate-50/70 text-slate-900 placeholder:text-slate-400 focus:bg-white focus:border-emerald-600 focus:ring-1 focus:ring-emerald-500/20'
                  : 'border-neutral-800 bg-neutral-950 text-neutral-100 placeholder:text-neutral-500 focus:border-emerald-500 focus:ring-1 focus:ring-emerald-500/25'
              }`}
              required
            />
            <Mail
              className={`w-4 h-4 absolute left-3 top-3 pointer-events-none ${
                isLight ? 'text-slate-400' : 'text-neutral-500'
              }`}
            />
          </div>
        </div>

        <div>
          <div className="flex items-center justify-between mb-1.5">
            <label
              htmlFor="login-password"
              className={`block text-xs font-medium ${isLight ? 'text-slate-700' : 'text-neutral-300'}`}
            >
              Password
            </label>
            <button
              type="button"
              onClick={() => {
                setForgotEmail(email.trim());
                setForgotError(null);
                setForgotSentMessage(null);
                setShowForgotPassword(true);
              }}
              className={`text-xs font-medium transition-colors whitespace-nowrap ${
                isLight ? 'text-emerald-700 hover:text-emerald-800' : 'text-emerald-400 hover:text-emerald-300'
              }`}
            >
              Forgot password?
            </button>
          </div>
          <div className="relative">
            <input
              id="login-password"
              name="password"
              type={showPassword ? 'text' : 'password'}
              autoComplete="current-password"
              value={password}
              onChange={(e) => {
                setPassword(e.target.value);
                if (error) setError(null);
              }}
              placeholder="Enter your password"
              disabled={loading}
              className={`w-full pl-9 pr-10 py-2.5 rounded-xl border text-xs focus:outline-none transition-colors ${
                isLight
                  ? 'border-slate-200 bg-slate-50/70 text-slate-900 placeholder:text-slate-400 focus:bg-white focus:border-emerald-600 focus:ring-1 focus:ring-emerald-500/20'
                  : 'border-neutral-800 bg-neutral-950 text-neutral-100 placeholder:text-neutral-500 focus:border-emerald-500 focus:ring-1 focus:ring-emerald-500/25'
              }`}
              required
            />
            <Lock
              className={`w-4 h-4 absolute left-3 top-3 pointer-events-none ${
                isLight ? 'text-slate-400' : 'text-neutral-500'
              }`}
            />
            <button
              type="button"
              onClick={() => setShowPassword((prev) => !prev)}
              aria-label={showPassword ? 'Hide password' : 'Show password'}
              className={`absolute right-3 top-3 ${
                isLight ? 'text-slate-400 hover:text-slate-700' : 'text-neutral-400 hover:text-neutral-200'
              }`}
              tabIndex={-1}
            >
              {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
            </button>
          </div>
        </div>

        <button
          type="submit"
          disabled={loading}
          className="w-full py-2.5 px-4 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-neutral-950 font-semibold text-xs flex items-center justify-center gap-2 transition-colors disabled:opacity-50"
        >
          {loading ? (
            <span className="inline-flex items-center gap-2">
              <RefreshCw className="w-3.5 h-3.5 animate-spin" />
              <span>Signing in…</span>
            </span>
          ) : (
            <>
              <span>Sign in</span>
              <ArrowRight className="w-4 h-4" />
            </>
          )}
        </button>
      </form>

      {/* Create account prompt */}
      <div className={`mt-5 pt-4 border-t text-center ${isLight ? 'border-slate-100' : 'border-neutral-800'}`}>
        <p className={`text-xs ${isLight ? 'text-slate-500' : 'text-neutral-400'}`}>
          New to WhalesVault?{' '}
          <button
            type="button"
            onClick={onNavigateToSignUp}
            className={`font-semibold underline underline-offset-4 ml-1 transition-colors ${
              isLight ? 'text-slate-900 hover:text-emerald-700' : 'text-neutral-100 hover:text-emerald-400'
            }`}
          >
            Create account
          </button>
        </p>
      </div>

      {/* Forgot Password Modal */}
      {showForgotPassword && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs">
          <div
            className={`w-full max-w-sm rounded-2xl border p-6 shadow-2xl ${
              isLight ? 'border-slate-200 bg-white text-slate-900' : 'border-neutral-800 bg-neutral-900 text-neutral-100'
            }`}
          >
            <h2 className="text-base font-semibold mb-1">Reset password</h2>
            <p className={`text-xs mb-4 ${isLight ? 'text-slate-500' : 'text-neutral-400'}`}>
              Enter your account email and we will send recovery instructions.
            </p>

            {forgotSentMessage ? (
              <div className="space-y-4">
                <div
                  className={`p-3 rounded-xl border text-xs flex items-start gap-2.5 ${
                    isLight
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                      : 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                  }`}
                >
                  <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-500" />
                  <span>{forgotSentMessage}</span>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setShowForgotPassword(false);
                    setForgotSentMessage(null);
                    setForgotEmail('');
                  }}
                  className={`w-full py-2.5 rounded-xl text-xs font-semibold ${
                    isLight ? 'bg-slate-100 hover:bg-slate-200 text-slate-800' : 'bg-neutral-800 hover:bg-neutral-700 text-neutral-100'
                  }`}
                >
                  Back to sign in
                </button>
              </div>
            ) : (
              <form onSubmit={handleForgotPasswordSubmit} className="space-y-4">
                {forgotError && (
                  <div className="p-2.5 rounded-xl bg-red-500/10 border border-red-500/30 text-xs text-red-500 flex items-start gap-2">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>{forgotError}</span>
                  </div>
                )}

                <div>
                  <label
                    htmlFor="forgot-email"
                    className={`block text-xs font-medium mb-1.5 ${isLight ? 'text-slate-700' : 'text-neutral-300'}`}
                  >
                    Email address
                  </label>
                  <input
                    id="forgot-email"
                    type="email"
                    value={forgotEmail}
                    onChange={(e) => setForgotEmail(e.target.value)}
                    placeholder="you@domain.com"
                    className={`w-full px-3 py-2.5 rounded-xl border text-xs focus:outline-none ${
                      isLight
                        ? 'border-slate-200 bg-slate-50 text-slate-900 focus:border-emerald-600'
                        : 'border-neutral-800 bg-neutral-950 text-neutral-100 focus:border-emerald-500'
                    }`}
                    required
                  />
                </div>

                <div className="flex items-center justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      setShowForgotPassword(false);
                      setForgotError(null);
                    }}
                    className={`px-3 py-2 rounded-lg text-xs font-medium ${
                      isLight ? 'text-slate-600 hover:text-slate-900' : 'text-neutral-400 hover:text-neutral-100'
                    }`}
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={forgotLoading || !forgotEmail.trim()}
                    className="px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-neutral-950 font-semibold text-xs flex items-center gap-1.5 disabled:opacity-50"
                  >
                    {forgotLoading ? (
                      <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Send className="w-3.5 h-3.5" />
                    )}
                    <span>Send reset link</span>
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}
    </AuthSplitLayout>
  );
};