export type WelcomeStep = 'WELCOME' | 'PROFILE' | 'DISCOVERY';

export interface BackendOnboardingState {
  completed: boolean;
  isNewCustomer: boolean;
  currentStep: WelcomeStep | 'COMPLETED';
  firstName?: string;
  lastName?: string;
  avatarUrl?: string | null;
  heardAbout?: string | null;
  intendedUse?: string | null;
  pinReminderDismissed: boolean;
  pinReminderShownAt?: string | null;
  /** True when the new backend onboarding endpoint returned 404/501 and integration is still pending. */
  pendingBackendIntegration: boolean;
}

export interface OnboardingProfileUpdate {
  firstName?: string;
  lastName?: string;
  avatarUrl?: string | null;
  currentStep?: WelcomeStep | 'COMPLETED';
  heardAbout?: string | null;
  intendedUse?: string | null;
  completed?: boolean;
  /** Customer chose to continue without a photo (persisted as a skipped step). */
  skipPhoto?: boolean;
}

export type ReadinessMilestonePercent = 0 | 25 | 50 | 75 | 100;

export type ReadinessStepId = 'session' | 'privy' | 'wallet' | 'overview';

export type ReadinessStepStatus = 'pending' | 'active' | 'done' | 'error';

export interface ReadinessStepState {
  id: ReadinessStepId;
  label: string;
  milestonePercent: 25 | 50 | 75 | 100;
  status: ReadinessStepStatus;
  errorMessage?: string;
}

export interface OnboardingDraft {
  step: WelcomeStep;
  firstName: string;
  lastName: string;
  avatarUrl: string | null;
  heardAbout: string | null;
  intendedUse: string | null;
  pinReminderDismissed?: boolean;
}
