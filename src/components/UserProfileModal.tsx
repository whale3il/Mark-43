import React, { useEffect, useRef, useState } from 'react';
import {
  X,
  User,
  ShieldCheck,
  Lock,
  Mail,
  Phone,
  Landmark,
  KeyRound,
  CheckCircle2,
  LogOut,
  Sparkles,
  Copy,
  Check,
  ExternalLink,
  Shield,
  Camera,
  Loader2
} from 'lucide-react';
import { AuthUser } from '../types/auth';
import { ProfileService, profileToUserUpdates } from '../services/profileService';

interface UserProfileModalProps {
  user: AuthUser;
  onClose: () => void;
  onLogout: () => void;
  onOpenSupport: () => void;
  /** Called with the SAVED profile fields so the shared currentUser (header + this panel) updates immediately. */
  onProfileSaved?: (updates: Partial<AuthUser>) => void;
  /** 'photo' = opened from "Change photo": the photo picker is offered straight away. */
  focus?: 'photo';
  onOpenSecurity?: () => void;
}

export const UserProfileModal: React.FC<UserProfileModalProps> = ({
  user,
  onClose,
  onLogout,
  onOpenSupport,
  onProfileSaved,
  focus,
  onOpenSecurity
}) => {
  const [copied, setCopied] = useState(false);
  const [firstName, setFirstName] = useState(user.firstName || '');
  const [lastName, setLastName] = useState(user.lastName || '');
  const [username, setUsername] = useState((user.username || '').replace(/^@+/, ''));
  const [saving, setSaving] = useState(false);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [profileError, setProfileError] = useState<string | null>(null);
  const [profileNotice, setProfileNotice] = useState<string | null>(null);
  const [usernameHint, setUsernameHint] = useState<{ ok: boolean; text: string } | null>(null);
  const photoInputRef = useRef<HTMLInputElement | null>(null);
  const photoButtonRef = useRef<HTMLButtonElement | null>(null);

  const savedUsername = (user.username || '').replace(/^@+/, '');
  const usernameChanged = username.trim().toLowerCase().replace(/^@+/, '') !== savedUsername;
  const profileDirty =
    firstName.trim() !== (user.firstName || '') || lastName.trim() !== (user.lastName || '') || usernameChanged;

  useEffect(() => {
    if (focus !== 'photo') return;
    photoButtonRef.current?.focus();
    photoButtonRef.current?.scrollIntoView?.({ block: 'center' });
    photoInputRef.current?.click();
  }, [focus]);

  // Server-side username check (format, reserved words, uniqueness) while typing.
  useEffect(() => {
    if (!usernameChanged) {
      setUsernameHint(null);
      return;
    }
    let active = true;
    const timer = window.setTimeout(async () => {
      const res = await ProfileService.checkUsername(username);
      if (!active) return;
      if (res.success) {
        setUsernameHint(res.data.available ? { ok: true, text: 'Username is available.' } : { ok: false, text: res.data.message || 'Username is not available.' });
      } else {
        setUsernameHint(null);
      }
    }, 400);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [username, usernameChanged]);

  const applySaved = (profile: Parameters<typeof profileToUserUpdates>[0]) => {
    const updates = profileToUserUpdates(profile);
    setFirstName(updates.firstName || '');
    setLastName(updates.lastName || '');
    setUsername((updates.username || '').replace(/^@+/, ''));
    onProfileSaved?.(updates);
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setProfileError(null);
    setProfileNotice(null);
    const patch: { firstName?: string; lastName?: string; username?: string } = {};
    if (firstName.trim() !== (user.firstName || '')) patch.firstName = firstName.trim();
    if (lastName.trim() !== (user.lastName || '')) patch.lastName = lastName.trim();
    if (usernameChanged) patch.username = username.trim();
    if (Object.keys(patch).length === 0) return;
    setSaving(true);
    try {
      const res = await ProfileService.update(patch);
      if (!res.success) {
        setProfileError(res.error);
        return;
      }
      applySaved(res.data);
      setProfileNotice('Profile saved.');
    } finally {
      setSaving(false);
    }
  };

  const handlePhotoChosen = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setProfileError(null);
    setProfileNotice(null);
    if (!/^image\/(jpeg|png|webp)$/.test(file.type)) {
      setProfileError('Please choose a JPEG, PNG or WebP image.');
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setProfileError('Please choose an image smaller than 5 MB.');
      return;
    }
    setPhotoBusy(true);
    try {
      const res = await ProfileService.uploadAvatar(file);
      if (!res.success) {
        setProfileError(res.error);
        return;
      }
      applySaved(res.data);
      setProfileNotice('Photo updated.');
    } finally {
      setPhotoBusy(false);
    }
  };

  const handleRemovePhoto = async () => {
    setProfileError(null);
    setProfileNotice(null);
    setPhotoBusy(true);
    try {
      const res = await ProfileService.removeAvatar();
      if (!res.success) {
        setProfileError(res.error);
        return;
      }
      applySaved(res.data);
      setProfileNotice('Photo removed.');
    } finally {
      setPhotoBusy(false);
    }
  };

  const handleCopyAccount = () => {
    navigator.clipboard.writeText(user.primaryAccountNumber || '0129482015');
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-in fade-in duration-200">
      <div className="w-full max-w-lg rounded-2xl border border-neutral-800 bg-neutral-900 p-6 shadow-2xl relative max-h-[90vh] overflow-y-auto">
        <button
          onClick={onClose}
          className="absolute right-4 top-4 p-1.5 rounded-lg text-neutral-400 hover:text-neutral-200 hover:bg-neutral-800 transition-colors"
        >
          <X className="w-4 h-4" />
        </button>

        {/* Profile Card Header */}
        <div className="flex items-center gap-4 pb-5 border-b border-neutral-800">
          {user.avatarUrl ? (
            <img
              src={user.avatarUrl}
              alt={user.name || user.email}
              referrerPolicy="no-referrer"
              className="w-14 h-14 rounded-2xl object-cover border border-neutral-700 shadow-md"
            />
          ) : (
            <div className="w-14 h-14 rounded-2xl border border-emerald-500/30 bg-emerald-500/15 text-emerald-400 text-lg font-mono font-semibold flex items-center justify-center shrink-0">
              {(user.firstName?.[0] || '') + (user.lastName?.[0] || '') || (user.username || user.email || 'WV').slice(0, 2).toUpperCase()}
            </div>
          )}
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-base font-bold text-neutral-100">
                {user.name || `${user.firstName || ''} ${user.lastName || ''}`.trim() || user.email}
              </h2>
              {user.kycLevel && (
                <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
                  {user.kycLevel}
                </span>
              )}
            </div>
            <p className="text-xs text-neutral-400">{user.email}</p>
            {user.username && (
              <p className="text-[11px] font-mono text-emerald-400 mt-0.5">@{user.username}</p>
            )}
          </div>
        </div>

        {/* Edit profile: name, @username and photo are saved through PATCH /api/profile and /api/profile/avatar */}
        <form onSubmit={handleSaveProfile} className="mt-5 p-4 rounded-xl bg-neutral-950/60 border border-neutral-800 space-y-3 text-xs">
          <div className="flex items-center justify-between gap-3">
            <span className="text-neutral-200 font-medium">Profile</span>
            <div className="flex items-center gap-3">
              <input
                ref={photoInputRef}
                type="file"
                accept="image/jpeg,image/png,image/webp"
                className="hidden"
                onChange={handlePhotoChosen}
              />
              <button
                ref={photoButtonRef}
                type="button"
                disabled={photoBusy}
                onClick={() => photoInputRef.current?.click()}
                className="flex items-center gap-1.5 text-emerald-400 hover:text-emerald-300 disabled:opacity-50"
              >
                {photoBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Camera className="w-3.5 h-3.5" />}
                <span>{user.avatarUrl ? 'Change photo' : 'Add photo'}</span>
              </button>
              {user.avatarUrl && (
                <button
                  type="button"
                  disabled={photoBusy}
                  onClick={handleRemovePhoto}
                  className="text-neutral-400 hover:text-neutral-200 disabled:opacity-50"
                >
                  Remove
                </button>
              )}
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <label className="block">
              <span className="text-[10px] text-neutral-500">First name</span>
              <input
                value={firstName}
                onChange={(e) => setFirstName(e.target.value)}
                maxLength={50}
                autoComplete="given-name"
                className="mt-1 w-full px-3 py-1.5 rounded-lg border border-neutral-800 bg-neutral-900 text-xs text-neutral-100"
              />
            </label>
            <label className="block">
              <span className="text-[10px] text-neutral-500">Last name</span>
              <input
                value={lastName}
                onChange={(e) => setLastName(e.target.value)}
                maxLength={50}
                autoComplete="family-name"
                className="mt-1 w-full px-3 py-1.5 rounded-lg border border-neutral-800 bg-neutral-900 text-xs text-neutral-100"
              />
            </label>
          </div>
          <label className="block">
            <span className="text-[10px] text-neutral-500">Username</span>
            <div className="mt-1 flex items-center rounded-lg border border-neutral-800 bg-neutral-900 px-3">
              <span className="text-neutral-500 font-mono">@</span>
              <input
                value={username}
                onChange={(e) => setUsername(e.target.value.replace(/^@+/, ''))}
                maxLength={30}
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                className="w-full bg-transparent px-1 py-1.5 text-xs text-neutral-100 font-mono outline-none"
              />
            </div>
            {usernameHint && (
              <span className={`mt-1 block text-[11px] ${usernameHint.ok ? 'text-emerald-400' : 'text-red-400'}`}>
                {usernameHint.text}
              </span>
            )}
          </label>
          {profileError && (
            <p role="alert" className="text-[11px] text-red-400">{profileError}</p>
          )}
          {profileNotice && !profileError && (
            <p role="status" className="text-[11px] text-emerald-400">{profileNotice}</p>
          )}
          <div className="flex justify-end">
            <button
              type="submit"
              disabled={saving || !profileDirty || (usernameChanged && usernameHint?.ok === false)}
              className="px-3 py-1 rounded-lg bg-emerald-500 text-neutral-950 font-bold text-xs disabled:opacity-40 disabled:cursor-not-allowed"
            >
              {saving ? 'Saving…' : 'Save profile'}
            </button>
          </div>
        </form>

        {/* Account Coordinates */}
        <div className="mt-5 space-y-4 text-xs">
          <div className="p-3.5 rounded-xl bg-neutral-950/80 border border-neutral-800">
            <div className="flex items-center justify-between text-neutral-400 mb-1">
              <span className="font-mono text-[11px]">Primary Nigerian NUBAN</span>
              <button
                onClick={handleCopyAccount}
                className="text-emerald-400 hover:text-emerald-300 flex items-center gap-1 text-[11px]"
              >
                {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copied ? 'Copied' : 'Copy'}</span>
              </button>
            </div>
            <div className="text-lg font-mono font-bold text-neutral-100">
              {user.primaryAccountNumber || '8940 3120 4821'}
            </div>
            <div className="mt-1 text-[11px] text-neutral-500 font-mono flex items-center gap-3">
              <span>Clearing: Aureus Wealth Bank (090)</span>
              <span>·</span>
              <span>Sort Code: 090110</span>
            </div>
          </div>

          {/* Identification Details */}
          <div className="grid grid-cols-2 gap-3 text-neutral-300">
            <div className="p-3 rounded-xl bg-neutral-950/40 border border-neutral-800">
              <span className="text-[10px] text-neutral-500 block">Phone Channel</span>
              <span className="font-mono text-xs text-neutral-200 mt-0.5 block truncate">
                {user.phone || '+234 1 890 4421'}
              </span>
            </div>
            <div className="p-3 rounded-xl bg-neutral-950/40 border border-neutral-800">
              <span className="text-[10px] text-neutral-500 block">Member Since</span>
              <span className="font-mono text-xs text-neutral-200 mt-0.5 block">
                {user.memberSince || '2024'}
              </span>
            </div>
          </div>

          {/* Security: the PIN and password are managed (and verified server-side) under Security */}
          <div className="p-4 rounded-xl bg-neutral-950/60 border border-neutral-800 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-neutral-200 font-medium">
              <KeyRound className="w-4 h-4 text-emerald-400" />
              <span>Transaction PIN and password</span>
            </div>
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenSecurity?.();
              }}
              className="text-emerald-400 hover:text-emerald-300 font-medium text-[11px]"
            >
              Manage in Security
            </button>
          </div>

          {/* Relationship Manager Contact */}
          <div className="p-3.5 rounded-xl bg-neutral-950/40 border border-neutral-800 flex items-center justify-between">
            <div>
              <span className="text-[10px] text-neutral-500 block">Dedicated Wealth Advisor</span>
              <span className="font-medium text-neutral-200 block mt-0.5">
                {user.relationshipManager?.name || 'WhalesVault Support Desk'}
              </span>
              <span className="text-[11px] text-neutral-400 block truncate">
                {user.relationshipManager?.email || 'support@whalesvault.com'}
              </span>
            </div>
            <button
              onClick={() => {
                onClose();
                onOpenSupport();
              }}
              className="px-3 py-1.5 rounded-lg bg-neutral-800 hover:bg-neutral-750 text-neutral-200 text-xs font-medium border border-neutral-700 flex items-center gap-1.5 transition-colors"
            >
              <span>Contact Desk</span>
              <ExternalLink className="w-3 h-3 text-emerald-400" />
            </button>
          </div>
        </div>

        {/* Modal Footer / Logout Action */}
        <div className="mt-6 pt-4 border-t border-neutral-800 flex items-center justify-between">
          <button
            onClick={onClose}
            className="px-4 py-2 rounded-xl text-xs text-neutral-400 hover:text-neutral-200 hover:bg-neutral-800 transition-colors"
          >
            Close
          </button>

          <button
            onClick={onLogout}
            className="flex items-center gap-2 px-4 py-2 rounded-xl bg-red-500/10 hover:bg-red-500/20 text-red-400 border border-red-500/20 text-xs font-semibold transition-all"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Sign Out / Lock Session</span>
          </button>
        </div>
      </div>
    </div>
  );
};
