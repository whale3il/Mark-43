/**
 * WhalesVault WebRTC calling (audio + video), shared by the customer and staff portals.
 *
 * Signaling goes through Express (persisted call state + validation) and is delivered over Ably to the
 * other participant's private inbox channel:
 *   caller: POST /support/conversations/:id/calls          -> RINGING, `call:incoming` to callee
 *   callee: POST /support/calls/:id/accept | /reject       -> `call:accepted` | `call:rejected`
 *   caller: on `call:accepted` creates the offer           -> POST /support/calls/:id/signal {offer}
 *   callee: answers                                        -> POST /support/calls/:id/signal {answer}
 *   both:   trickle ICE                                    -> POST /support/calls/:id/signal {ice-candidate}
 *   either: POST /support/calls/:id/end                    -> `call:ended`
 * ICE servers (STUN, optional TURN) are returned by the backend with the start/accept responses.
 */

export type CallType = 'AUDIO' | 'VIDEO';
export type CallPhase = 'idle' | 'outgoing' | 'incoming' | 'connecting' | 'active' | 'ended';

export interface CallState {
  phase: CallPhase;
  callId?: string;
  conversationId?: string;
  type: CallType;
  isCaller: boolean;
  peerName: string;
  muted: boolean;
  cameraOff: boolean;
  localStream: MediaStream | null;
  remoteStream: MediaStream | null;
  startedAt?: number;
  /** Human-readable status or end reason. */
  message?: string;
}

export interface CallApiResult<T> {
  ok: boolean;
  data?: T;
  error?: string;
}

export interface CallApi {
  start(conversationId: string, type: CallType): Promise<CallApiResult<{ id: string; iceServers?: RTCIceServer[] }>>;
  accept(callId: string): Promise<CallApiResult<{ iceServers?: RTCIceServer[] }>>;
  reject(callId: string): Promise<CallApiResult<unknown>>;
  end(callId: string): Promise<CallApiResult<unknown>>;
  signal(callId: string, type: 'offer' | 'answer' | 'ice-candidate', payload: unknown): Promise<CallApiResult<unknown>>;
}

const IDLE: CallState = {
  phase: 'idle', type: 'AUDIO', isCaller: false, peerName: '', muted: false, cameraOff: false,
  localStream: null, remoteStream: null,
};

const DEFAULT_ICE: RTCIceServer[] = [{ urls: ['stun:stun.l.google.com:19302'] }];

export class CallManager {
  private state: CallState = { ...IDLE };
  private listeners = new Set<(s: CallState) => void>();
  private pc: RTCPeerConnection | null = null;
  private iceServers: RTCIceServer[] = DEFAULT_ICE;
  private pendingSignals: Array<{ type: string; payload: any }> = [];
  private pendingCandidates: RTCIceCandidateInit[] = [];
  private disconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private resetTimer: ReturnType<typeof setTimeout> | null = null;
  private selfId = '';

  constructor(
    private readonly api: CallApi,
    /** Display name of the other party for a conversation (used for incoming calls). */
    private readonly resolvePeerName: (conversationId: string) => string = () => 'Incoming call'
  ) {}

  setSelf(userId: string) {
    this.selfId = userId;
  }

  getState(): CallState {
    return this.state;
  }

