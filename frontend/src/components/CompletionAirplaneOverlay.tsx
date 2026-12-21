import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { CheckCircle2, X } from 'lucide-react';

/**
 * Airplane celebration.
 * - Plane, smoke canvas and toast are 3 SEPARATE fixed portals on <body>
 *   (no wrapper div, no overflow-hidden parent that can clip or misplace them).
 * - The plane lands ON the target element (your "Final Automation Summary" panel),
 *   tracked live every frame, so it still lands correctly if the page scrolls.
 */

const COLORS = [
  '20, 184, 166', // teal
  '99, 102, 241', // indigo
  '236, 72, 153', // pink
  '245, 158, 11', // amber
  '56, 189, 248', // sky
  '168, 85, 247', // violet
];

type Pt = { x: number; y: number };

const bez = (t: number, a: Pt, b: Pt, c: Pt, d: Pt): Pt => {
  const u = 1 - t;
  return {
    x: u * u * u * a.x + 3 * u * u * t * b.x + 3 * u * t * t * c.x + t * t * t * d.x,
    y: u * u * u * a.y + 3 * u * u * t * b.y + 3 * u * t * t * c.y + t * t * t * d.y,
  };
};
const bezTan = (t: number, a: Pt, b: Pt, c: Pt, d: Pt): Pt => {
  const u = 1 - t;
  return {
    x: 3 * u * u * (b.x - a.x) + 6 * u * t * (c.x - b.x) + 3 * t * t * (d.x - c.x),
    y: 3 * u * u * (b.y - a.y) + 6 * u * t * (c.y - b.y) + 3 * t * t * (d.y - c.y),
  };
};
const easeInOut = (x: number) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);
const smooth = (a: number, b: number, x: number) => {
  const k = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return k * k * (3 - 2 * k);
};

const PLANE_SIZE = 150;
const FLIGHT_MS = 2800;
const TOTAL_MS = 5600;
const FADE_FROM_MS = 4600;

interface Props {
  sentCount: number;
  /** Element the plane should land on (e.g. the summary panel). */
  targetRef: React.RefObject<HTMLElement | null>;
  onDone: () => void;
}

