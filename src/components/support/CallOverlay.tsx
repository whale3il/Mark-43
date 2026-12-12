import React, { useEffect, useRef, useState } from 'react';
import { Mic, MicOff, Phone, PhoneOff, Video, VideoOff, ShieldCheck } from 'lucide-react';
import type { CallManager, CallState } from '../../services/callService';

interface CallOverlayProps {
  manager: CallManager;
  theme?: 'light' | 'dark' | string;
}

const fmt = (s: number) => `${Math.floor(s / 60).toString().padStart(2, '0')}:${(s % 60).toString().padStart(2, '0')}`;

/**
 * Incoming / outgoing / in-call UI shared by the customer and staff portals.
 * Same modal chrome as the existing WhalesVault dialogs; controls: answer, decline, mute, camera, hang up.
 */
export const CallOverlay: React.FC<CallOverlayProps> = ({ manager, theme }) => {
  const isLight = theme === 'light';
  const [state, setState] = useState<CallState>(manager.getState());
  const [elapsed, setElapsed] = useState(0);
  const remoteVideoRef = useRef<HTMLVideoElement | null>(null);
  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteAudioRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => manager.subscribe(setState), [manager]);

  useEffect(() => {
    if (remoteVideoRef.current) remoteVideoRef.current.srcObject = state.remoteStream;
    if (remoteAudioRef.current) {
      remoteAudioRef.current.srcObject = state.remoteStream;
      void remoteAudioRef.current.play().catch(() => undefined);
    }
  }, [state.remoteStream]);

  useEffect(() => {
    if (localVideoRef.current) localVideoRef.current.srcObject = state.localStream;
  }, [state.localStream]);

  useEffect(() => {
    if (state.phase !== 'active' || !state.startedAt) {
      setElapsed(0);
      return;
    }
    const start = state.startedAt;
    const timer = setInterval(() => setElapsed(Math.floor((Date.now() - start) / 1000)), 1000);
    return () => clearInterval(timer);
  }, [state.phase, state.startedAt]);

  if (state.phase === 'idle') return null;

  const isVideo = state.type === 'VIDEO';
  const inCall = state.phase === 'active' || state.phase === 'connecting' || state.phase === 'outgoing';
  const title =
    state.phase === 'incoming'
      ? `Incoming ${isVideo ? 'video' : 'voice'} call`
      : state.phase === 'ended'
      ? 'Call finished'
      : `${isVideo ? 'Video' : 'Voice'} call`;
  const status =
    state.phase === 'active'
      ? fmt(elapsed)
      : state.phase === 'outgoing'
      ? 'Ringing…'
      : state.message || '';

  const btn = 'h-11 w-11 rounded-full flex items-center justify-center transition-colors cursor-pointer';
  const neutral = isLight ? 'bg-slate-200 text-slate-800 hover:bg-slate-300' : 'bg-neutral-800 text-neutral-100 hover:bg-neutral-700';

  return (
    <div role="dialog" aria-label={title} className="fixed inset-0 z-[60] flex items-center justify-center p-3 sm:p-4 bg-black/80 backdrop-blur-sm">
      <div
        className={`w-full max-w-md rounded-2xl border p-4 sm:p-5 space-y-4 shadow-2xl ${
          isLight ? 'border-slate-200 bg-white text-slate-900' : 'border-neutral-800 bg-neutral-900 text-neutral-100'
        }`}
      >
        <div className="flex items-center justify-between border-b border-neutral-800/30 pb-3">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-5 h-5 text-emerald-500" />
            <h4 className="text-sm font-semibold">{title}</h4>
          </div>
          <span className="text-[11px] font-mono text-neutral-400">{status}</span>
        </div>

        <div className="text-center space-y-1">
          <div className="text-base font-semibold">{state.peerName || 'WhalesVault'}</div>
          {state.phase === 'ended' && <div className="text-xs text-neutral-400">{state.message}</div>}
        </div>

        {isVideo && inCall && (
          <div className="relative aspect-video w-full overflow-hidden rounded-xl bg-black">
            <video ref={remoteVideoRef} autoPlay playsInline className="h-full w-full object-cover" />
            <video
              ref={localVideoRef}
              autoPlay
              playsInline
              muted
              className={`absolute bottom-2 right-2 h-20 w-28 rounded-lg border border-white/20 object-cover ${state.cameraOff ? 'opacity-30' : ''}`}
            />
          </div>
        )}
        {/* Remote audio always plays through this element (also for video calls). */}
        <audio ref={remoteAudioRef} autoPlay />

        <div className="flex items-center justify-center gap-3 pt-1">
          {state.phase === 'incoming' && (
            <>
              <button type="button" onClick={() => void manager.reject()} className={`${btn} bg-rose-600 text-white hover:bg-rose-500`} title="Decline" aria-label="Decline call">
                <PhoneOff className="w-5 h-5" />
              </button>
              <button type="button" onClick={() => void manager.accept()} className={`${btn} bg-emerald-500 text-neutral-950 hover:bg-emerald-400`} title="Answer" aria-label="Answer call">
                {isVideo ? <Video className="w-5 h-5" /> : <Phone className="w-5 h-5" />}
              </button>
            </>
          )}

          {inCall && (
            <>
              <button type="button" onClick={() => manager.toggleMute()} className={`${btn} ${state.muted ? 'bg-amber-500 text-neutral-950' : neutral}`} title={state.muted ? 'Unmute' : 'Mute'} aria-label="Toggle microphone">
                {state.muted ? <MicOff className="w-5 h-5" /> : <Mic className="w-5 h-5" />}
              </button>
              {isVideo && (
                <button type="button" onClick={() => manager.toggleCamera()} className={`${btn} ${state.cameraOff ? 'bg-amber-500 text-neutral-950' : neutral}`} title={state.cameraOff ? 'Turn camera on' : 'Turn camera off'} aria-label="Toggle camera">
                  {state.cameraOff ? <VideoOff className="w-5 h-5" /> : <Video className="w-5 h-5" />}
                </button>
              )}
              <button type="button" onClick={() => void manager.hangup()} className={`${btn} bg-rose-600 text-white hover:bg-rose-500`} title="Hang up" aria-label="Hang up">
                <PhoneOff className="w-5 h-5" />
              </button>
            </>
          )}

          {state.phase === 'ended' && (
            <button type="button" onClick={() => manager.dismiss()} className="px-4 py-2 rounded-xl bg-emerald-500 text-neutral-950 font-semibold text-xs hover:bg-emerald-400 cursor-pointer">
              Close
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
