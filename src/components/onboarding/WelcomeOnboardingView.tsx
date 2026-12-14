import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Camera,
  Check,
  LogOut,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import { AuthUser } from '../../types/auth';
import { BackendOnboardingState, WelcomeStep } from '../../types/onboarding';
import {
  clearOnboardingDraft,
  deriveAssignedUsername,
  getCustomerInitials,
  OnboardingService,
  readOnboardingDraft,
  writeOnboardingDraft,
} from '../../services/onboardingService';

const HEARD_ABOUT_OPTIONS = [
  'Friend or colleague',
  'X (Twitter)',
  'LinkedIn',
  'Google search',
  'Newsletter or article',
  'Other',
] as const;

const INTENDED_USE_OPTIONS = [
  'Everyday spending & transfers',
  'Saving & wealth building',
  'Managing bills & recurring expenses',
  'Holding USD (USDC) & digital transfers',
  'Business or treasury operations',
] as const;

interface WelcomeOnboardingViewProps {
  user: AuthUser;
  initialOnboardingState: BackendOnboardingState;
  theme?: 'dark' | 'light';
  toggleTheme?: () => void;
  onUserUpdated: (updates: Partial<AuthUser>) => void;
  onComplete: () => void;
  onLogout: () => void;
}

function fileToCompressedDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read the selected image.'));
    reader.onload = () => {
      const rawUrl = typeof reader.result === 'string' ? reader.result : '';
      if (!rawUrl) {
        reject(new Error('Empty image data.'));
        return;
      }

      if (typeof document === 'undefined') {
        resolve(rawUrl);
        return;
      }

      const img = new Image();
      img.onload = () => {
        const maxDim = 256;
        const scale = Math.min(1, maxDim / Math.max(img.width || maxDim, img.height || maxDim));
        const width = Math.max(1, Math.round((img.width || maxDim) * scale));
        const height = Math.max(1, Math.round((img.height || maxDim) * scale));

        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(rawUrl);
          return;
        }
        ctx.drawImage(img, 0, 0, width, height);
        resolve(canvas.toDataURL('image/jpeg', 0.85));
      };
      img.onerror = () => resolve(rawUrl);
      img.src = rawUrl;
    };
    reader.readAsDataURL(file);
  });
}