export function CompletionAirplaneOverlay({ sentCount, targetRef, onDone }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const planeRef = useRef<HTMLDivElement>(null);
  const toastRef = useRef<HTMLDivElement>(null);
  const [arrived, setArrived] = useState(false);

  // Keep latest onDone without restarting the animation on every parent re-render
  // (the page re-renders every ~1.2s while polling, which used to restart the flight).
  const onDoneRef = useRef(onDone);
  onDoneRef.current = onDone;

  useEffect(() => {
    const getTarget = (): Pt => {
      const w = window.innerWidth;
      const h = window.innerHeight;
      const el = targetRef.current;
      if (!el) return { x: w / 2, y: h * 0.5 };
      const r = el.getBoundingClientRect();
      return {
        x: Math.min(Math.max(r.left + r.width / 2, 90), w - 90),
        y: Math.min(Math.max(r.top + 44, 100), h - 220),
      };
    };

    const placeToast = (t: Pt) => {
      const el = toastRef.current;
      if (!el) return;
      el.style.left = `${t.x}px`;
      el.style.top = `${Math.min(t.y + 96, window.innerHeight - 90)}px`;
    };

    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reduced) {
      placeToast(getTarget());
      setArrived(true);
      const id = setTimeout(() => onDoneRef.current(), 2800);
      return () => clearTimeout(id);
    }

    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const resize = () => {
      canvas.width = Math.floor(window.innerWidth * dpr);
      canvas.height = Math.floor(window.innerHeight * dpr);
      canvas.style.width = `${window.innerWidth}px`;
      canvas.style.height = `${window.innerHeight}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    window.addEventListener('resize', resize);

    interface Particle {
      x: number; y: number; vx: number; vy: number;
      r: number; maxR: number; alpha: number; color: string;
      age: number; life: number; sparkle: boolean;
    }
    const particles: Particle[] = [];
    const ribbon: Array<{ x: number; y: number; color: string; life: number }> = [];

    const start = performance.now();
    let last = start;
    let lastEmit = 0;
    let landedAt = 0;
    let raf = 0;

    const frame = (now: number) => {
      const dt = Math.min(48, now - last);
      last = now;
      const elapsed = now - start;
      const w = window.innerWidth;
      const h = window.innerHeight;

      // Re-read target every frame so landing follows scroll / layout shifts
      const target = getTarget();
      const p0: Pt = { x: -170, y: Math.min(h - 40, target.y + h * 0.35) };
      const p1: Pt = { x: w * 0.08, y: Math.max(30, h * 0.02) };
      const p2: Pt = { x: Math.max(60, target.x - w * 0.28), y: Math.max(20, target.y - h * 0.38) };

      const raw = Math.min(1, elapsed / FLIGHT_MS);
      const t = easeInOut(raw);
      const pos = bez(t, p0, p1, p2, target);
      const tan = bezTan(t, p0, p1, p2, target);
      let angle = (Math.atan2(tan.y, tan.x) * 180) / Math.PI;
      // Level out for a soft landing + gentle banking wobble while flying
      angle = angle * (1 - smooth(0.86, 1, raw)) + -4 * smooth(0.86, 1, raw);
      angle += Math.sin(raw * 16) * 3.5 * (1 - raw);

      let scale = 0.85 + 0.3 * Math.sin(raw * Math.PI);
      if (raw >= 1) {
        const since = (elapsed - FLIGHT_MS) / 1000;
        scale = 1 + 0.09 * Math.exp(-since * 5) * Math.cos(since * 20); // little landing bounce
      }

      const fade = elapsed > FADE_FROM_MS ? Math.max(0, 1 - (elapsed - FADE_FROM_MS) / (TOTAL_MS - FADE_FROM_MS)) : 1;
      if (planeRef.current) {
        planeRef.current.style.transform = `translate3d(${pos.x}px, ${pos.y}px, 0) translate(-50%, -50%) rotate(${angle}deg) scale(${scale})`;
        planeRef.current.style.opacity = String(fade);
      }
      placeToast(target);

      // Landing burst (once)
      if (raw >= 1 && !landedAt) {
        landedAt = now;
        setArrived(true);
        for (let i = 0; i < 44; i++) {
          const a = (i / 44) * Math.PI * 2 + Math.random() * 0.3;
          const s = 1.6 + Math.random() * 3.4;
          particles.push({
            x: target.x, y: target.y, vx: Math.cos(a) * s, vy: Math.sin(a) * s - 0.6,
            r: 2.5 + Math.random() * 2.5, maxR: 5, alpha: 1,
            color: COLORS[i % COLORS.length], age: 0, life: 900 + Math.random() * 500, sparkle: true,
          });
        }
      }

      // Smoke + sparkles from the tail while flying
      if (raw < 0.97 && now - lastEmit > 14) {
        lastEmit = now;
        const rad = (angle * Math.PI) / 180;
        const tx = pos.x - Math.cos(rad) * 62;
        const ty = pos.y - Math.sin(rad) * 62;
        const ci = Math.floor((raw * 14) % COLORS.length);
        ribbon.push({ x: tx, y: ty, color: COLORS[ci], life: 1 });
        for (let i = 0; i < 3; i++) {
          const spread = (Math.random() - 0.5) * 0.9;
          particles.push({
            x: tx + (Math.random() - 0.5) * 8, y: ty + (Math.random() - 0.5) * 8,
            vx: -Math.cos(rad + spread) * (0.4 + Math.random()), vy: -Math.sin(rad + spread) * (0.4 + Math.random()) - 0.3,
            r: 12 + Math.random() * 8, maxR: 40 + Math.random() * 30, alpha: 0.55,
            color: COLORS[ci], age: 0, life: 1200 + Math.random() * 600, sparkle: false,
          });
        }
        if (Math.random() > 0.35) {
          particles.push({
            x: tx, y: ty, vx: (Math.random() - 0.5) * 2.6, vy: (Math.random() - 0.5) * 2.6,
            r: 2 + Math.random() * 2.6, maxR: 4, alpha: 0.95,
            color: COLORS[(ci + 2) % COLORS.length], age: 0, life: 800, sparkle: true,
          });
        }
      }

      ctx.clearRect(0, 0, w, h);

      // Landing ripple rings
      if (landedAt) {
        const k = (now - landedAt) / 900;
        if (k < 1) {
          for (let ring = 0; ring < 2; ring++) {
            const kk = Math.max(0, k - ring * 0.18);
            ctx.beginPath();
            ctx.arc(target.x, target.y, 20 + kk * 170, 0, Math.PI * 2);
            ctx.strokeStyle = `rgba(${COLORS[ring ? 1 : 0]}, ${(1 - kk) * 0.55})`;
            ctx.lineWidth = 3;
            ctx.stroke();
          }
        }
      }

      // Ribbon contrail
      for (let i = 1; i < ribbon.length; i++) {
        const a = ribbon[i - 1];
        const b = ribbon[i];
        b.life -= 0.011;
        if (b.life <= 0) continue;
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.strokeStyle = `rgba(${b.color}, ${b.life * 0.4})`;
        ctx.lineWidth = 9 * b.life;
        ctx.lineCap = 'round';
        ctx.stroke();
      }

      // Particles
      for (let i = particles.length - 1; i >= 0; i--) {
        const p = particles[i];
        p.age += dt;
        if (p.age >= p.life) { particles.splice(i, 1); continue; }
        const k = p.age / p.life;
        const step = dt / 16.6;
        p.x += p.vx * step;
        p.y += p.vy * step;
        if (p.sparkle) {
          p.vy += 0.03 * step;
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
          ctx.fillStyle = `rgba(${p.color}, ${Math.max(0, p.alpha * (1 - k))})`;
          ctx.fill();
        } else {
          const r = p.r + (p.maxR - p.r) * Math.sqrt(k);
          const a = Math.max(0, p.alpha * (1 - k) * (1 - k));
          const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, r);
          g.addColorStop(0, `rgba(${p.color}, ${a})`);
          g.addColorStop(0.55, `rgba(${p.color}, ${a * 0.45})`);
          g.addColorStop(1, `rgba(${p.color}, 0)`);
          ctx.beginPath();
          ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
          ctx.fillStyle = g;
          ctx.fill();
        }
      }

      if (elapsed < TOTAL_MS) raf = requestAnimationFrame(frame);
      else onDoneRef.current();
    };

    raf = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', resize);
    };
  }, [targetRef]);

  if (typeof document === 'undefined') return null;

  return (
    <>
      {/* 1. Smoke / sparkle canvas — its own fixed layer */}
      {createPortal(
        <canvas ref={canvasRef} aria-hidden="true" className="pointer-events-none fixed inset-0 z-[140]" />,
        document.body,
      )}

      {/* 2. Plane — its own fixed element, directly on <body> (outside any wrapper div) */}
      {createPortal(
        <div
          ref={planeRef}
          aria-hidden="true"
          className="pointer-events-none fixed left-0 top-0 z-[141] will-change-transform"
          style={{ opacity: 0, width: PLANE_SIZE, height: PLANE_SIZE }}
        >
          {/* soft glow under the plane */}
          <div
            className="absolute inset-3 rounded-full"
            style={{ background: 'radial-gradient(circle, rgba(99,102,241,0.35), rgba(99,102,241,0) 70%)', filter: 'blur(10px)' }}
          />
          <svg
            width={PLANE_SIZE}
            height={PLANE_SIZE}
            viewBox="0 0 120 120"
            fill="none"
            style={{ position: 'relative', filter: 'drop-shadow(0 18px 22px rgba(15,23,42,0.32))' }}
          >
            <defs>
              <linearGradient id="pl-top" x1="10" y1="20" x2="112" y2="60" gradientUnits="userSpaceOnUse">
                <stop offset="0" stopColor="#2dd4bf" />
                <stop offset="0.55" stopColor="#6366f1" />
                <stop offset="1" stopColor="#ec4899" />
              </linearGradient>
              <linearGradient id="pl-bottom" x1="10" y1="98" x2="112" y2="60" gradientUnits="userSpaceOnUse">
                <stop offset="0" stopColor="#0f766e" />
                <stop offset="1" stopColor="#4338ca" />
              </linearGradient>
              <linearGradient id="pl-keel" x1="36" y1="60" x2="40" y2="92" gradientUnits="userSpaceOnUse">
                <stop offset="0" stopColor="#312e81" />
                <stop offset="1" stopColor="#1e1b4b" />
              </linearGradient>
            </defs>
            {/* upper wing */}
            <path d="M114 60 L8 22 L46 60 Z" fill="url(#pl-top)" stroke="#fff" strokeWidth="2" strokeLinejoin="round" />
            {/* lower wing */}
            <path d="M114 60 L46 60 L8 98 Z" fill="url(#pl-bottom)" stroke="#fff" strokeWidth="2" strokeLinejoin="round" />
            {/* keel fold */}
            <path d="M46 60 L8 98 L38 88 Z" fill="url(#pl-keel)" stroke="#fff" strokeWidth="2" strokeLinejoin="round" />
            {/* highlight along upper wing edge */}
            <path d="M18 26 L100 56" stroke="#fff" strokeOpacity="0.55" strokeWidth="1.6" strokeLinecap="round" />
          </svg>
        </div>,
        document.body,
      )}

      {/* 3. Toast — its own fixed element, positioned just under the landing spot */}
      {createPortal(
        <div
          ref={toastRef}
          role="status"
          aria-live="polite"
          className={`fixed z-[142] flex -translate-x-1/2 items-center gap-3 rounded-2xl border border-teal-200 bg-white/95 px-5 py-3 shadow-2xl backdrop-blur transition-all duration-500 ${
            arrived ? 'scale-100 opacity-100' : 'pointer-events-none scale-90 opacity-0'
          }`}
          style={{ left: '50%', top: '60%' }}
        >
          <CheckCircle2 className="h-5 w-5 text-emerald-600" />
          <div className="text-left">
            <div className="text-sm font-semibold text-slate-900">Campaign Dispatched!</div>
            <div className="text-xs text-slate-600">
              {sentCount > 0 ? `${sentCount} email(s) sent successfully.` : 'Automation workflow completed cleanly.'}
            </div>
          </div>
          <button
            type="button"
            aria-label="Close celebration"
            onClick={() => onDoneRef.current()}
            className="ml-2 rounded-full p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-4 w-4" />
          </button>
        </div>,
        document.body,
      )}
    </>
  );
}