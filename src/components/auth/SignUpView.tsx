import React, { useState, useRef, useEffect } from 'react';
import {
  Mail,
  Lock,
  Eye,
  EyeOff,
  ArrowRight,
  ArrowLeft,
  CheckCircle2,
  AlertCircle,
  KeyRound,
  RefreshCw,
} from 'lucide-react';
import { GoogleIcon } from './GoogleIcon';
import { AuthSplitLayout } from './AuthSplitLayout';
import { AuthService } from '../../services/authService';
import { AuthUser } from '../../types/auth';
import { supabase } from '../../lib/supbase';

interface SignUpViewProps {
  onSuccess: (user: AuthUser) => void;
  onNavigateToLogin: () => void;
  onBackToLanding?: () => void;
  theme?: 'dark' | 'light';
  toggleTheme?: () => void;
}

type SignUpStep = 'FORM' | 'VERIFICATION';

export const SignUpView: React.FC<SignUpViewProps> = ({
  onSuccess,
  onNavigateToLogin,
  onBackToLanding,
  theme = 'dark',
}) => {
  const [step, setStep] = useState<SignUpStep>('FORM');

  // Email + password only (WhalesVault assigns username)
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [touched, setTouched] = useState<{ email?: boolean; password?: boolean }>({});
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [apiError, setApiError] = useState<string | null>(null);

  // Google Auth State
  const [googleLoading, setGoogleLoading] = useState(false);
  const [googleError, setGoogleError] = useState<string | null>(null);

  // 6-Digit OTP Verification State (strings only so leading zeros are preserved)
  const [codeDigits, setCodeDigits] = useState<string[]>(['', '', '', '', '', '']);
  const [verificationError, setVerificationError] = useState<string | null>(null);
  const [isVerifying, setIsVerifying] = useState(false);
  const [isCheckingSession, setIsCheckingSession] = useState(false);
  const [sessionCheckError, setSessionCheckError] = useState<string | null>(null);
  const [resendCooldown, setResendCooldown] = useState(30);
  const [isResending, setIsResending] = useState(false);
  const [resendNotice, setResendNotice] = useState<string | null>(null);
  const digitInputRefs = useRef<(HTMLInputElement | null)[]>([]);
  const verificationInFlight = useRef(false);

  useEffect(() => {
    if (step !== 'VERIFICATION' || resendCooldown <= 0) return;
    const timer = window.setTimeout(() => setResendCooldown((prev) => prev - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [step, resendCooldown]);

  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  const hasMinLength = password.length >= 8;
  const hasUpper = /[A-Z]/.test(password);
  const hasLower = /[a-z]/.test(password);
  const hasNumber = /[0-9]/.test(password);
  const hasSpecial = /[^A-Za-z0-9]/.test(password);
  const passedCriteria = [hasMinLength, hasUpper, hasLower, hasNumber, hasSpecial].filter(Boolean).length;
  const isPasswordStrong = hasMinLength && passedCriteria >= 3;

  const fieldErrors: { email?: string; password?: string } = {};
  if (touched.email) {
    if (!email.trim()) {
      fieldErrors.email = 'Email address is required.';
    } else if (!emailRegex.test(email.trim())) {
      fieldErrors.email = 'Enter a valid email address.';
    }
  }
  if (touched.password) {
    if (!password) {
      fieldErrors.password = 'Password is required.';
    } else if (!hasMinLength) {
      fieldErrors.password = 'Use at least 8 characters.';
    } else if (!isPasswordStrong) {
      fieldErrors.password = 'Include uppercase, lowercase, and a number or symbol.';
    }
  }

  const handleSubmitForm = async (e: React.FormEvent) => {
    e.preventDefault();
    setTouched({ email: true, password: true });
    setApiError(null);

    const normalizedEmail = email.trim().toLowerCase();
    if (!emailRegex.test(normalizedEmail) || !isPasswordStrong || isSubmitting) {
      return;
    }

    setIsSubmitting(true);

    try {
      const response = await AuthService.register({
        email: normalizedEmail,
        password,
      });

      if (!response.success) {
        const errorMsg =
          typeof response.error === 'string'
            ? response.error
            : response.error?.message || 'Could not create your account. Please check your details.';
        setApiError(errorMsg);
        return;
      }

      setCodeDigits(['', '', '', '', '', '']);
      setVerificationError(null);
      setSessionCheckError(null);
      setResendNotice(null);
      setResendCooldown(30);
      setStep('VERIFICATION');
    } catch {
      setApiError('Unable to reach registration servers right now. Please try again.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const updateVerificationDigits = (digits: string[]) => {
    setCodeDigits(digits);
    setVerificationError(null);
    const fullCode = digits.join('');
    if (/^\d{6}$/.test(fullCode)) void verifyCode(fullCode);
  };

  const handleDigitPaste = (event: React.ClipboardEvent<HTMLInputElement>) => {
    const code = event.clipboardData.getData('text').replace(/\D/g, '');
    if (code.length !== 6) return;
    event.preventDefault();
    updateVerificationDigits(code.split(''));
  };

  const handleDigitChange = (index: number, value: string) => {
    const cleaned = value.replace(/\D/g, '');

    if (!cleaned) {
      const next = [...codeDigits];
      next[index] = '';
      setCodeDigits(next);
      return;
    }

    const next = [...codeDigits];

    if (cleaned.length > 1) {
      const chars = cleaned.slice(0, 6).split('');
      chars.forEach((char, offset) => {
        const targetIdx = index + offset < 6 ? index + offset : offset;
        if (index === 0 || cleaned.length >= 6) {
          next[offset] = char;
        } else if (targetIdx < 6) {
          next[targetIdx] = char;
        }
      });
      updateVerificationDigits(next);
      const focusIdx = Math.min(index === 0 || cleaned.length >= 6 ? chars.length - 1 : index + chars.length - 1, 5);
      digitInputRefs.current[focusIdx]?.focus();
      return;
    }

    next[index] = cleaned;
    updateVerificationDigits(next);

    if (index < 5) {
      digitInputRefs.current[index + 1]?.focus();
    }
  };

  const handleDigitKeyDown = (index: number, e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Backspace' && !codeDigits[index] && index > 0) {
      digitInputRefs.current[index - 1]?.focus();
    } else if (e.key === 'ArrowLeft' && index > 0) {
      digitInputRefs.current[index - 1]?.focus();
    } else if (e.key === 'ArrowRight' && index < 5) {
      digitInputRefs.current[index + 1]?.focus();
    }
  };

  /**
   * Confirms HTTP-only cookie session with GET /api/auth/me (credentials included).
   * Only enters the authenticated app (and lets Privy mount) after /me returns 200.
   */
  const verifySessionAndEnter = async () => {
    setIsCheckingSession(true);
    setSessionCheckError(null);

    try {
      const meResponse = await AuthService.restoreCustomerSession();
      if (meResponse.success && meResponse.data) {
        onSuccess(meResponse.data);
        return;
      }

      const errMsg =
        typeof meResponse.error === 'string'
          ? meResponse.error
          : meResponse.error?.message ||
            'Your email was verified, but we could not confirm your active session.';
      setSessionCheckError(errMsg);
    } catch {
      setSessionCheckError(
        'Your email was verified, but checking your session failed. Please retry or sign in.'
      );
    } finally {
      setIsCheckingSession(false);
    }
  };

  const verifyCode = async (fullCode: string) => {
    if (verificationInFlight.current || isResending || isCheckingSession) return;

    if (fullCode.length !== 6 || !/^\d{6}$/.test(fullCode)) {
      setVerificationError('Enter all 6 digits from your verification email.');
      return;
    }

    setVerificationError(null);
    setSessionCheckError(null);
    verificationInFlight.current = true;
    setIsVerifying(true);

    try {
      const response = await AuthService.verifyEmail({
        email: email.trim().toLowerCase(),
        token: fullCode,
      });

      if (!response.success) {
        const errorMsg =
          typeof response.error === 'string'
            ? response.error
            : response.error?.message || 'Invalid or expired verification code.';
        setVerificationError(errorMsg);
        return;
      }

      await verifySessionAndEnter();
    } catch {
      setVerificationError('Verification failed. Please check your connection and try again.');
    } finally {
      verificationInFlight.current = false;
      setIsVerifying(false);
    }
  };

  const handleVerifyCodeSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    void verifyCode(codeDigits.join(''));
  };

  const handleResendCode = async () => {
    if (resendCooldown > 0 || isResending || verificationInFlight.current || isCheckingSession) return;

    setIsResending(true);
    setVerificationError(null);
    setResendNotice(null);

    try {
      const response = await AuthService.resendVerificationCode(email.trim().toLowerCase());
      if (response.success) {
        setCodeDigits(['', '', '', '', '', '']);
        setResendCooldown(60);
        setResendNotice(response.message || 'A new 6-digit code has been sent to your email.');
      } else {
        const errorMsg =
          typeof response.error === 'string'
            ? response.error
            : response.error?.message || 'Failed to resend verification code.';
        setVerificationError(errorMsg);
      }
    } catch {
      setVerificationError('Network error while resending verification code.');
    } finally {
      setIsResending(false);
    }
  };

  const triggerGoogleAuth = async () => {
    if (!supabase) {
      setGoogleError('Google sign-in is not configured in this environment.');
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
      setGoogleError(err instanceof Error ? err.message : 'Google authentication failed.');
      setGoogleLoading(false);
    }
  };

  const isLight = theme === 'light';
  const normalizedEmailDisplay = email.trim().toLowerCase() || 'your email';

  return (
    <AuthSplitLayout
      onBackToLanding={onBackToLanding}
      theme={theme}
      headline={step === 'VERIFICATION' ? 'Verify your email' : 'Open your vault'}
      subtitle={
        step === 'VERIFICATION'
          ? `Enter the 6-digit code sent to ${normalizedEmailDisplay}.`
          : 'Create your WhalesVault account with your email and password.'
      }
      topActionLabel="Sign in"
      onTopAction={onNavigateToLogin}
      videoEyebrow="NGN · USDC TREASURY"
      videoCaption="Private banking and digital settlement in one vault."
    >
      {step === 'FORM' && (
        <div>
          {/* Continue with Google */}
          <button
            type="button"
            onClick={() => void triggerGoogleAuth()}
            disabled={googleLoading || isSubmitting}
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

          {apiError && (
            <div
              role="alert"
              className="mb-4 p-3 rounded-xl bg-red-500/10 border border-red-500/30 flex items-start gap-2.5 text-xs text-red-600 dark:text-red-300"
            >
              <AlertCircle className="w-4 h-4 text-red-500 shrink-0 mt-0.5" />
              <span>{apiError}</span>
            </div>
          )}

          <form onSubmit={handleSubmitForm} noValidate className="space-y-4">
            <div>
              <label
                htmlFor="signup-email"
                className={`block text-xs font-medium mb-1.5 ${isLight ? 'text-slate-700' : 'text-neutral-300'}`}
              >
                Email address
              </label>
              <div className="relative">
                <input
                  id="signup-email"
                  name="email"
                  type="email"
                  autoComplete="email"
                  value={email}
                  onChange={(e) => {
                    setEmail(e.target.value);
                    if (apiError) setApiError(null);
                  }}
                  onBlur={() => setTouched((prev) => ({ ...prev, email: true }))}
                  placeholder="you@domain.com"
                  disabled={isSubmitting}
                  className={`w-full pl-9 pr-3 py-2.5 rounded-xl border text-xs focus:outline-none transition-colors ${
                    fieldErrors.email
                      ? 'border-red-500/70 focus:border-red-500 bg-red-500/5'
                      : isLight
                      ? 'border-slate-200 bg-slate-50/70 text-slate-900 placeholder:text-slate-400 focus:bg-white focus:border-emerald-600 focus:ring-1 focus:ring-emerald-500/20'
                      : 'border-neutral-800 bg-neutral-950 text-neutral-100 placeholder:text-neutral-500 focus:border-emerald-500 focus:ring-1 focus:ring-emerald-500/25'
                  }`}
                />
                <Mail
                  className={`w-4 h-4 absolute left-3 top-3 pointer-events-none ${
                    isLight ? 'text-slate-400' : 'text-neutral-500'
                  }`}
                />
              </div>
              {fieldErrors.email && (
                <p className="mt-1.5 text-[11px] text-red-500 flex items-center gap-1">
                  <AlertCircle className="w-3 h-3 shrink-0" />
                  <span>{fieldErrors.email}</span>
                </p>
              )}
            </div>

            <div>
              <label
                htmlFor="signup-password"
                className={`block text-xs font-medium mb-1.5 ${isLight ? 'text-slate-700' : 'text-neutral-300'}`}
              >
                Password
              </label>
              <div className="relative">
                <input
                  id="signup-password"
                  name="password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="new-password"
                  value={password}
                  onChange={(e) => {
                    setPassword(e.target.value);
                    if (apiError) setApiError(null);
                  }}
                  onBlur={() => setTouched((prev) => ({ ...prev, password: true }))}
                  placeholder="At least 8 characters"
                  disabled={isSubmitting}
                  className={`w-full pl-9 pr-10 py-2.5 rounded-xl border text-xs focus:outline-none transition-colors ${
                    fieldErrors.password
                      ? 'border-red-500/70 focus:border-red-500 bg-red-500/5'
                      : isLight
                      ? 'border-slate-200 bg-slate-50/70 text-slate-900 placeholder:text-slate-400 focus:bg-white focus:border-emerald-600 focus:ring-1 focus:ring-emerald-500/20'
                      : 'border-neutral-800 bg-neutral-950 text-neutral-100 placeholder:text-neutral-500 focus:border-emerald-500 focus:ring-1 focus:ring-emerald-500/25'
                  }`}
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

              {/* Quiet password strength bar */}
              {password && (
                <div className="mt-2 flex items-center gap-2">
                  <div className={`flex-1 h-1 rounded-full overflow-hidden flex gap-1 ${isLight ? 'bg-slate-200' : 'bg-neutral-800'}`}>
                    <div className={`h-full flex-1 rounded-full ${passedCriteria >= 1 ? (passedCriteria <= 2 ? 'bg-red-500' : passedCriteria < 5 ? 'bg-amber-400' : 'bg-emerald-500') : 'bg-transparent'}`} />
                    <div className={`h-full flex-1 rounded-full ${passedCriteria >= 3 ? (passedCriteria < 5 ? 'bg-amber-400' : 'bg-emerald-500') : 'bg-transparent'}`} />
                    <div className={`h-full flex-1 rounded-full ${passedCriteria >= 4 ? (passedCriteria < 5 ? 'bg-amber-400' : 'bg-emerald-500') : 'bg-transparent'}`} />
                    <div className={`h-full flex-1 rounded-full ${passedCriteria >= 5 ? 'bg-emerald-500' : 'bg-transparent'}`} />
                  </div>
                  <span className={`text-[11px] font-mono ${passedCriteria <= 2 ? 'text-red-500' : passedCriteria < 5 ? 'text-amber-500' : 'text-emerald-500'}`}>
                    {passedCriteria <= 2 ? 'Weak' : passedCriteria < 5 ? 'Good' : 'Strong'}
                  </span>
                </div>
              )}

              {fieldErrors.password && (
                <p className="mt-1.5 text-[11px] text-red-500 flex items-center gap-1">
                  <AlertCircle className="w-3 h-3 shrink-0" />
                  <span>{fieldErrors.password}</span>
                </p>
              )}
            </div>

            <button
              type="submit"
              disabled={isSubmitting}
              className="w-full py-2.5 px-4 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-neutral-950 font-semibold text-xs flex items-center justify-center gap-2 transition-colors disabled:opacity-50"
            >
              {isSubmitting ? (
                <span className="inline-flex items-center gap-2">
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                  <span>Creating account…</span>
                </span>
              ) : (
                <>
                  <span>Create account</span>
                  <ArrowRight className="w-4 h-4" />
                </>
              )}
            </button>
          </form>

          <p className={`mt-4 text-[11px] leading-relaxed text-center ${isLight ? 'text-slate-500' : 'text-neutral-500'}`}>
            WhalesVault assigns your handle automatically once your email is verified.
          </p>

          <div className={`mt-5 pt-4 border-t text-center ${isLight ? 'border-slate-100' : 'border-neutral-800'}`}>
            <p className={`text-xs ${isLight ? 'text-slate-500' : 'text-neutral-400'}`}>
              Already have an account?{' '}
              <button
                type="button"
                onClick={onNavigateToLogin}
                className={`font-semibold underline underline-offset-4 ml-1 transition-colors ${
                  isLight ? 'text-slate-900 hover:text-emerald-700' : 'text-neutral-100 hover:text-emerald-400'
                }`}
              >
                Sign in
              </button>
            </p>
          </div>
        </div>
      )}

      {step === 'VERIFICATION' && (
        <div className="space-y-4">
          <div className="flex items-center justify-center">
            <div
              className={`w-11 h-11 rounded-xl border flex items-center justify-center ${
                isLight
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                  : 'bg-emerald-500/15 border-emerald-500/30 text-emerald-400'
              }`}
            >
              <KeyRound className="w-5 h-5" />
            </div>
          </div>

          {resendNotice && (
            <div
              className={`p-3 rounded-xl border text-xs flex items-start gap-2 ${
                isLight
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                  : 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
              }`}
            >
              <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" />
              <span>{resendNotice}</span>
            </div>
          )}

          {verificationError && (
            <div
              role="alert"
              className="p-3 rounded-xl bg-red-500/10 border border-red-500/30 flex items-start gap-2 text-xs text-red-600 dark:text-red-300"
            >
              <AlertCircle className="w-4 h-4 text-red-500 shrink-0 mt-0.5" />
              <span>{verificationError}</span>
            </div>
          )}

          {sessionCheckError ? (
            <div className="space-y-4">
              <div
                role="alert"
                className="p-3.5 rounded-xl bg-amber-500/10 border border-amber-500/30 flex items-start gap-2.5 text-xs text-amber-700 dark:text-amber-300"
              >
                <AlertCircle className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
                <span>{sessionCheckError}</span>
              </div>

              <button
                type="button"
                onClick={() => void verifySessionAndEnter()}
                disabled={isCheckingSession}
                className="w-full py-2.5 px-4 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-neutral-950 font-semibold text-xs flex items-center justify-center gap-2 transition-colors disabled:opacity-50"
              >
                {isCheckingSession ? (
                  <span className="inline-flex items-center gap-2">
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                    <span>Checking session…</span>
                  </span>
                ) : (
                  <>
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>Retry session check</span>
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={onNavigateToLogin}
                className={`w-full py-2.5 px-4 rounded-xl border text-xs font-medium transition-colors ${
                  isLight
                    ? 'border-slate-200 bg-white hover:bg-slate-50 text-slate-700'
                    : 'border-neutral-800 bg-neutral-950 hover:bg-neutral-800 text-neutral-200'
                }`}
              >
                Back to sign in
              </button>
            </div>
          ) : (
            <form onSubmit={handleVerifyCodeSubmit} className="space-y-5">
              <div>
                <label className={`block text-center text-xs font-medium mb-3 ${isLight ? 'text-slate-600' : 'text-neutral-400'}`}>
                  6-digit verification code
                </label>

                <div className="flex items-center justify-center gap-2">
                  {codeDigits.map((digit, idx) => (
                    <input
                      key={idx}
                      ref={(el) => {
                        digitInputRefs.current[idx] = el;
                      }}
                      type="text"
                      inputMode="numeric"
                      pattern="[0-9]*"
                      maxLength={6}
                      aria-label={`Verification digit ${idx + 1}`}
                      value={digit}
                      autoComplete={idx === 0 ? 'one-time-code' : 'off'}
                      onChange={(e) => handleDigitChange(idx, e.target.value)}
                      onPaste={handleDigitPaste}
                      onKeyDown={(e) => handleDigitKeyDown(idx, e)}
                      autoFocus={idx === 0}
                      disabled={isVerifying || isCheckingSession || isResending}
                      className={`w-11 h-12 text-center font-mono text-lg font-semibold rounded-xl border transition-colors focus:outline-none ${
                        digit
                          ? isLight
                            ? 'border-emerald-600 bg-white text-emerald-700'
                            : 'border-emerald-500 bg-neutral-950 text-emerald-400'
                          : isLight
                          ? 'border-slate-200 bg-slate-50 text-slate-900 focus:border-emerald-600 focus:bg-white'
                          : 'border-neutral-800 bg-neutral-950 text-neutral-100 focus:border-emerald-500'
                      }`}
                    />
                  ))}
                </div>
              </div>

              <button
                type="submit"
                disabled={isVerifying || isCheckingSession || isResending}
                className="w-full py-2.5 px-4 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-neutral-950 font-semibold text-xs flex items-center justify-center gap-2 transition-colors disabled:opacity-50"
              >
                {isVerifying || isCheckingSession ? (
                  <span className="inline-flex items-center gap-2">
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                    <span>{isCheckingSession ? 'Confirming session…' : 'Verifying code…'}</span>
                  </span>
                ) : (
                  <>
                    <span>Verify email</span>
                    <ArrowRight className="w-4 h-4" />
                  </>
                )}
              </button>

              <div className="flex items-center justify-between text-xs pt-1">
                <button
                  type="button"
                  disabled={isVerifying || isCheckingSession || isResending}
                  onClick={() => {
                    setStep('FORM');
                    setVerificationError(null);
                    setResendNotice(null);
                  }}
                  className={`inline-flex items-center gap-1.5 transition-colors ${
                    isLight ? 'text-slate-500 hover:text-slate-900' : 'text-neutral-400 hover:text-neutral-100'
                  }`}
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span>Change email</span>
                </button>

                <button
                  type="button"
                  onClick={() => void handleResendCode()}
                  disabled={resendCooldown > 0 || isResending || isVerifying || isCheckingSession}
                  className={`font-mono text-[11px] transition-colors ${
                    resendCooldown > 0 || isResending
                      ? isLight
                        ? 'text-slate-400 cursor-not-allowed'
                        : 'text-neutral-500 cursor-not-allowed'
                      : isLight
                      ? 'text-emerald-700 hover:text-emerald-800 font-semibold'
                      : 'text-emerald-400 hover:text-emerald-300 font-semibold'
                  }`}
                >
                  {isResending
                    ? 'Sending…'
                    : resendCooldown > 0
                    ? `Resend in ${resendCooldown}s`
                    : 'Resend code'}
                </button>
              </div>

              <div className={`pt-3 border-t text-center ${isLight ? 'border-slate-100' : 'border-neutral-800'}`}>
                <button
                  type="button"
                  onClick={onNavigateToLogin}
                  className={`text-xs font-medium underline underline-offset-4 ${
                    isLight ? 'text-slate-600 hover:text-slate-900' : 'text-neutral-400 hover:text-neutral-100'
                  }`}
                >
                  Back to sign in
                </button>
              </div>
            </form>
          )}
        </div>
      )}
    </AuthSplitLayout>
  );
};
