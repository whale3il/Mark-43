import React, { useEffect, useState } from 'react';
import {
  ShieldCheck,
  Key,
  Smartphone,
  Lock,
  Globe,
  AlertTriangle,
  CheckCircle2,
  Trash2,
  RefreshCw,
  Fingerprint
} from 'lucide-react';
import { UserSession } from '../types/banking';
import { AuthUser } from '../types/auth';
import { BankingService, toApiError } from '../services/bankingService';
import { SecurityService, PasswordStatus, buildSecurityTasks } from '../services/securityService';

interface SecurityViewProps {
  sessions: UserSession[];
  onRevokeSession: (sessionId: string) => void;
  onPinConfigured?: () => void;
  /** Saved account state used for the Security tasks (email verified, name). */
  user?: AuthUser | null;
  onOpenProfile?: () => void;
}

export const SecurityView: React.FC<SecurityViewProps> = ({
  sessions,
  onRevokeSession,
  onPinConfigured,
  user,
  onOpenProfile
}) => {
  const [biometricsEnabled, setBiometricsEnabled] = useState(true);
  const [hardwareKeyEnabled, setHardwareKeyEnabled] = useState(true);
  const [wireThreshold, setWireThreshold] = useState('250000');
  const [saveSuccess, setSaveSuccess] = useState(false);

  // Password (Supabase Auth through the backend). Inputs live only in component state and are cleared after use.
  const [passwordStatus, setPasswordStatus] = useState<PasswordStatus | null>(null);
  const [passwordStatusError, setPasswordStatusError] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [passwordBusy, setPasswordBusy] = useState(false);
  const [passwordMessage, setPasswordMessage] = useState<{ ok: boolean; text: string } | null>(null);

  // PIN change
  const [pinChangeOpen, setPinChangeOpen] = useState(false);
  const [currentPin, setCurrentPin] = useState('');

  // Transaction PIN (real backend state)
  const [pinStatus, setPinStatus] = useState<'loading' | 'set' | 'unset' | 'error'>('loading');
  const [pinLockedUntil, setPinLockedUntil] = useState<string | null>(null);
  const [newPin, setNewPin] = useState('');
  const [confirmNewPin, setConfirmNewPin] = useState('');
  const [pinMessage, setPinMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [pinBusy, setPinBusy] = useState(false);

  useEffect(() => {
    let active = true;
    BankingService.getTransactionPinStatus().then((res) => {
      if (!active) return;
      if (res.success && res.data) {
        setPinStatus(res.data.hasTransactionPin ? 'set' : 'unset');
        setPinLockedUntil(res.data.locked ? res.data.lockedUntil : null);
      } else {
        setPinStatus('error');
      }
    });
    return () => {
      active = false;
    };
  }, []);

  const loadPasswordStatus = async () => {
    const res = await SecurityService.getPasswordStatus();
    if (res.success && res.data) {
      setPasswordStatus(res.data);
      setPasswordStatusError(false);
    } else {
      setPasswordStatusError(true);
    }
  };

  useEffect(() => {
    void loadPasswordStatus();
  }, []);

  const clearPasswordInputs = () => {
    setCurrentPassword('');
    setNewPassword('');
    setConfirmPassword('');
  };

  const handlePasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (passwordBusy || !passwordStatus) return;
    setPasswordMessage(null);
    if (newPassword !== confirmPassword) {
      setPasswordMessage({ ok: false, text: 'The two password entries do not match.' });
      return;
    }
    setPasswordBusy(true);
    const creating = passwordStatus.canSetPassword;
    const res = creating
      ? await SecurityService.setPassword(newPassword)
      : await SecurityService.changePassword(currentPassword, newPassword);
    setPasswordBusy(false);
    clearPasswordInputs();
    if (res.success) {
      setPasswordMessage({ ok: true, text: creating ? 'Password created. You can now also sign in with your email and password.' : 'Password changed.' });
      await loadPasswordStatus(); // Change password appears once the saved state says a password exists
    } else {
      setPasswordMessage({ ok: false, text: res.error || 'Unable to update your password.' });
    }
  };

  const handleChangePin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (pinBusy) return;
    setPinMessage(null);
    if (!/^\d{4}$/.test(currentPin) || !/^\d{4}$/.test(newPin)) {
      setPinMessage({ ok: false, text: 'Enter your current PIN and a new 4-digit PIN.' });
      return;
    }
    if (newPin !== confirmNewPin) {
      setPinMessage({ ok: false, text: 'The two PIN entries do not match.' });
      return;
    }
    setPinBusy(true);
    const res = await SecurityService.changePin(currentPin, newPin);
    setPinBusy(false);
    setCurrentPin('');
    setNewPin('');
    setConfirmNewPin('');
    if (res.success) {
      setPinChangeOpen(false);
      setPinMessage({ ok: true, text: 'Transaction PIN changed.' });
    } else {
      setPinMessage({ ok: false, text: res.error || 'Unable to change your PIN.' });
      BankingService.getTransactionPinStatus().then((st) => {
        if (st.success && st.data) setPinLockedUntil(st.data.locked ? st.data.lockedUntil : null);
      });
    }
  };

  const tasks = buildSecurityTasks({
    emailVerified: user?.emailVerified,
    firstName: user?.firstName,
    lastName: user?.lastName,
    pinStatus,
    password: passwordStatus,
  });
  const openTasks = tasks.filter((t) => t.known && !t.done).length;

  const handleCreatePin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (pinBusy) return;
    setPinMessage(null);
    if (!/^\d{4}$/.test(newPin)) {
      setPinMessage({ ok: false, text: 'Enter a 4-digit PIN.' });
      return;
    }
    if (newPin !== confirmNewPin) {
      setPinMessage({ ok: false, text: 'The two PIN entries do not match.' });
      return;
    }
    setPinBusy(true);
    const res = await BankingService.setupTransactionPin(newPin);
    setPinBusy(false);
    setNewPin('');
    setConfirmNewPin('');
    if (res.success) {
      setPinStatus('set');
      setPinMessage({ ok: true, text: 'Transaction PIN created. You will use it to authorize transfers.' });
      onPinConfigured?.();
    } else {
      setPinMessage({ ok: false, text: toApiError(res.error).message });
    }
  };

  const handleSaveSecurity = (e: React.FormEvent) => {
    e.preventDefault();
    // Preview only: no backend support for dual-signatory limits yet, so nothing is claimed as saved.
  };

  return (
    <div className="space-y-6 max-w-7xl mx-auto pb-12">
      {/* Header */}
      <div>
        <h1 className="text-xl font-bold tracking-tight text-neutral-100 font-sans">
          Security Architecture & Access Governance
        </h1>
        <p className="text-xs text-neutral-400 mt-0.5">
          FIDO2 WebAuthn hardware keys, multi-party biometric signing, and session revocation
        </p>
      </div>

      {/* Security tasks: completion comes from saved account state, never from local flags */}
      <div className="p-6 rounded-2xl border border-neutral-800 bg-neutral-900/50 space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-neutral-100">Security tasks</h2>
          <span className="text-[11px] font-mono text-neutral-400">
            {openTasks === 0 ? 'All done' : `${openTasks} to do`}
          </span>
        </div>
        <ul className="space-y-2 text-xs">
          {tasks.map((task) => (
            <li key={task.id} className="flex items-center justify-between gap-3 p-3 rounded-xl bg-neutral-950/70 border border-neutral-800/80">
              <span className="flex items-center gap-2 text-neutral-200">
                {task.done ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" aria-label="Done" />
                ) : (
                  <AlertTriangle className={`w-4 h-4 shrink-0 ${task.known ? 'text-amber-400' : 'text-neutral-600'}`} aria-label={task.known ? 'To do' : 'Checking'} />
                )}
                {task.label}
              </span>
              {!task.done && task.action === 'pin' && (
                <a href="#transaction-pin" className="text-emerald-400 hover:text-emerald-300 font-medium">Set up</a>
              )}
              {!task.done && task.action === 'password' && (
                <a href="#password" className="text-emerald-400 hover:text-emerald-300 font-medium">Set up</a>
              )}
              {!task.done && task.action === 'profile' && onOpenProfile && (
                <button type="button" onClick={onOpenProfile} className="text-emerald-400 hover:text-emerald-300 font-medium">Open profile</button>
              )}
            </li>
          ))}
        </ul>
        {passwordStatusError && (
          <p className="text-[11px] text-amber-400">
            Password status is unavailable right now.{' '}
            <button type="button" onClick={() => void loadPasswordStatus()} className="underline">Retry</button>
          </p>
        )}
      </div>

      {/* Transaction PIN: required to authorize every transfer */}
      <div id="transaction-pin" className="p-6 rounded-2xl border border-neutral-800 bg-neutral-900/50 space-y-4">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 className="text-sm font-semibold text-neutral-100">Transaction PIN</h2>
            <p className="text-xs text-neutral-400 mt-0.5">
              A 4-digit PIN authorizes each NGN and USDC transfer. It is stored only as a hash.
            </p>
          </div>
          <span
            className={`text-[11px] font-mono uppercase px-2 py-1 rounded-md border ${
              pinStatus === 'set'
                ? 'text-emerald-400 border-emerald-500/30 bg-emerald-500/10'
                : 'text-amber-400 border-amber-500/30 bg-amber-500/10'
            }`}
          >
            {pinStatus === 'loading'
              ? 'Checking…'
              : pinStatus === 'set'
              ? 'Configured'
              : pinStatus === 'unset'
              ? 'Not set'
              : 'Unavailable'}
          </span>
        </div>

        {pinLockedUntil && (
          <div className="text-xs text-amber-400">
            PIN entry is locked until {new Date(pinLockedUntil).toLocaleTimeString()}.
          </div>
        )}

        {pinStatus === 'unset' && (
          <form onSubmit={handleCreatePin} className="flex flex-col sm:flex-row sm:items-end gap-3">
            <div className="flex-1">
              <label className="block text-xs font-semibold text-neutral-300 mb-1.5">New 4-digit PIN</label>
              <input
                type="password"
                inputMode="numeric"
                maxLength={4}
                value={newPin}
                onChange={(e) => setNewPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
                className="w-full px-4 py-2.5 rounded-xl border bg-neutral-950 border-neutral-800 text-neutral-100 text-center font-mono tracking-[0.5em] focus:outline-none focus:border-emerald-500"
              />
            </div>
            <div className="flex-1">
              <label className="block text-xs font-semibold text-neutral-300 mb-1.5">Confirm PIN</label>
              <input
                type="password"
                inputMode="numeric"
                maxLength={4}
                value={confirmNewPin}
                onChange={(e) => setConfirmNewPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
                className="w-full px-4 py-2.5 rounded-xl border bg-neutral-950 border-neutral-800 text-neutral-100 text-center font-mono tracking-[0.5em] focus:outline-none focus:border-emerald-500"
              />
            </div>
            <button
              type="submit"
              disabled={pinBusy || newPin.length !== 4 || confirmNewPin.length !== 4}
              className="px-4 py-2.5 rounded-xl bg-emerald-500 disabled:bg-neutral-800 disabled:text-neutral-500 text-xs font-semibold text-neutral-950 hover:bg-emerald-400"
            >
              {pinBusy ? 'Saving…' : 'Create PIN'}
            </button>
          </form>
        )}

        {pinStatus === 'set' && !pinChangeOpen && (
          <button
            type="button"
            onClick={() => { setPinChangeOpen(true); setPinMessage(null); }}
            className="text-xs font-medium text-emerald-400 hover:text-emerald-300"
          >
            Change PIN
          </button>
        )}

        {pinStatus === 'set' && pinChangeOpen && (
          <form onSubmit={handleChangePin} className="grid grid-cols-1 sm:grid-cols-4 gap-3 sm:items-end">
            {[
              { label: 'Current PIN', value: currentPin, set: setCurrentPin, auto: 'off' },
              { label: 'New PIN', value: newPin, set: setNewPin, auto: 'off' },
              { label: 'Confirm new PIN', value: confirmNewPin, set: setConfirmNewPin, auto: 'off' },
            ].map((field) => (
              <div key={field.label}>
                <label className="block text-xs font-semibold text-neutral-300 mb-1.5">{field.label}</label>
                <input
                  type="password"
                  inputMode="numeric"
                  autoComplete={field.auto}
                  maxLength={4}
                  value={field.value}
                  onChange={(e) => field.set(e.target.value.replace(/\D/g, '').slice(0, 4))}
                  className="w-full px-4 py-2.5 rounded-xl border bg-neutral-950 border-neutral-800 text-neutral-100 text-center font-mono tracking-[0.5em] focus:outline-none focus:border-emerald-500"
                />
              </div>
            ))}
            <div className="flex items-center gap-2">
              <button
                type="submit"
                disabled={pinBusy || currentPin.length !== 4 || newPin.length !== 4 || confirmNewPin.length !== 4}
                className="px-4 py-2.5 rounded-xl bg-emerald-500 disabled:bg-neutral-800 disabled:text-neutral-500 text-xs font-semibold text-neutral-950 hover:bg-emerald-400"
              >
                {pinBusy ? 'Saving…' : 'Save PIN'}
              </button>
              <button
                type="button"
                onClick={() => { setPinChangeOpen(false); setCurrentPin(''); setNewPin(''); setConfirmNewPin(''); }}
                className="text-xs text-neutral-400 hover:text-neutral-200"
              >
                Cancel
              </button>
            </div>
          </form>
        )}

        {pinMessage && (
          <div className={`text-xs ${pinMessage.ok ? 'text-emerald-400' : 'text-rose-400'}`}>
            {pinMessage.text}
          </div>
        )}
      </div>

      {/* Password: setup for customers without one (e.g. Google), Change once one exists */}
      <div id="password" className="p-6 rounded-2xl border border-neutral-800 bg-neutral-900/50 space-y-4">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 className="text-sm font-semibold text-neutral-100">
              {passwordStatus?.canChangePassword ? 'Change password' : 'Set a password'}
            </h2>
            <p className="text-xs text-neutral-400 mt-0.5">
              {passwordStatus?.canChangePassword
                ? 'Use a password of at least 10 characters with letters and numbers.'
                : 'You signed in without a password. Create one to also sign in with your email address.'}
            </p>
          </div>
          <span
            className={`text-[11px] font-mono uppercase px-2 py-1 rounded-md border ${
              passwordStatus?.hasPassword
                ? 'text-emerald-400 border-emerald-500/30 bg-emerald-500/10'
                : 'text-amber-400 border-amber-500/30 bg-amber-500/10'
            }`}
          >
            {!passwordStatus ? (passwordStatusError ? 'Unavailable' : 'Checking…') : passwordStatus.hasPassword ? 'Set' : 'Not set'}
          </span>
        </div>

        {passwordStatus && (
          <form onSubmit={handlePasswordSubmit} className="grid grid-cols-1 sm:grid-cols-4 gap-3 sm:items-end">
            {passwordStatus.canChangePassword && (
              <div>
                <label className="block text-xs font-semibold text-neutral-300 mb-1.5">Current password</label>
                <input
                  type="password"
                  autoComplete="current-password"
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  className="w-full px-4 py-2.5 rounded-xl border bg-neutral-950 border-neutral-800 text-neutral-100 text-xs focus:outline-none focus:border-emerald-500"
                />
              </div>
            )}
            <div>
              <label className="block text-xs font-semibold text-neutral-300 mb-1.5">New password</label>
              <input
                type="password"
                autoComplete="new-password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                className="w-full px-4 py-2.5 rounded-xl border bg-neutral-950 border-neutral-800 text-neutral-100 text-xs focus:outline-none focus:border-emerald-500"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-neutral-300 mb-1.5">Confirm password</label>
              <input
                type="password"
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                className="w-full px-4 py-2.5 rounded-xl border bg-neutral-950 border-neutral-800 text-neutral-100 text-xs focus:outline-none focus:border-emerald-500"
              />
            </div>
            <button
              type="submit"
              disabled={passwordBusy || !newPassword || !confirmPassword || (passwordStatus.canChangePassword && !currentPassword)}
              className="px-4 py-2.5 rounded-xl bg-emerald-500 disabled:bg-neutral-800 disabled:text-neutral-500 text-xs font-semibold text-neutral-950 hover:bg-emerald-400"
            >
              {passwordBusy ? 'Saving…' : passwordStatus.canChangePassword ? 'Change password' : 'Set password'}
            </button>
          </form>
        )}

        {passwordMessage && (
          <div role={passwordMessage.ok ? 'status' : 'alert'} className={`text-xs ${passwordMessage.ok ? 'text-emerald-400' : 'text-rose-400'}`}>
            {passwordMessage.text}
          </div>
        )}
      </div>

      {/* Grid: Authentication Controls & Active Sessions */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Left Col: Authentication Policies */}
        <div className="p-6 rounded-2xl border border-neutral-800 bg-neutral-900/50 space-y-6">
          <div>
            <h2 className="text-sm font-semibold text-neutral-100">Multi-Factor Authentication</h2>
            <p className="text-xs text-neutral-400 mt-0.5">Hardware-enforced zero-trust credentialing</p>
            <p className="text-[11px] text-amber-400 mt-1">
              Preview only: hardware keys, passkeys and dual-signatory limits are not available yet and change nothing on your account.
            </p>
          </div>

          <div className="space-y-4 text-xs">
            {/* YubiKey */}
            <div className="p-4 rounded-xl bg-neutral-950/80 border border-neutral-800 flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="p-2 rounded-lg bg-neutral-900 text-emerald-400">
                  <Key className="w-4 h-4" />
                </div>
                <div>
                  <div className="font-semibold text-neutral-200">FIDO2 Hardware Security Key</div>
                  <div className="text-[11px] text-neutral-400">YubiKey 5Ci Primary · Registered #YB-4491</div>
                </div>
              </div>
              <span className="text-[10px] font-mono text-emerald-400 bg-emerald-500/10 px-2 py-0.5 rounded border border-emerald-500/20">
                Active
              </span>
            </div>

            {/* Biometrics */}
            <div className="p-4 rounded-xl bg-neutral-950/80 border border-neutral-800 flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="p-2 rounded-lg bg-neutral-900 text-emerald-400">
                  <Fingerprint className="w-4 h-4" />
                </div>
                <div>
                  <div className="font-semibold text-neutral-200">Biometric Signatures (Passkeys)</div>
                  <div className="text-[11px] text-neutral-400">FaceID / TouchID biometric prompts for wires &gt;$50k</div>
                </div>
              </div>
              <button
                onClick={() => setBiometricsEnabled(!biometricsEnabled)}
                className={`w-10 h-5 rounded-full transition-colors relative ${
                  biometricsEnabled ? 'bg-emerald-500' : 'bg-neutral-800'
                }`}
              >
                <div
                  className={`w-3.5 h-3.5 rounded-full bg-white transition-transform ${
                    biometricsEnabled ? 'translate-x-5' : 'translate-x-1'
                  }`}
                />
              </button>
            </div>

            {/* Outgoing Wire Threshold Trigger */}
            <form onSubmit={handleSaveSecurity} className="p-4 rounded-xl bg-neutral-950/80 border border-neutral-800 space-y-3">
              <div className="flex items-center justify-between">
                <div>
                  <div className="font-semibold text-neutral-200">Dual-Signatory Trigger Limit</div>
                  <div className="text-[11px] text-neutral-400">Wires above this threshold require secondary advisor sign-off</div>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <span className="font-mono text-neutral-400 text-sm">$</span>
                <input
                  type="number"
                  value={wireThreshold}
                  onChange={(e) => setWireThreshold(e.target.value)}
                  className="w-full px-3 py-1.5 rounded-lg bg-neutral-900 border border-neutral-800 text-xs text-neutral-100 font-mono"
                />
                <button
                  type="submit"
                  className="px-3 py-1.5 rounded-lg bg-neutral-850 hover:bg-neutral-800 text-xs text-emerald-400 font-medium whitespace-nowrap border border-neutral-750"
                >
                  Preview
                </button>
              </div>
            </form>
          </div>
        </div>

        {/* Right Col: Active Sessions & Device Revocation */}
        <div className="p-6 rounded-2xl border border-neutral-800 bg-neutral-900/50 space-y-5">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-sm font-semibold text-neutral-100">Authorized Device Sessions</h2>
              <p className="text-xs text-neutral-400 mt-0.5">Active cryptographic bearer tokens</p>
            </div>
            <Globe className="w-4 h-4 text-neutral-400" />
          </div>

          <div className="space-y-3">
            {sessions.map((sess) => (
              <div
                key={sess.id}
                className="p-3.5 rounded-xl bg-neutral-950/70 border border-neutral-800/80 flex items-start justify-between gap-3 text-xs"
              >
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-semibold text-neutral-200">{sess.device}</span>
                    {sess.isCurrent && (
                      <span className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
                        Current Session
                      </span>
                    )}
                  </div>
                  <div className="text-[11px] text-neutral-400 mt-0.5">{sess.browser}</div>
                  <div className="text-[10px] text-neutral-500 font-mono mt-1">
                    {sess.location} · {sess.ipAddress} · {sess.lastActive}
                  </div>
                </div>

                {!sess.isCurrent && (
                  <button
                    onClick={() => onRevokeSession(sess.id)}
                    className="p-1.5 text-neutral-500 hover:text-rose-400 transition-colors"
                    title="Revoke Session Immediately"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};