export const WelcomeOnboardingView: React.FC<WelcomeOnboardingViewProps> = ({
  user,
  initialOnboardingState,
  theme = 'dark',
  onUserUpdated,
  onComplete,
  onLogout,
}) => {
  const isLight = theme === 'light';
  const assignedUsername = deriveAssignedUsername(user);

  const initialDraft = readOnboardingDraft(user.id);
  const resolvedInitialStep: WelcomeStep =
    initialDraft?.step ??
    (initialOnboardingState.currentStep === 'PROFILE' ||
    initialOnboardingState.currentStep === 'DISCOVERY'
      ? initialOnboardingState.currentStep
      : 'WELCOME');

  const [step, setStep] = useState<WelcomeStep>(resolvedInitialStep);
  const [firstName, setFirstName] = useState<string>(
    initialDraft?.firstName ?? initialOnboardingState.firstName ?? user.firstName ?? ''
  );
  const [lastName, setLastName] = useState<string>(
    initialDraft?.lastName ?? initialOnboardingState.lastName ?? user.lastName ?? ''
  );
  const [avatarPreview, setAvatarPreview] = useState<string | null>(
    initialDraft?.avatarUrl !== undefined
      ? initialDraft.avatarUrl
      : initialOnboardingState.avatarUrl ?? (user.avatarUrl || null)
  );
  const [photoBroken, setPhotoBroken] = useState(false);
  const [photoError, setPhotoError] = useState<string | null>(null);
  const [heardAbout, setHeardAbout] = useState<string | null>(
    initialDraft?.heardAbout ?? initialOnboardingState.heardAbout ?? null
  );
  const [intendedUse, setIntendedUse] = useState<string | null>(
    initialDraft?.intendedUse ?? initialOnboardingState.intendedUse ?? null
  );
  const [skippedHeardAbout, setSkippedHeardAbout] = useState(false);
  const [skippedIntendedUse, setSkippedIntendedUse] = useState(false);

  const [nameErrors, setNameErrors] = useState<{ firstName?: string; lastName?: string }>({});
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [pendingBackendSync, setPendingBackendSync] = useState<boolean>(
    initialOnboardingState.pendingBackendIntegration
  );

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  // A photo already stored on the server (signed URL). New selections are data: URLs until saved.
  const serverAvatarRef = useRef<string | null>(
    [initialOnboardingState.avatarUrl, user.avatarUrl].find((u) => typeof u === 'string' && u && !u.startsWith('data:')) ?? null
  );

  // Persist current draft in sessionStorage so refreshing mid-setup restores progress seamlessly.
  useEffect(() => {
    writeOnboardingDraft(user.id, {
      step,
      firstName,
      lastName,
      avatarUrl: avatarPreview,
      heardAbout,
      intendedUse,
    });
  }, [user.id, step, firstName, lastName, avatarPreview, heardAbout, intendedUse]);

  const stepIndex = step === 'WELCOME' ? 1 : step === 'PROFILE' ? 2 : 3;
  const initials = getCustomerInitials(firstName, lastName, assignedUsername);

  const handleAdvanceFromWelcome = async () => {
    setSaveError(null);
    setSaving(true);
    try {
      const res = await OnboardingService.saveOnboardingProgress({
        currentStep: 'PROFILE',
      });
      if (!res.success) {
        setSaveError(res.error || 'Could not save progress. Please try again.');
        return;
      }
      if (res.pendingBackendIntegration) setPendingBackendSync(true);
      setStep('PROFILE');
    } finally {
      setSaving(false);
    }
  };

  const handleSelectPhoto = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setPhotoError(null);
    if (!file.type.startsWith('image/')) {
      setPhotoError('Please choose a PNG, JPG, or WebP image.');
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setPhotoError('Please select an image smaller than 5 MB.');
      return;
    }

    try {
      const compressed = await fileToCompressedDataUrl(file);
      setPhotoBroken(false);
      setAvatarPreview(compressed);
    } catch (err) {
      setPhotoError(err instanceof Error ? err.message : 'Could not load image.');
    }
  };

  const handleRemovePhoto = () => {
    setAvatarPreview(null);
    setPhotoBroken(false);
    setPhotoError(null);
  };

  const handleSaveProfileStep = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanFirst = firstName.trim();
    const cleanLast = lastName.trim();
    const nextErrors: { firstName?: string; lastName?: string } = {};

    if (!cleanFirst) nextErrors.firstName = 'Please enter your first name.';
    if (!cleanLast) nextErrors.lastName = 'Please enter your last name.';

    if (nextErrors.firstName || nextErrors.lastName) {
      setNameErrors(nextErrors);
      return;
    }

    setNameErrors({});
    setSaveError(null);
    setSaving(true);

    try {
      // Photo is optional. A newly chosen image is uploaded to POST /api/profile/avatar; removing it calls DELETE.
      let savedAvatarUrl: string | null = avatarPreview;
      if (avatarPreview && avatarPreview.startsWith('data:')) {
        const blob = await (await fetch(avatarPreview)).blob();
        const uploaded = await OnboardingService.uploadAvatar(blob);
        if (!uploaded.success) {
          setSaveError(uploaded.error || 'Unable to save your photo. You can continue without one.');
          return;
        }
        savedAvatarUrl = uploaded.avatarUrl ?? null;
        serverAvatarRef.current = savedAvatarUrl;
        setAvatarPreview(savedAvatarUrl);
      } else if (!avatarPreview && serverAvatarRef.current) {
        const removed = await OnboardingService.removeAvatar();
        if (!removed.success) {
          setSaveError(removed.error || 'Unable to remove your photo. Please try again.');
          return;
        }
        serverAvatarRef.current = null;
      }

      const res = await OnboardingService.saveOnboardingProgress({
        firstName: cleanFirst,
        lastName: cleanLast,
        skipPhoto: !savedAvatarUrl,
      });

      if (!res.success) {
        setSaveError(res.error || 'Unable to save your profile details. Please try again.');
        return;
      }

      onUserUpdated({
        firstName: cleanFirst,
        lastName: cleanLast,
        name: `${cleanFirst} ${cleanLast}`,
        avatarUrl: savedAvatarUrl || '',
        ...(res.user?.username ? { username: res.user.username } : {}),
      });

      setStep('DISCOVERY');
    } finally {
      setSaving(false);
    }
  };

  const handleFinishOnboarding = async (overrideSkipAll = false) => {
    setSaveError(null);
    setSaving(true);

    const finalHeardAbout = overrideSkipAll || skippedHeardAbout ? null : heardAbout;
    const finalIntendedUse = overrideSkipAll || skippedIntendedUse ? null : intendedUse;

    try {
      const res = await OnboardingService.saveOnboardingProgress({
        firstName: firstName.trim() || undefined,
        lastName: lastName.trim() || undefined,
        skipPhoto: !avatarPreview,
        heardAbout: finalHeardAbout,
        intendedUse: finalIntendedUse,
        completed: true,
      });

      if (!res.success) {
        setSaveError(res.error || 'Unable to complete onboarding right now. Please try again.');
        return;
      }

      if (res.pendingBackendIntegration) setPendingBackendSync(true);

      clearOnboardingDraft(user.id);
      onUserUpdated({
        onboardingCompleted: true,
        isNewCustomer: false,
      });
      onComplete();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className={`min-h-screen flex flex-col transition-colors duration-200 ${
        isLight ? 'bg-slate-50 text-slate-900' : 'bg-neutral-950 text-neutral-100'
      }`}
    >
      {/* Top Bar without sidebar */}
      <header className="w-full max-w-4xl mx-auto px-5 sm:px-8 pt-5 pb-4 flex items-center justify-between gap-4 shrink-0">
        <div className="flex items-center gap-2.5">
          <div
            className={`flex h-9 w-9 items-center justify-center rounded-xl border ${
              isLight
                ? 'bg-white border-slate-200 text-emerald-600 shadow-2xs'
                : 'bg-neutral-900 border-neutral-800 text-emerald-400'
            }`}
          >
            <span className="text-sm font-bold tracking-wider font-mono">WV</span>
          </div>
          <span
            className={`text-lg font-medium tracking-tight whitespace-nowrap ${
              isLight ? 'text-slate-900' : 'text-neutral-100'
            }`}
            style={{ fontFamily: 'var(--font-serif)' }}
          >
            WhalesVault
          </span>
        </div>

        <div className="flex items-center gap-3 shrink-0">
          <span
            className={`text-xs font-mono tabular-nums whitespace-nowrap ${
              isLight ? 'text-slate-500' : 'text-neutral-400'
            }`}
          >
            Step {stepIndex} of 3
          </span>

          <button
            type="button"
            onClick={onLogout}
            aria-label="Sign out"
            title="Sign out"
            className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
              isLight
                ? 'border-slate-200 bg-white text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                : 'border-neutral-800 bg-neutral-900 text-neutral-400 hover:bg-neutral-800 hover:text-neutral-100'
            }`}
          >
            <LogOut className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Sign out</span>
          </button>
        </div>
      </header>

      {/* Thin Mobbin-style progress rail */}
      <div className="w-full max-w-4xl mx-auto px-5 sm:px-8">
        <div className={`h-1 w-full rounded-full overflow-hidden ${isLight ? 'bg-slate-200' : 'bg-neutral-800'}`}>
          <div
            className="h-full bg-emerald-500 transition-transform duration-300 ease-out origin-left"
            style={{ transform: `scaleX(${stepIndex / 3})` }}
          />
        </div>
      </div>

      {/* Centered comfortable reading-width onboarding content */}
      <main className="flex-1 w-full max-w-[540px] mx-auto px-5 sm:px-6 py-8 sm:py-12 flex flex-col justify-center">
        <div
          className={`w-full rounded-2xl border p-6 sm:p-8 transition-colors ${
            isLight
              ? 'bg-white border-slate-200 shadow-[0_16px_40px_-16px_rgba(15,23,42,0.08)]'
              : 'bg-neutral-900/90 border-neutral-800 shadow-[0_24px_48px_-16px_rgba(0,0,0,0.65)]'
          }`}
        >
          {saveError && (
            <div
              role="alert"
              className="mb-5 p-3 rounded-xl bg-red-500/10 border border-red-500/30 flex items-start gap-2.5 text-xs text-red-600 dark:text-red-300"
            >
              <AlertCircle className="w-4 h-4 text-red-500 shrink-0 mt-0.5" />
              <span>{saveError}</span>
            </div>
          )}

          {/* STEP 1: WELCOME & ASSIGNED USERNAME */}
          {step === 'WELCOME' && (
            <div className="space-y-6">
              <div className="space-y-2.5">
                <h1
                  className={`text-3xl sm:text-4xl font-normal tracking-tight leading-tight ${
                    isLight ? 'text-slate-900' : 'text-neutral-100'
                  }`}
                  style={{ fontFamily: 'var(--font-serif)', textWrap: 'balance' }}
                >
                  Welcome to WhalesVault.
                </h1>
                <p className={`text-sm leading-relaxed ${isLight ? 'text-slate-600' : 'text-neutral-400'}`}>
                  We have created your account and are setting up your banking accounts and wallet in the background.
                </p>
              </div>

              <div
                className={`p-4 sm:p-5 rounded-xl border ${
                  isLight ? 'bg-slate-50 border-slate-200' : 'bg-neutral-950/70 border-neutral-800'
                }`}
              >
                <div className={`text-xs font-medium ${isLight ? 'text-slate-500' : 'text-neutral-400'}`}>
                  Assigned username
                </div>
                <div
                  className={`mt-1.5 text-xl sm:text-2xl font-mono font-semibold tracking-tight break-all ${
                    isLight ? 'text-slate-900' : 'text-neutral-100'
                  }`}
                >
                  @{assignedUsername}
                </div>
                <p className={`mt-2 text-xs leading-relaxed ${isLight ? 'text-slate-500' : 'text-neutral-400'}`}>
                  WhalesVault assigned this username for your account. You can change it later in Profile.
                </p>
              </div>

              <button
                type="button"
                onClick={() => void handleAdvanceFromWelcome()}
                disabled={saving}
                className="w-full min-h-[48px] py-3 px-5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-neutral-950 font-semibold text-sm flex items-center justify-center gap-2 transition-colors disabled:opacity-50"
              >
                {saving ? (
                  <>
                    <RefreshCw className="w-4 h-4 animate-spin" />
                    <span>Saving…</span>
                  </>
                ) : (
                  <>
                    <span>Continue</span>
                    <ArrowRight className="w-4 h-4" />
                  </>
                )}
              </button>
            </div>
          )}

          {/* STEP 2: NAME & OPTIONAL PROFILE PHOTO */}
          {step === 'PROFILE' && (
            <form onSubmit={handleSaveProfileStep} noValidate className="space-y-6">
              <div className="space-y-2">
                <h1
                  className={`text-3xl font-normal tracking-tight leading-tight ${
                    isLight ? 'text-slate-900' : 'text-neutral-100'
                  }`}
                  style={{ fontFamily: 'var(--font-serif)', textWrap: 'balance' }}
                >
                  What should we call you?
                </h1>
                <p className={`text-sm leading-relaxed ${isLight ? 'text-slate-600' : 'text-neutral-400'}`}>
                  Add your name and an optional profile photo for your WhalesVault profile.
                </p>
              </div>

              {/* Photo preview + upload / remove + initials fallback */}
              <div className="flex flex-col sm:flex-row sm:items-center gap-4">
                <div
                  className={`w-20 h-20 rounded-2xl border overflow-hidden shrink-0 flex items-center justify-center ${
                    isLight
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                      : 'bg-emerald-500/10 border-emerald-500/25 text-emerald-300'
                  }`}
                >
                  {avatarPreview && !photoBroken ? (
                    <img
                      src={avatarPreview}
                      alt="Profile photo preview"
                      referrerPolicy="no-referrer"
                      onError={() => setPhotoBroken(true)}
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <span className="text-xl font-semibold tracking-wide font-mono" aria-label="Initials avatar">
                      {initials}
                    </span>
                  )}
                </div>

                <div className="flex-1 space-y-2">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      onChange={handleSelectPhoto}
                      className="hidden"
                      aria-label="Upload profile photo"
                    />
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className={`min-h-[44px] px-4 py-2 rounded-xl border text-xs font-medium inline-flex items-center gap-2 transition-colors whitespace-nowrap ${
                        isLight
                          ? 'border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-800'
                          : 'border-neutral-800 bg-neutral-950 hover:bg-neutral-800 text-neutral-100'
                      }`}
                    >
                      <Camera className="w-4 h-4 text-emerald-500" />
                      <span>{avatarPreview && !photoBroken ? 'Change photo' : 'Upload photo'}</span>
                    </button>

                    {avatarPreview && !photoBroken && (
                      <button
                        type="button"
                        onClick={handleRemovePhoto}
                        className={`min-h-[44px] px-3.5 py-2 rounded-xl border text-xs font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                          isLight
                            ? 'border-slate-200 bg-white hover:bg-red-50 text-red-600'
                            : 'border-neutral-800 bg-neutral-950 hover:bg-red-500/10 text-red-400'
                        }`}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Remove</span>
                      </button>
                    )}
                  </div>
                  <p className={`text-xs ${isLight ? 'text-slate-500' : 'text-neutral-400'}`}>
                    Optional · PNG, JPG, or WebP up to 5 MB
                  </p>
                  {photoError && (
                    <p className="text-xs text-red-500 flex items-center gap-1">
                      <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                      <span>{photoError}</span>
                    </p>
                  )}
                </div>
              </div>

              {/* Name Inputs: single column on mobile, clean 2-col on larger screens */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label
                    htmlFor="onboarding-first-name"
                    className={`block text-xs font-medium mb-1.5 ${isLight ? 'text-slate-700' : 'text-neutral-300'}`}
                  >
                    First name
                  </label>
                  <input
                    id="onboarding-first-name"
                    name="firstName"
                    type="text"
                    autoComplete="given-name"
                    value={firstName}
                    onChange={(e) => {
                      setFirstName(e.target.value);
                      if (nameErrors.firstName) setNameErrors((prev) => ({ ...prev, firstName: undefined }));
                    }}
                    placeholder="Ada"
                    disabled={saving}
                    className={`w-full min-h-[46px] px-3.5 py-2.5 rounded-xl border text-sm focus:outline-none transition-colors ${
                      nameErrors.firstName
                        ? 'border-red-500/70 focus:border-red-500 bg-red-500/5'
                        : isLight
                        ? 'border-slate-200 bg-slate-50/70 text-slate-900 placeholder:text-slate-400 focus:bg-white focus:border-emerald-600 focus:ring-1 focus:ring-emerald-500/20'
                        : 'border-neutral-800 bg-neutral-950 text-neutral-100 placeholder:text-neutral-500 focus:border-emerald-500 focus:ring-1 focus:ring-emerald-500/25'
                    }`}
                  />
                  {nameErrors.firstName && (
                    <p className="mt-1.5 text-xs text-red-500 flex items-center gap-1">
                      <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                      <span>{nameErrors.firstName}</span>
                    </p>
                  )}
                </div>

                <div>
                  <label
                    htmlFor="onboarding-last-name"
                    className={`block text-xs font-medium mb-1.5 ${isLight ? 'text-slate-700' : 'text-neutral-300'}`}
                  >
                    Last name
                  </label>
                  <input
                    id="onboarding-last-name"
                    name="lastName"
                    type="text"
                    autoComplete="family-name"
                    value={lastName}
                    onChange={(e) => {
                      setLastName(e.target.value);
                      if (nameErrors.lastName) setNameErrors((prev) => ({ ...prev, lastName: undefined }));
                    }}
                    placeholder="Okafor"
                    disabled={saving}
                    className={`w-full min-h-[46px] px-3.5 py-2.5 rounded-xl border text-sm focus:outline-none transition-colors ${
                      nameErrors.lastName
                        ? 'border-red-500/70 focus:border-red-500 bg-red-500/5'
                        : isLight
                        ? 'border-slate-200 bg-slate-50/70 text-slate-900 placeholder:text-slate-400 focus:bg-white focus:border-emerald-600 focus:ring-1 focus:ring-emerald-500/20'
                        : 'border-neutral-800 bg-neutral-950 text-neutral-100 placeholder:text-neutral-500 focus:border-emerald-500 focus:ring-1 focus:ring-emerald-500/25'
                    }`}
                  />
                  {nameErrors.lastName && (
                    <p className="mt-1.5 text-xs text-red-500 flex items-center gap-1">
                      <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                      <span>{nameErrors.lastName}</span>
                    </p>
                  )}
                </div>
              </div>

              <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-between gap-3 pt-1">
                <button
                  type="button"
                  onClick={() => setStep('WELCOME')}
                  disabled={saving}
                  className={`min-h-[44px] px-3 py-2 rounded-xl text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-colors ${
                    isLight ? 'text-slate-600 hover:text-slate-900' : 'text-neutral-400 hover:text-neutral-100'
                  }`}
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span>Back</span>
                </button>

                <button
                  type="submit"
                  disabled={saving}
                  className="w-full sm:w-auto min-h-[48px] py-3 px-6 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-neutral-950 font-semibold text-sm flex items-center justify-center gap-2 transition-colors disabled:opacity-50"
                >
                  {saving ? (
                    <>
                      <RefreshCw className="w-4 h-4 animate-spin" />
                      <span>Saving…</span>
                    </>
                  ) : (
                    <>
                      <span>Continue</span>
                      <ArrowRight className="w-4 h-4" />
                    </>
                  )}
                </button>
              </div>
            </form>
          )}

          {/* STEP 3: DISCOVERY & INTENDED USE (BOTH SKIPPABLE) */}
          {step === 'DISCOVERY' && (
            <div className="space-y-6">
              <div className="space-y-2">
                <h1
                  className={`text-3xl font-normal tracking-tight leading-tight ${
                    isLight ? 'text-slate-900' : 'text-neutral-100'
                  }`}
                  style={{ fontFamily: 'var(--font-serif)', textWrap: 'balance' }}
                >
                  A quick note before you begin
                </h1>
                <p className={`text-sm leading-relaxed ${isLight ? 'text-slate-600' : 'text-neutral-400'}`}>
                  Both questions are optional and help us improve WhalesVault.
                </p>
              </div>

              {/* Question 1 */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <label className={`text-sm font-medium ${isLight ? 'text-slate-800' : 'text-neutral-200'}`}>
                    Where did you hear about WhalesVault?
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      setHeardAbout(null);
                      setSkippedHeardAbout(true);
                    }}
                    className={`text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                      skippedHeardAbout
                        ? isLight
                          ? 'text-slate-400'
                          : 'text-neutral-500'
                        : isLight
                        ? 'text-slate-500 hover:text-slate-900'
                        : 'text-neutral-400 hover:text-neutral-100'
                    }`}
                  >
                    {skippedHeardAbout ? 'Skipped' : 'Skip'}
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {HEARD_ABOUT_OPTIONS.map((option) => {
                    const selected = !skippedHeardAbout && heardAbout === option;
                    return (
                      <button
                        key={option}
                        type="button"
                        aria-pressed={selected}
                        onClick={() => {
                          setSkippedHeardAbout(false);
                          setHeardAbout((prev) => (prev === option ? null : option));
                        }}
                        className={`min-h-[48px] px-4 py-2.5 rounded-xl border text-left text-xs font-medium flex items-center justify-between gap-2 transition-colors ${
                          selected
                            ? isLight
                              ? 'border-emerald-600 bg-emerald-50 text-emerald-900'
                              : 'border-emerald-500 bg-emerald-500/15 text-emerald-300'
                            : isLight
                            ? 'border-slate-200 bg-slate-50/70 hover:bg-slate-100 text-slate-700'
                            : 'border-neutral-800 bg-neutral-950 hover:bg-neutral-800/70 text-neutral-300'
                        }`}
                      >
                        <span>{option}</span>
                        {selected && <Check className="w-4 h-4 text-emerald-500 shrink-0" />}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Question 2 */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <label className={`text-sm font-medium ${isLight ? 'text-slate-800' : 'text-neutral-200'}`}>
                    What do you plan to use WhalesVault for?
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      setIntendedUse(null);
                      setSkippedIntendedUse(true);
                    }}
                    className={`text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                      skippedIntendedUse
                        ? isLight
                          ? 'text-slate-400'
                          : 'text-neutral-500'
                        : isLight
                        ? 'text-slate-500 hover:text-slate-900'
                        : 'text-neutral-400 hover:text-neutral-100'
                    }`}
                  >
                    {skippedIntendedUse ? 'Skipped' : 'Skip'}
                  </button>
                </div>

                <div className="grid grid-cols-1 gap-2.5">
                  {INTENDED_USE_OPTIONS.map((option) => {
                    const selected = !skippedIntendedUse && intendedUse === option;
                    return (
                      <button
                        key={option}
                        type="button"
                        aria-pressed={selected}
                        onClick={() => {
                          setSkippedIntendedUse(false);
                          setIntendedUse((prev) => (prev === option ? null : option));
                        }}
                        className={`min-h-[48px] px-4 py-2.5 rounded-xl border text-left text-xs font-medium flex items-center justify-between gap-2 transition-colors ${
                          selected
                            ? isLight
                              ? 'border-emerald-600 bg-emerald-50 text-emerald-900'
                              : 'border-emerald-500 bg-emerald-500/15 text-emerald-300'
                            : isLight
                            ? 'border-slate-200 bg-slate-50/70 hover:bg-slate-100 text-slate-700'
                            : 'border-neutral-800 bg-neutral-950 hover:bg-neutral-800/70 text-neutral-300'
                        }`}
                      >
                        <span>{option}</span>
                        {selected && <Check className="w-4 h-4 text-emerald-500 shrink-0" />}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-between gap-3 pt-1">
                <div className="flex items-center justify-between sm:justify-start gap-4">
                  <button
                    type="button"
                    onClick={() => setStep('PROFILE')}
                    disabled={saving}
                    className={`min-h-[44px] px-2 py-2 rounded-xl text-xs font-medium inline-flex items-center gap-1.5 transition-colors ${
                      isLight ? 'text-slate-600 hover:text-slate-900' : 'text-neutral-400 hover:text-neutral-100'
                    }`}
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    <span>Back</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => void handleFinishOnboarding(true)}
                    disabled={saving}
                    className={`min-h-[44px] px-3 py-2 rounded-xl text-xs font-medium transition-colors whitespace-nowrap ${
                      isLight ? 'text-slate-500 hover:text-slate-900' : 'text-neutral-400 hover:text-neutral-100'
                    }`}
                  >
                    Skip questions
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => void handleFinishOnboarding(false)}
                  disabled={saving}
                  className="w-full sm:w-auto min-h-[48px] py-3 px-6 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-neutral-950 font-semibold text-sm flex items-center justify-center gap-2 transition-colors disabled:opacity-50"
                >
                  {saving ? (
                    <>
                      <RefreshCw className="w-4 h-4 animate-spin" />
                      <span>Saving…</span>
                    </>
                  ) : (
                    <>
                      <span>Continue</span>
                      <ArrowRight className="w-4 h-4" />
                    </>
                  )}
                </button>
              </div>
            </div>
          )}

          {pendingBackendSync && (
            <p className={`mt-5 pt-4 border-t text-[11px] leading-relaxed ${
              isLight ? 'border-slate-100 text-slate-500' : 'border-neutral-800 text-neutral-500'
            }`}>
              Onboarding sync is pending backend activation — your choices are preserved for this session.
            </p>
          )}
        </div>
      </main>
    </div>
  );
};
