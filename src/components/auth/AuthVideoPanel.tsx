import React, { useEffect, useRef, useState } from 'react';
import posterImage from '../../assets/images/whalesvault_auth_poster_1797084494408.jpg';

interface AuthVideoPanelProps {
  src?: string;
  eyebrow?: string;
  caption?: string;
}

export const AuthVideoPanel: React.FC<AuthVideoPanelProps> = ({
  src = '/media/whalesvault-auth.mp4',
  eyebrow = 'NGN · USDC TREASURY',
  caption = 'Private banking and digital settlement in one vault.',
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [reducedMotion, setReducedMotion] = useState<boolean>(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return false;
    }
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  });
  const [videoFailed, setVideoFailed] = useState(false);
  const [playbackBlocked, setPlaybackBlocked] = useState(false);
  const [videoReady, setVideoReady] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mediaQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
    const handleChange = (event: MediaQueryListEvent) => {
      setReducedMotion(event.matches);
      if (event.matches) {
        setVideoReady(false);
      }
    };

    setReducedMotion(mediaQuery.matches);
    mediaQuery.addEventListener('change', handleChange);
    return () => mediaQuery.removeEventListener('change', handleChange);
  }, []);

  const shouldRenderVideo = !reducedMotion && !videoFailed && !playbackBlocked;

  useEffect(() => {
    const el = videoRef.current;
    if (!shouldRenderVideo || !el) return;

    el.muted = true;
    el.defaultMuted = true;

    const attempt = el.play();
    if (attempt && typeof attempt.catch === 'function') {
      attempt.catch(() => {
        setPlaybackBlocked(true);
        setVideoReady(false);
      });
    }
  }, [shouldRenderVideo, src]);

  return (
    <div
      data-force-dark="true"
      className="relative w-full h-full min-h-[260px] sm:min-h-[340px] lg:min-h-[600px] rounded-2xl lg:rounded-3xl overflow-hidden bg-neutral-950 border border-neutral-800/70 select-none"
    >
      {/* Static poster fallback: always visible whenever video is missing, blocked, loading, or reduced-motion */}
      <img
        src={posterImage}
        alt="WhalesVault private banking architectural showcase"
        className="absolute inset-0 w-full h-full object-cover"
      />

      {shouldRenderVideo && (
        <video
          ref={videoRef}
          src={src}
          poster={posterImage}
          autoPlay
          muted
          loop
          playsInline
          preload="metadata"
          aria-hidden="true"
          onPlaying={() => setVideoReady(true)}
          onError={() => {
            setVideoFailed(true);
            setVideoReady(false);
          }}
          className={`absolute inset-0 w-full h-full object-cover transition-opacity duration-500 ${
            videoReady ? 'opacity-100' : 'opacity-0'
          }`}
        />
      )}

      {/* Subtle architectural gradient scrim for legible foreground caption */}
      <div className="absolute inset-0 bg-gradient-to-t from-neutral-950/85 via-neutral-950/20 to-neutral-950/10 pointer-events-none" />

      <div className="absolute inset-x-0 bottom-0 p-6 sm:p-8 flex flex-col gap-2 pointer-events-none">
        <span className="font-mono text-[11px] uppercase tracking-[0.18em] text-emerald-400">
          {eyebrow}
        </span>
        <p
          className="text-lg sm:text-xl text-neutral-100 font-normal leading-snug max-w-md"
          style={{ fontFamily: 'var(--font-serif)', textWrap: 'balance' }}
        >
          {caption}
        </p>
      </div>
    </div>
  );
};