  subscribe(listener: (s: CallState) => void): () => void {
    this.listeners.add(listener);
    listener(this.state);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private set(patch: Partial<CallState>) {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((l) => l(this.state));
  }

  private get busy() {
    return ['outgoing', 'incoming', 'connecting', 'active'].includes(this.state.phase);
  }

  // ------------------------------------------------------------------ media
  private async getMedia(type: CallType): Promise<{ stream: MediaStream; cameraAvailable: boolean }> {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      throw new Error('Calls are not supported in this browser (HTTPS or localhost is required).');
    }
    const audio = { echoCancellation: true, noiseSuppression: true, autoGainControl: true };
    if (type === 'VIDEO') {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio, video: { facingMode: 'user' } });
        return { stream, cameraAvailable: true };
      } catch {
        // No camera / camera denied: continue as audio-only instead of failing the call.
        const stream = await navigator.mediaDevices.getUserMedia({ audio });
        return { stream, cameraAvailable: false };
      }
    }
    return { stream: await navigator.mediaDevices.getUserMedia({ audio }), cameraAvailable: false };
  }

  private mediaError(e: unknown): string {
    const name = (e as { name?: string })?.name;
    if (name === 'NotAllowedError' || name === 'SecurityError') return 'Microphone/camera permission was denied.';
    if (name === 'NotFoundError') return 'No microphone was found.';
    return (e as Error)?.message || 'Could not access the microphone.';
  }

  // ------------------------------------------------------------------ user actions
  async startCall(conversationId: string, type: CallType, peerName: string): Promise<void> {
    if (this.busy) return;
    this.clearReset();

    let media;
    try {
      media = await this.getMedia(type);
    } catch (e) {
      this.finish(this.mediaError(e), true);
      return;
    }

    this.set({
      ...IDLE, phase: 'outgoing', type, isCaller: true, conversationId, peerName,
      localStream: media.stream, cameraOff: type === 'VIDEO' && !media.cameraAvailable,
      message: 'Calling…',
    });

    const res = await this.api.start(conversationId, type);
    if (!res.ok || !res.data) {
      this.finish(res.error || 'Could not start the call.', true);
      return;
    }
    this.iceServers = res.data.iceServers?.length ? res.data.iceServers : DEFAULT_ICE;
    this.set({ callId: res.data.id });
  }

  async accept(): Promise<void> {
    const s = this.state;
    if (s.phase !== 'incoming' || !s.callId) return;

    let media;
    try {
      media = await this.getMedia(s.type);
    } catch (e) {
      void this.api.reject(s.callId);
      this.finish(this.mediaError(e), true);
      return;
    }

    this.set({
      localStream: media.stream, phase: 'connecting', message: 'Connecting…',
      cameraOff: s.type === 'VIDEO' && !media.cameraAvailable,
    });

    const res = await this.api.accept(s.callId);
    if (!res.ok) {
      this.finish(res.error || 'The call is no longer available.', true);
      return;
    }
    this.iceServers = res.data?.iceServers?.length ? res.data.iceServers : DEFAULT_ICE;
    this.createPeer();
    // Signals that arrived before the peer connection existed.
    const queued = this.pendingSignals.splice(0);
    for (const sig of queued) await this.handleSignal(sig.type, sig.payload);
  }

  async reject(): Promise<void> {
    const { callId, phase } = this.state;
    if (phase !== 'incoming' || !callId) return;
    void this.api.reject(callId);
    this.finish('Call declined.', false);
  }

  async hangup(): Promise<void> {
    const { callId } = this.state;
    if (!this.busy) return;
    if (callId) void this.api.end(callId);
    this.finish('Call ended.', false);
  }

  toggleMute(): void {
    const track = this.state.localStream?.getAudioTracks()[0];
    if (!track) return;
    track.enabled = !track.enabled;
    this.set({ muted: !track.enabled });
  }

  toggleCamera(): void {
    const track = this.state.localStream?.getVideoTracks()[0];
    if (!track) return;
    track.enabled = !track.enabled;
    this.set({ cameraOff: !track.enabled });
  }

  dismiss(): void {
    this.clearReset();
    if (!this.busy) this.state = { ...IDLE };
    this.listeners.forEach((l) => l(this.state));
  }

  // ------------------------------------------------------------------ realtime events (inbox)
  handleInboxEvent(name: string, data: any): void {
    if (!name.startsWith('call:') || !data) return;

    switch (name) {
      case 'call:incoming': {
        if (data.callerId === this.selfId) return;
        if (this.busy) {
          // Already in a call: tell the caller we cannot answer.
          void this.api.reject(String(data.callId));
          return;
        }
        this.clearReset();
        this.set({
          ...IDLE, phase: 'incoming', callId: String(data.callId),
          conversationId: String(data.conversationId),
          type: data.type === 'VIDEO' ? 'VIDEO' : 'AUDIO', isCaller: false,
          peerName: this.resolvePeerName(String(data.conversationId)),
          message: 'Incoming call',
        });
        return;
      }
      case 'call:accepted': {
        if (data.callId !== this.state.callId || !this.state.isCaller || data.actorId === this.selfId) return;
        this.set({ phase: 'connecting', message: 'Connecting…' });
        this.createPeer();
        void this.makeOffer();
        return;
      }
      case 'call:rejected': {
        if (data.callId !== this.state.callId) return;
        this.finish('Call declined.', false);
        return;
      }
      case 'call:ended': {
        if (data.callId !== this.state.callId) return;
        this.finish(data.status === 'MISSED' ? 'No answer.' : 'Call ended.', false);
        return;
      }
      case 'call:signal': {
        if (data.callId !== this.state.callId) return;
        if (!this.pc) {
          // Offer can beat our peer connection (callee still obtaining media): keep it.
          this.pendingSignals.push({ type: data.type, payload: data.payload });
          return;
        }
        void this.handleSignal(data.type, data.payload);
        return;
      }
      default:
        return;
    }
  }

  // ------------------------------------------------------------------ WebRTC
  private createPeer() {
    this.closePeer();
    const pc = new RTCPeerConnection({ iceServers: this.iceServers });
    this.pc = pc;

    this.state.localStream?.getTracks().forEach((t) => pc.addTrack(t, this.state.localStream!));
    // Make sure video can be received even if we have no camera.
    if (this.state.type === 'VIDEO' && !this.state.localStream?.getVideoTracks().length) {
      pc.addTransceiver('video', { direction: 'recvonly' });
    }

    pc.ontrack = (ev) => {
      const stream = ev.streams[0] ?? new MediaStream([ev.track]);
      this.set({ remoteStream: stream });
    };

    pc.onicecandidate = (ev) => {
      const id = this.state.callId;
      if (!ev.candidate || !id) return;
      void this.api.signal(id, 'ice-candidate', ev.candidate.toJSON());
    };

    pc.onconnectionstatechange = () => {
      const st = pc.connectionState;
      if (st === 'connected') {
        if (this.disconnectTimer) clearTimeout(this.disconnectTimer);
        if (this.state.phase !== 'active') this.set({ phase: 'active', startedAt: Date.now(), message: undefined });
      } else if (st === 'disconnected') {
        // Often transient (network change). Give it a few seconds to recover.
        this.disconnectTimer = setTimeout(() => {
          if (pc.connectionState === 'disconnected') this.endFromError('Connection lost.');
        }, 8000);
      } else if (st === 'failed') {
        this.endFromError('Could not establish a connection. A TURN server may be required on this network.');
      }
    };
  }

  private endFromError(message: string) {
    const { callId } = this.state;
    if (callId && this.busy) void this.api.end(callId);
    this.finish(message, true);
  }

  private async makeOffer() {
    const pc = this.pc;
    const id = this.state.callId;
    if (!pc || !id) return;
    try {
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      const local = pc.localDescription!;
      const res = await this.api.signal(id, 'offer', { type: local.type, sdp: local.sdp });
      if (!res.ok) this.endFromError(res.error || 'Could not send the call offer.');
    } catch (e) {
      this.endFromError((e as Error).message || 'Could not start the call.');
    }
  }

  private async handleSignal(type: string, payload: any) {
    const pc = this.pc;
    const id = this.state.callId;
    if (!pc || !id) return;
    try {
      if (type === 'offer' && !this.state.isCaller) {
        await pc.setRemoteDescription({ type: 'offer', sdp: payload.sdp });
        await this.flushCandidates();
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        const local = pc.localDescription!;
        const res = await this.api.signal(id, 'answer', { type: local.type, sdp: local.sdp });
        if (!res.ok) this.endFromError(res.error || 'Could not send the call answer.');
      } else if (type === 'answer' && this.state.isCaller) {
        if (pc.signalingState === 'have-local-offer') {
          await pc.setRemoteDescription({ type: 'answer', sdp: payload.sdp });
          await this.flushCandidates();
        }
      } else if (type === 'ice-candidate') {
        const init: RTCIceCandidateInit = {
          candidate: payload.candidate, sdpMid: payload.sdpMid ?? null, sdpMLineIndex: payload.sdpMLineIndex ?? null,
        };
        if (pc.remoteDescription) await pc.addIceCandidate(init).catch(() => undefined);
        else this.pendingCandidates.push(init);
      }
    } catch (e) {
      this.endFromError((e as Error).message || 'Call negotiation failed.');
    }
  }

  private async flushCandidates() {
    const pc = this.pc;
    if (!pc) return;
    const list = this.pendingCandidates.splice(0);
    for (const c of list) await pc.addIceCandidate(c).catch(() => undefined);
  }

  // ------------------------------------------------------------------ teardown
  private closePeer() {
    if (this.disconnectTimer) clearTimeout(this.disconnectTimer);
    if (this.pc) {
      this.pc.ontrack = null;
      this.pc.onicecandidate = null;
      this.pc.onconnectionstatechange = null;
      this.pc.close();
      this.pc = null;
    }
    this.pendingCandidates = [];
  }

  private clearReset() {
    if (this.resetTimer) clearTimeout(this.resetTimer);
    this.resetTimer = null;
  }

  private finish(message: string, isError: boolean) {
    this.closePeer();
    this.state.localStream?.getTracks().forEach((t) => t.stop());
    this.pendingSignals = [];
    this.set({
      phase: 'ended', localStream: null, remoteStream: null, message,
      muted: false, cameraOff: false,
    });
    this.clearReset();
    this.resetTimer = setTimeout(() => {
      if (this.state.phase === 'ended') {
        this.state = { ...IDLE };
        this.listeners.forEach((l) => l(this.state));
      }
    }, isError ? 6000 : 2500);
  }
}
