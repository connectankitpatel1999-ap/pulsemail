import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUpRight,
  Check,
  CheckCircle2,
  Eye,
  FileText,
  Home,
  Layers,
  Mail,
  Pause,
  Play,
  RefreshCw,
  Send,
  Sparkles,
  Users,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { NavTab } from '../components/Layout';
import { Modal } from '../components/Modal';
import { StatusBadge } from '../components/StatusBadge';
import { apiRequest } from '../lib/api';
import type { Campaign, HealthStatus, Template, User } from '../types';

interface HomePageProps {
  user: User;
  health: HealthStatus | null;
  onNavigate: (tab: NavTab) => void;
}

interface RankedTemplate {
  template: Template;
  campaignsServed: number;
  recipientsServed: number;
  recentCampaigns: Campaign[];
}

type DogPhase = 'serving' | 'free';

const MAX_DISPLAY_TEMPLATES = 5;
const SERVE_STEP_MS = 2400;
const BACKEND_POLL_MS = 10_000;
const IDLE_ROAM_TIMEOUT_MS = 30_000;

const CARD_THEMES = [
  {
    surface:
      'from-teal-50/90 via-emerald-50/75 to-white/90 border-teal-200/85 shadow-[inset_0_1px_0_rgba(255,255,255,0.95),0_14px_32px_rgba(20,184,166,0.14)]',
    bar: 'from-teal-400 via-emerald-400 to-cyan-500',
    sign: 'from-teal-500 to-emerald-500',
    pill: 'bg-teal-100/85 text-teal-900 border-teal-200/80',
    inner: 'border-teal-100/90 bg-white/85',
    iconColor: 'text-teal-600',
  },
  {
    surface:
      'from-cyan-50/90 via-sky-50/75 to-white/90 border-sky-200/85 shadow-[inset_0_1px_0_rgba(255,255,255,0.95),0_14px_32px_rgba(14,165,233,0.14)]',
    bar: 'from-cyan-400 via-sky-500 to-blue-500',
    sign: 'from-cyan-500 to-blue-600',
    pill: 'bg-sky-100/85 text-sky-900 border-sky-200/80',
    inner: 'border-sky-100/90 bg-white/85',
    iconColor: 'text-sky-600',
  },
  {
    surface:
      'from-indigo-50/90 via-violet-50/75 to-white/90 border-indigo-200/85 shadow-[inset_0_1px_0_rgba(255,255,255,0.95),0_14px_32px_rgba(99,102,241,0.14)]',
    bar: 'from-indigo-400 via-violet-500 to-purple-500',
    sign: 'from-indigo-500 to-violet-600',
    pill: 'bg-indigo-100/85 text-indigo-900 border-indigo-200/80',
    inner: 'border-indigo-100/90 bg-white/85',
    iconColor: 'text-indigo-600',
  },
  {
    surface:
      'from-amber-50/90 via-orange-50/75 to-white/90 border-amber-200/85 shadow-[inset_0_1px_0_rgba(255,255,255,0.95),0_14px_32px_rgba(245,158,11,0.14)]',
    bar: 'from-amber-400 via-orange-400 to-rose-400',
    sign: 'from-amber-500 to-orange-500',
    pill: 'bg-amber-100/85 text-amber-900 border-amber-200/80',
    inner: 'border-amber-100/90 bg-white/85',
    iconColor: 'text-amber-600',
  },
  {
    surface:
      'from-fuchsia-50/90 via-rose-50/75 to-white/90 border-fuchsia-200/85 shadow-[inset_0_1px_0_rgba(255,255,255,0.95),0_14px_32px_rgba(217,70,239,0.14)]',
    bar: 'from-fuchsia-400 via-pink-500 to-rose-500',
    sign: 'from-fuchsia-500 to-rose-500',
    pill: 'bg-fuchsia-100/85 text-fuchsia-900 border-fuchsia-200/80',
    inner: 'border-fuchsia-100/90 bg-white/85',
    iconColor: 'text-fuchsia-600',
  },
];

function getGreeting(): string {
  const hour = new Date().getHours();
  if (hour < 12) return 'Good morning';
  if (hour < 17) return 'Good afternoon';
  return 'Good evening';
}

function buildDataSignature(templates: Template[], campaigns: Campaign[]): string {
  const tplSig = [...templates]
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((t) => `${t.id}:${t.updatedAt}:${t.name}:${t.subject}`)
    .join('|');
  const campSig = [...campaigns]
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((c) => `${c.id}:${c.templateId}:${c.status}:${c.totalRecipients}`)
    .join('|');
  return `${tplSig}::${campSig}`;
}

// George the Labrador, recorded by Broadbeer and released into the public domain.
const BARK_RECORDING = 'https://upload.wikimedia.org/wikipedia/commons/4/4c/George_vuf_1996.ogg';

// Self-contained PCM WAV fallback for Safari / iOS WebKit, which do not play .ogg Vorbis.
function buildBarkWavFallback(): string {
  if (typeof btoa !== 'function') return '';
  const sampleRate = 8000;
  const numSamples = Math.floor(sampleRate * 0.24);
  const bytes = new Uint8Array(44 + numSamples);
  const view = new DataView(bytes.buffer);
  const writeAscii = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i += 1) {
      bytes[offset + i] = text.charCodeAt(i);
    }
  };
  writeAscii(0, 'RIFF');
  view.setUint32(4, 36 + numSamples, true);
  writeAscii(8, 'WAVE');
  writeAscii(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate, true);
  view.setUint16(32, 1, true);
  view.setUint16(34, 8, true);
  writeAscii(36, 'data');
  view.setUint32(40, numSamples, true);

  let phase = 0;
  for (let i = 0; i < numSamples; i += 1) {
    const progress = i / numSamples;
    const env = Math.sin(Math.PI * Math.min(1, progress / 0.18)) * Math.exp(-6.5 * progress);
    const freq = 310 - 160 * progress;
    phase += (2 * Math.PI * freq) / sampleRate;
    const wave = 0.65 * Math.sin(phase) + 0.35 * Math.sin(phase * 2.02);
    bytes[44 + i] = Math.max(0, Math.min(255, Math.round(128 + 90 * env * wave)));
  }

  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return `data:audio/wav;base64,${btoa(binary)}`;
}

const BARK_FALLBACK_WAV = buildBarkWavFallback();

interface DogPart {
  id: string;
  x: number;
  y: number;
  z: number;
  rx: number;
  ry: number;
  rz: number;
  fill: string;
}

const CAMERA_SLOPE = 0.42;
const CAMERA_HEIGHT = Math.sqrt(1 - CAMERA_SLOPE ** 2);
const FUR = '#f6ad32';
const CREAM = '#fff1c5';
const DARK = '#975019';
const DOG_PART_SLOTS = Array.from({ length: 20 }, (_, index) => index);

function WalkingDog({ barking, onBark }: { barking: boolean; onBark: () => void }) {
  const actorRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const ellipseRefs = useRef<(SVGEllipseElement | null)[]>([]);

  useEffect(() => {
    let angle = Math.random() * 2 * Math.PI;
    let gait = 0;
    let previous = performance.now();
    let frame = 0;

    const motionQuery =
      typeof window !== 'undefined' && typeof window.matchMedia === 'function'
        ? window.matchMedia('(prefers-reduced-motion: reduce)')
        : null;

    const shouldPause = () =>
      (typeof document !== 'undefined' && document.hidden) || Boolean(motionQuery?.matches);

    const drawFrame = () => {
      const width = window.innerWidth;
      const height = window.innerHeight;
      const radiusX = Math.max(1, width / 2 - 70);
      const radiusY = Math.max(1, height / 2 - 62);
      const x = width / 2 + radiusX * Math.cos(angle);
      const y = height / 2 + radiusY * Math.sin(angle);
      // Undo the camera's ground-plane foreshortening before computing yaw.
      const heading = Math.atan2((radiusY * Math.cos(angle)) / CAMERA_SLOPE, -radiusX * Math.sin(angle));

      const cos = Math.cos(heading);
      const sin = Math.sin(heading);
      const bob = 1.8 * Math.abs(Math.sin(gait));
      const parts: DogPart[] = [];
      const addPart = (id: string, px: number, py: number, pz: number, rx: number, ry: number, rz: number, fill: string) =>
        parts.push({ id, x: px, y: py, z: pz, rx, ry, rz, fill });

      addPart('tail-base', -36, 0, 36 + bob, 12, 5, 5, FUR);
      addPart('tail-tip', -45, 4 * Math.sin(gait), 43 + bob, 8, 4, 9, FUR);
      addPart('body', -6, 0, 29 + bob, 32, 14, 15, FUR);
      addPart('chest', 14, 0, 26 + bob, 14, 12, 13, CREAM);
      addPart('collar', 18, 0, 37 + bob, 8, 13, 11, '#14b8a6');
      addPart('head', 28, 0, 47 + bob, 18, 14, 17, FUR);
      addPart('muzzle', 43, 0, 42 + bob, 12, 10, 8, CREAM);
      addPart('nose', 52, 0, 44 + bob, 5, 6, 4, '#172033');

      for (const side of [-1, 1]) {
        addPart(`ear-${side}`, 20, side * 12, 44 + bob, 7, 5, 12, DARK);
        addPart(`eye-${side}`, 34, side * 12, 50 + bob, 3, 2.5, 3, '#172033');

        for (const end of [-1, 1]) {
          const stride = Math.sin(gait) * side * end;
          const lift = Math.max(0, stride) * 5;
          const hip = end > 0 ? 15 : -25;
          const foot = hip + 9 * stride;
          addPart(`leg-${side}-${end}`, (hip + foot) / 2, side * 9, 15 + lift / 2, 5, 5, 14, end > 0 ? FUR : '#de8a23');
          addPart(`paw-${side}-${end}`, foot + 2, side * 9, 4 + lift, 7, 5, 4, CREAM);
        }
      }

      // Project each ellipsoid into screen space and derive its exact drawn bounds.
      const shapes = parts
        .map(({ id, x: px, y: py, z: pz, rx, ry, rz, fill }) => {
          const groundDepth = px * sin + py * cos;
          const cx = px * cos - py * sin;
          const cy = groundDepth * CAMERA_SLOPE - pz * CAMERA_HEIGHT;
          const xx = (rx * cos) ** 2 + (ry * sin) ** 2;
          const yy = (rx * sin * CAMERA_SLOPE) ** 2 + (ry * cos * CAMERA_SLOPE) ** 2 + (rz * CAMERA_HEIGHT) ** 2;
          const xy = (rx ** 2 - ry ** 2) * cos * sin * CAMERA_SLOPE;
          const spread = Math.hypot(xx - yy, 2 * xy);
          return {
            id,
            fill,
            cx,
            cy,
            depth: groundDepth * CAMERA_HEIGHT + pz * CAMERA_SLOPE,
            rx: Math.sqrt((xx + yy + spread) / 2),
            ry: Math.sqrt((xx + yy - spread) / 2),
            rotation: (90 / Math.PI) * Math.atan2(2 * xy, xx - yy),
            halfWidth: Math.sqrt(xx),
            halfHeight: Math.sqrt(yy),
          };
        })
        .sort((a, b) => a.depth - b.depth);

      const left = Math.min(...shapes.map((shape) => shape.cx - shape.halfWidth));
      const top = Math.min(...shapes.map((shape) => shape.cy - shape.halfHeight));
      const svgWidth = Math.max(...shapes.map((shape) => shape.cx + shape.halfWidth)) - left;
      const svgHeight = Math.max(...shapes.map((shape) => shape.cy + shape.halfHeight)) - top;

      const actor = actorRef.current;
      const svg = svgRef.current;
      if (actor) {
        actor.style.transform = `translate3d(${x + left}px, ${y + top}px, 0)`;
      }
      if (svg) {
        svg.setAttribute('width', String(svgWidth));
        svg.setAttribute('height', String(svgHeight));
        svg.setAttribute('viewBox', `${left} ${top} ${svgWidth} ${svgHeight}`);
      }
      shapes.forEach((shape, index) => {
        const el = ellipseRefs.current[index];
        if (!el) return;
        el.setAttribute('cx', String(shape.cx));
        el.setAttribute('cy', String(shape.cy));
        el.setAttribute('rx', String(shape.rx));
        el.setAttribute('ry', String(shape.ry));
        el.setAttribute('fill', shape.fill);
        el.setAttribute('transform', `rotate(${shape.rotation} ${shape.cx} ${shape.cy})`);
      });
    };

    const walk = (now: number) => {
      if (shouldPause()) {
        frame = 0;
        return;
      }
      const dt = Math.min(0.05, Math.max(0, (now - previous) / 1000));
      previous = now;
      const width = window.innerWidth;
      const height = window.innerHeight;
      const radiusX = Math.max(1, width / 2 - 70);
      const radiusY = Math.max(1, height / 2 - 62);
      const dx = -radiusX * Math.sin(angle);
      const dy = radiusY * Math.cos(angle);
      const speed = 112;
      const angularStep = Math.min(2.4, speed / Math.hypot(dx, dy)) * dt;
      angle = (angle + angularStep) % (2 * Math.PI);
      gait = (gait + (Math.hypot(dx, dy) * angularStep) / 13) % (2 * Math.PI);

      drawFrame();
      frame = requestAnimationFrame(walk);
    };

    const syncPlayback = () => {
      if (shouldPause()) {
        if (frame) {
          cancelAnimationFrame(frame);
          frame = 0;
        }
        return;
      }
      if (!frame) {
        previous = performance.now();
        frame = requestAnimationFrame(walk);
      }
    };

    drawFrame();
    syncPlayback();

    document.addEventListener('visibilitychange', syncPlayback);
    if (motionQuery) {
      if (typeof motionQuery.addEventListener === 'function') {
        motionQuery.addEventListener('change', syncPlayback);
      } else if (typeof motionQuery.addListener === 'function') {
        motionQuery.addListener(syncPlayback);
      }
    }

    return () => {
      if (frame) cancelAnimationFrame(frame);
      document.removeEventListener('visibilitychange', syncPlayback);
      if (motionQuery) {
        if (typeof motionQuery.removeEventListener === 'function') {
          motionQuery.removeEventListener('change', syncPlayback);
        } else if (typeof motionQuery.removeListener === 'function') {
          motionQuery.removeListener(syncPlayback);
        }
      }
    };
  }, []);

  return (
    <div className="pointer-events-none fixed inset-0 z-50 overflow-hidden">
      <div ref={actorRef} className="absolute left-0 top-0 m-0 p-0">
        {barking && (
          <div role="status" className="dog-bark-bubble absolute bottom-full left-1/2 whitespace-nowrap rounded-2xl border border-amber-300 bg-white px-2.5 py-1 text-xs font-bold text-amber-900 shadow-md">
            Woof!
          </div>
        )}
        <button
          type="button"
          data-roam-actor
          onClick={onBark}
          aria-label="Make puppy bark"
          className="pointer-events-auto m-0 block cursor-pointer border-0 bg-transparent p-0 leading-none shadow-none"
        >
          <svg ref={svgRef} aria-hidden="true" className="block">
            {DOG_PART_SLOTS.map((index) => (
              <ellipse
                key={index}
                ref={(el) => {
                  ellipseRefs.current[index] = el;
                }}
              />
            ))}
          </svg>
        </button>
      </div>
    </div>
  );
}

export const HomePage: React.FC<HomePageProps> = ({ user, health, onNavigate }) => {
  const [templates, setTemplates] = useState<Template[]>([]);
  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedTemplate, setSelectedTemplate] = useState<RankedTemplate | null>(null);
  const [selectedCampaign, setSelectedCampaign] = useState<Campaign | null>(null);
  const [tilt, setTilt] = useState({ rx: -2, ry: 4 });
  const [paused, setPaused] = useState(false);
  const [phase, setPhase] = useState<DogPhase>('serving');
  const [servedCount, setServedCount] = useState(0);
  const [serveCycle, setServeCycle] = useState(0);
  const [screenOn, setScreenOn] = useState(() =>
    typeof document === 'undefined' ? true : document.visibilityState === 'visible'
  );
  const [isIdleRoaming, setIsIdleRoaming] = useState(false);
  const [barking, setBarking] = useState(false);
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [checkingBackend, setCheckingBackend] = useState(false);
  const signatureRef = useRef<string>('');
  const barkAudioRef = useRef<HTMLAudioElement>(null);
  const soundEnabledRef = useRef(true);
  const barkTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const triggerBark = useCallback(() => {
    setBarking(true);
    if (barkTimeoutRef.current) clearTimeout(barkTimeoutRef.current);
    barkTimeoutRef.current = setTimeout(() => setBarking(false), 900);
    const audio = barkAudioRef.current;
    if (audio && soundEnabledRef.current) {
      if (audio.readyState > 0) {
        audio.currentTime = 0;
      }
      void audio.play().catch(() => undefined);
    }
  }, []);

  useEffect(() => () => {
    if (barkTimeoutRef.current) clearTimeout(barkTimeoutRef.current);
  }, []);

  // Initial load of templates & campaigns
  useEffect(() => {
    let active = true;
    setLoading(true);

    Promise.allSettled([
      apiRequest<{ templates: Template[] }>('/api/templates'),
      apiRequest<{ campaigns: Campaign[] }>('/api/campaigns'),
    ])
      .then(([tplRes, campRes]) => {
        if (!active) return;
        const nextTemplates = tplRes.status === 'fulfilled' ? tplRes.value.templates : [];
        const nextCampaigns = campRes.status === 'fulfilled' ? campRes.value.campaigns : [];
        signatureRef.current = buildDataSignature(nextTemplates, nextCampaigns);
        setTemplates(nextTemplates);
        setCampaigns(nextCampaigns);
        const targetCount = Math.min(MAX_DISPLAY_TEMPLATES, nextTemplates.length);
        if (targetCount > 0) {
          setServedCount(1);
          setPhase('serving');
        } else {
          setServedCount(0);
          setPhase('free');
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, []);

  const rankedTemplates = useMemo<RankedTemplate[]>(() => {
    const usageByTemplate = new Map<string, Campaign[]>();
    for (const campaign of campaigns) {
      const list = usageByTemplate.get(campaign.templateId) ?? [];
      list.push(campaign);
      usageByTemplate.set(campaign.templateId, list);
    }

    const ranked: RankedTemplate[] = templates.map((template) => {
      const matchingCampaigns = (usageByTemplate.get(template.id) ?? []).sort(
        (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
      );
      const recipientsServed = matchingCampaigns.reduce(
        (sum, c) => sum + (c.totalRecipients || c.list?._count?.contacts || 0),
        0
      );
      return {
        template,
        campaignsServed: matchingCampaigns.length,
        recipientsServed,
        recentCampaigns: matchingCampaigns.slice(0, 5),
      };
    });

    ranked.sort((a, b) => {
      if (b.campaignsServed !== a.campaignsServed) {
        return b.campaignsServed - a.campaignsServed;
      }
      if (b.recipientsServed !== a.recipientsServed) {
        return b.recipientsServed - a.recipientsServed;
      }
      return new Date(b.template.updatedAt).getTime() - new Date(a.template.updatedAt).getTime();
    });

    return ranked;
  }, [templates, campaigns]);

  const topFive = useMemo(
    () => rankedTemplates.slice(0, MAX_DISPLAY_TEMPLATES),
    [rankedTemplates]
  );

  // Requirement 1: Serve 5 most used templates one-by-one, then STOP and become FREE
  useEffect(() => {
    if (loading || paused || phase !== 'serving') return;
    const targetCount = topFive.length;
    if (targetCount === 0 || servedCount >= targetCount) {
      setPhase('free');
      return;
    }

    const timer = setTimeout(() => {
      setServedCount((prev) => {
        const next = Math.min(targetCount, prev + 1);
        if (next >= targetCount) {
          setPhase('free');
        }
        return next;
      });
      setServeCycle((c) => c + 1);
    }, SERVE_STEP_MS);

    return () => clearTimeout(timer);
  }, [loading, paused, phase, servedCount, topFive.length]);

  // Requirement 1: When dog is FREE, poll backend for template/campaign updates; restart serving if updated
  const checkBackendForUpdates = useCallback(async () => {
    if (checkingBackend) return;
    setCheckingBackend(true);
    try {
      const [tplRes, campRes] = await Promise.all([
        apiRequest<{ templates: Template[] }>('/api/templates'),
        apiRequest<{ campaigns: Campaign[] }>('/api/campaigns'),
      ]);
      const nextSig = buildDataSignature(tplRes.templates, campRes.campaigns);
      if (nextSig !== signatureRef.current) {
        signatureRef.current = nextSig;
        setTemplates(tplRes.templates);
        setCampaigns(campRes.campaigns);
        setIsIdleRoaming(false);
        const nextCount = Math.min(MAX_DISPLAY_TEMPLATES, tplRes.templates.length);
        setServedCount(nextCount > 0 ? 1 : 0);
        setServeCycle((c) => c + 1);
        setPhase(nextCount > 0 ? 'serving' : 'free');
      }
    } catch {
      // Quietly retry on next poll interval
    } finally {
      setCheckingBackend(false);
    }
  }, [checkingBackend]);

  useEffect(() => {
    if (loading || phase !== 'free' || !screenOn) return;
    const interval = setInterval(() => {
      void checkBackendForUpdates();
    }, BACKEND_POLL_MS);
    return () => clearInterval(interval);
  }, [loading, phase, screenOn, checkBackendForUpdates]);

  // Screen visibility check (screen is on vs off/tab hidden)
  useEffect(() => {
    const onVisibility = () => {
      const visible = document.visibilityState === 'visible';
      setScreenOn(visible);
      if (!visible) {
        setIsIdleRoaming(false);
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, []);

  // Requirement 4: When dog is FREE + screen ON + no cursor movement for 30s -> run on screen & bark!
  useEffect(() => {
    if (paused || phase !== 'free' || !screenOn) {
      setIsIdleRoaming(false);
      return;
    }

    let idleTimer: ReturnType<typeof setTimeout>;

    const resetIdleTimer = (event: Event) => {

      if (event.target instanceof Element && event.target.closest('[data-roam-actor]')) {
        return;
      }
      setIsIdleRoaming(false);
      clearTimeout(idleTimer);
      idleTimer = setTimeout(() => {
        setIsIdleRoaming(true);
        triggerBark();
      }, IDLE_ROAM_TIMEOUT_MS);
    };

    // Start 30s countdown immediately once free
    idleTimer = setTimeout(() => {
      setIsIdleRoaming(true);
      triggerBark();
    }, IDLE_ROAM_TIMEOUT_MS);

    const events: Array<keyof WindowEventMap> = [
      'mousemove',
      'mousedown',
      'keydown',
      'touchstart',
      'wheel',
    ];
    events.forEach((evt) => window.addEventListener(evt, resetIdleTimer, { passive: true }));

    return () => {
      clearTimeout(idleTimer);
      events.forEach((evt) => window.removeEventListener(evt, resetIdleTimer));
    };
  }, [paused, phase, screenOn, triggerBark]);

  // 5 most recent campaigns for the Recent Campaigns section
  const recentFiveCampaigns = useMemo(() => {
    return [...campaigns]
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
      .slice(0, MAX_DISPLAY_TEMPLATES);
  }, [campaigns]);

  // Visible cards: strictly max 5 (FIFO order with newest served card at index 0)
  const visibleCards = useMemo(() => {
    const count = Math.min(servedCount, topFive.length, MAX_DISPLAY_TEMPLATES);
    const activeSlice = topFive.slice(0, count);
    return [...activeSlice].reverse();
  }, [topFive, servedCount]);

  const currentlyServing =
    phase === 'serving' && servedCount > 0 ? topFive[servedCount - 1] ?? null : null;
  const trimmedCount = Math.max(0, rankedTemplates.length - MAX_DISPLAY_TEMPLATES);
  const firstName = user.name.trim().split(/\s+/)[0] || user.name;
  const isActivelyServing = phase === 'serving' && !paused && topFive.length > 0;

  const handleModelMove = (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = (e.clientX - rect.left) / rect.width - 0.5;
    const y = (e.clientY - rect.top) / rect.height - 0.5;
    setTilt({
      rx: Number((-y * 10).toFixed(2)),
      ry: Number((x * 14).toFixed(2)),
    });
  };

  return (
    <div className="space-y-5">
      <audio ref={barkAudioRef} preload="auto">
        <source src={BARK_RECORDING} type="audio/ogg" />
        {BARK_FALLBACK_WAV && <source src={BARK_FALLBACK_WAV} type="audio/wav" />}
      </audio>
      {/* Compact Liquid Glass Hero + Full-Body Open Dog */}
      <section className="liquid-glass relative overflow-hidden rounded-3xl p-6 md:p-7">
        <div className="pointer-events-none absolute -left-20 -top-20 h-64 w-64 rounded-full bg-teal-300/35 blur-3xl" />
        <div className="pointer-events-none absolute -bottom-24 right-12 h-64 w-64 rounded-full bg-indigo-400/30 blur-3xl" />
        <div className="pointer-events-none absolute inset-x-10 top-0 h-px bg-gradient-to-r from-transparent via-white to-transparent" />

        <div className="relative grid items-center gap-6 lg:grid-cols-[1.05fr_0.95fr]">
          {/* Left Greeting & Controls */}
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-white/85 bg-white/80 px-3 py-1 text-xs font-semibold text-teal-800 shadow-sm backdrop-blur-md">
                <Home className="h-3.5 w-3.5 text-teal-600" />
                Home Workspace
              </span>
              <StatusBadge value={user.role} />
              {health && (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-white/85 bg-white/80 px-3 py-1 text-xs font-medium text-slate-700 shadow-sm backdrop-blur-md">
                  <CheckCircle2
                    className={`h-3.5 w-3.5 ${
                      health.status === 'ok' ? 'text-emerald-600' : 'text-amber-500'
                    }`}
                  />
                  {health.deliveryConfig.emailMode === 'sandbox' ? 'Sandbox Mode' : 'Live Delivery'}
                </span>
              )}
            </div>

            <div>
              <h1 className="text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl">
                {getGreeting()}, {firstName}
              </h1>
              <p className="mt-2 max-w-xl text-sm leading-relaxed text-slate-600">
                {phase === 'serving'
                  ? 'Your PulseMail puppy is serving your top 5 most-used templates into campaign slots below.'
                  : 'Top 5 templates served! Puppy is free & watching for backend template updates (idle 30s triggers zoomies!).'}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => onNavigate('automation')}
                className="inline-flex items-center gap-2 rounded-2xl bg-slate-900 px-5 py-2.5 text-sm font-semibold text-white shadow-lg shadow-teal-900/20"
              >
                <Sparkles className="h-4 w-4" />
                Automation Bot
              </button>
              <button
                type="button"
                onClick={() => onNavigate('templates')}
                className="inline-flex items-center gap-2 rounded-2xl bg-white px-4 py-2.5 text-xs font-semibold text-slate-700"
              >
                <FileText className="h-3.5 w-3.5 text-amber-600" />
                Open Templates
              </button>
              <button
                type="button"
                onClick={() => setPaused((v) => !v)}
                className="inline-flex items-center gap-1.5 rounded-2xl bg-white px-3.5 py-2.5 text-xs font-semibold text-teal-800"
              >
                {paused ? <Play className="h-3.5 w-3.5" /> : <Pause className="h-3.5 w-3.5" />}
                {paused ? 'Resume' : 'Pause'}
              </button>
              <button
                type="button"
                onClick={() => {
                  const next = !soundEnabledRef.current;
                  soundEnabledRef.current = next;
                  setSoundEnabled(next);
                  if (next) triggerBark();
                  else barkAudioRef.current?.pause();
                }}
                aria-pressed={soundEnabled}
                title={soundEnabled ? 'Dog bark sound on' : 'Dog bark muted'}
                className="inline-flex items-center gap-1.5 rounded-2xl bg-white px-3 py-2.5 text-xs font-semibold text-indigo-800"
              >
                {soundEnabled ? <Volume2 className="h-3.5 w-3.5" /> : <VolumeX className="h-3.5 w-3.5" />}
                {soundEnabled ? 'Bark ON' : 'Muted'}
              </button>
              {phase === 'free' && !paused && !isIdleRoaming && (
                <button
                  type="button"
                  data-roam-actor
                  onClick={() => {

                    setIsIdleRoaming(true);
                    triggerBark();
                  }}
                  className="inline-flex items-center gap-1.5 rounded-2xl bg-white px-3 py-2.5 text-xs font-semibold text-amber-800"
                >
                  🐾 Roam Now
                </button>
              )}
            </div>
          </div>

          {/* Right Open-Space Full-Body Dog (NO dark box) */}
          <div
            onMouseMove={handleModelMove}
            onMouseLeave={() => setTilt({ rx: -2, ry: 4 })}
            style={{ perspective: '1000px' }}
            className="relative flex min-h-[260px] flex-col items-center justify-center"
          >
            {isIdleRoaming ? (
              <div className="liquid-glass flex flex-col items-center gap-2 rounded-3xl px-6 py-5 text-center">
                <span className="text-2xl">🐾</span>
                <p className="text-xs font-semibold text-teal-900">
                  Puppy is running around the screen!
                </p>
                <p className="text-[11px] text-slate-500">
                  Move cursor to call it back
                </p>
              </div>
            ) : (
              <div
                style={{
                  transform: `rotateX(${tilt.rx}deg) rotateY(${tilt.ry}deg)`,
                  transformStyle: 'preserve-3d',
                  transition: 'transform 180ms ease-out',
                }}
                className="relative flex flex-col items-center"
              >
                <div
                  onClick={() => {

                    triggerBark();
                  }}
                  title="Click puppy to bark!"
                  className={`${
                    !paused ? 'dog-body' : ''
                  } relative cursor-pointer select-none`}
                >
                  {/* Bark Bubble */}
                  {barking && (
                    <div className="dog-bark-bubble absolute -right-6 -top-2 z-30 rounded-2xl rounded-bl-sm border border-amber-300 bg-white/95 px-3 py-1 text-xs font-bold text-amber-900 shadow-lg">
                      Woof!
                    </div>
                  )}

                  <svg
                    viewBox="0 0 260 220"
                    className="h-56 w-64 drop-shadow-[0_18px_28px_rgba(30,58,95,0.18)]"
                    aria-label="PulseMail Animated Dog Mascot"
                  >
                    <defs>
                      <linearGradient id="dogFurMain" x1="0%" y1="0%" x2="100%" y2="100%">
                        <stop offset="0%" stopColor="#fde68a" />
                        <stop offset="55%" stopColor="#f59e0b" />
                        <stop offset="100%" stopColor="#d97706" />
                      </linearGradient>
                      <linearGradient id="dogFurEar" x1="0%" y1="0%" x2="0%" y2="100%">
                        <stop offset="0%" stopColor="#b45309" />
                        <stop offset="100%" stopColor="#78350f" />
                      </linearGradient>
                      <linearGradient id="dogBelly" x1="0%" y1="0%" x2="0%" y2="100%">
                        <stop offset="0%" stopColor="#ffffff" />
                        <stop offset="100%" stopColor="#fef3c7" />
                      </linearGradient>
                      <linearGradient id="dogCollar" x1="0%" y1="0%" x2="100%" y2="0%">
                        <stop offset="0%" stopColor="#14b8a6" />
                        <stop offset="100%" stopColor="#4f46e5" />
                      </linearGradient>
                      <radialGradient id="dogGroundShadow" cx="50%" cy="50%" r="50%">
                        <stop offset="0%" stopColor="#0f766e" stopOpacity="0.22" />
                        <stop offset="100%" stopColor="#0f766e" stopOpacity="0" />
                      </radialGradient>
                    </defs>

                    <ellipse cx="130" cy="204" rx="68" ry="11" fill="url(#dogGroundShadow)" />

                    {/* Wagging Tail */}
                    <path
                      d="M168 156 Q204 134 198 106"
                      fill="none"
                      stroke="url(#dogFurMain)"
                      strokeWidth="15"
                      strokeLinecap="round"
                      className={!paused ? 'dog-tail' : ''}
                    />

                    {/* Hind Legs & Paws */}
                    <ellipse cx="92" cy="186" rx="18" ry="12" fill="url(#dogFurMain)" />
                    <ellipse cx="168" cy="186" rx="18" ry="12" fill="url(#dogFurMain)" />
                    <ellipse cx="88" cy="193" rx="14" ry="8" fill="url(#dogBelly)" />
                    <ellipse cx="172" cy="193" rx="14" ry="8" fill="url(#dogBelly)" />

                    {/* Torso */}
                    <path
                      d="M86 116 C82 152, 86 186, 130 186 C174 186, 178 152, 174 116 Z"
                      fill="url(#dogFurMain)"
                    />
                    <ellipse cx="130" cy="150" rx="26" ry="30" fill="url(#dogBelly)" />

                    {/* PulseMail Collar */}
                    <rect x="96" y="108" width="68" height="12" rx="6" fill="url(#dogCollar)" />
                    <circle cx="130" cy="124" r="7.5" fill="#2dd4bf" stroke="#ffffff" strokeWidth="1.5" />

                    {/* Ears */}
                    <g className={!paused ? 'dog-ear-left' : ''}>
                      <path
                        d="M90 54 C64 60, 56 96, 74 108 C88 114, 96 92, 96 72 Z"
                        fill="url(#dogFurEar)"
                      />
                    </g>
                    <g className={!paused ? 'dog-ear-right' : ''}>
                      <path
                        d="M170 54 C196 60, 204 96, 186 108 C172 114, 164 92, 164 72 Z"
                        fill="url(#dogFurEar)"
                      />
                    </g>

                    {/* Head */}
                    <ellipse cx="130" cy="72" rx="46" ry="40" fill="url(#dogFurMain)" />
                    <ellipse cx="130" cy="84" rx="30" ry="22" fill="url(#dogBelly)" />

                    {/* Eyes */}
                    <g className={!paused ? 'dog-eyes' : ''}>
                      <circle cx="111" cy="64" r="7" fill="#0f172a" />
                      <circle cx="149" cy="64" r="7" fill="#0f172a" />
                      <circle cx="109" cy="61.5" r="2.4" fill="#ffffff" />
                      <circle cx="147" cy="61.5" r="2.4" fill="#ffffff" />
                      <circle cx="113" cy="66" r="1.1" fill="#99f6e4" />
                      <circle cx="151" cy="66" r="1.1" fill="#99f6e4" />
                    </g>

                    <path d="M103 52 Q111 48 118 52" fill="none" stroke="#92400e" strokeWidth="2.5" strokeLinecap="round" />
                    <path d="M142 52 Q150 48 157 52" fill="none" stroke="#92400e" strokeWidth="2.5" strokeLinecap="round" />

                    {/* Nose & Happy Tongue */}
                    <ellipse cx="130" cy="79" rx="9" ry="6.5" fill="#0f172a" />
                    <ellipse cx="128" cy="77.5" rx="3" ry="1.6" fill="#94a3b8" opacity="0.65" />
                    <path
                      d="M120 88 Q125 94 130 89 Q135 94 140 88"
                      fill="none"
                      stroke="#78350f"
                      strokeWidth="2.4"
                      strokeLinecap="round"
                    />
                    <path d="M126 91 Q130 100 134 91 Z" fill="#fb7185" />

                    {/* Front Arms & Paws (only animate serving motion when actively serving!) */}
                    <g className={isActivelyServing ? 'dog-paws' : ''}>
                      <path d="M98 124 Q88 152 106 168" fill="none" stroke="url(#dogFurMain)" strokeWidth="15" strokeLinecap="round" />
                      <path d="M162 124 Q172 152 154 168" fill="none" stroke="url(#dogFurMain)" strokeWidth="15" strokeLinecap="round" />
                      <ellipse cx="108" cy="170" rx="12" ry="8.5" fill="url(#dogBelly)" stroke="#f59e0b" strokeWidth="1.2" />
                      <ellipse cx="152" cy="170" rx="12" ry="8.5" fill="url(#dogBelly)" stroke="#f59e0b" strokeWidth="1.2" />
                    </g>
                  </svg>

                  {/* Dropping Card only animates while Dog is Serving top 5 */}
                  {isActivelyServing && currentlyServing && (
                    <div className="dog-drop-card pointer-events-none absolute left-1/2 top-[148px] z-20 flex w-32 items-center gap-1.5 rounded-xl border border-white bg-white/95 px-2.5 py-1.5 shadow-[0_10px_28px_rgba(20,184,166,0.38)] backdrop-blur-md">
                      <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-gradient-to-br from-teal-500 to-indigo-600 text-white">
                        <Mail className="h-3 w-3" />
                      </span>
                      <span className="truncate text-[10px] font-bold text-slate-900">
                        {currentlyServing.template.name}
                      </span>
                    </div>
                  )}
                </div>

                {/* Live Dog State Badge */}
                <div className="mt-1 inline-flex items-center gap-1.5 rounded-full border border-white/80 bg-white/75 px-3 py-1 text-[11px] font-medium text-teal-900 shadow-sm backdrop-blur-md">
                  {isActivelyServing ? (
                    <>
                      <ArrowDown className="h-3 w-3 animate-bounce text-teal-700" />
                      <span className="max-w-[220px] truncate">
                        Serving ({servedCount}/{topFive.length}): {currentlyServing?.template.name}
                      </span>
                    </>
                  ) : (
                    <>
                      <RefreshCw
                        className={`h-3 w-3 text-indigo-600 ${checkingBackend ? 'animate-spin' : ''}`}
                      />
                      <span>
                        Free · {topFive.length}/5 served · Watching updates
                      </span>
                    </>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      </section>

      {/* Colourful Liquid Glass Showcase Div (Strictly Max 5 — Auto-Remove Extra) */}
      <section className="liquid-glass relative overflow-hidden rounded-3xl p-5 md:p-6">
        <div className="pointer-events-none absolute inset-x-12 top-0 h-px bg-gradient-to-r from-transparent via-white to-transparent" />

        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-2xl bg-gradient-to-br from-teal-500 via-cyan-600 to-indigo-600 text-white shadow-sm">
              <Layers className="h-4 w-4" />
            </span>
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                Most Used Templates Serving Campaigns
              </h2>
              <p className="text-xs text-slate-500">
                Top 5 colourful liquid-glass template cards · extra slots auto-remove after 5
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded-full border border-teal-200/80 bg-teal-50/85 px-2.5 py-1 text-[11px] font-semibold text-teal-800">
              Showing {visibleCards.length}/{MAX_DISPLAY_TEMPLATES}
              {trimmedCount > 0 ? ` · ${trimmedCount} auto-removed` : ' · Auto-cap 5'}
            </span>
            <button
              type="button"
              onClick={() => void checkBackendForUpdates()}
              disabled={checkingBackend}
              className="inline-flex items-center gap-1 rounded-xl bg-white px-3 py-1.5 text-xs font-semibold text-teal-800"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${checkingBackend ? 'animate-spin' : ''}`} />
              Check updates
            </button>
            <button
              type="button"
              onClick={() => onNavigate('templates')}
              className="inline-flex items-center gap-1 rounded-xl bg-white px-3 py-1.5 text-xs font-semibold text-slate-700"
            >
              All templates
              <ArrowUpRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {visibleCards.length === 0 ? (
          <div className="rounded-2xl border border-white/80 bg-white/60 p-8 text-center text-sm text-slate-600 backdrop-blur-md">
            {loading
              ? 'Loading your most used templates...'
              : 'No templates yet. Create your first template to start serving campaigns.'}
          </div>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
            {visibleCards.map((item, idx) => {
              const latestCampaign = item.recentCampaigns[0];
              const theme = CARD_THEMES[idx % CARD_THEMES.length];
              const isJustServed = idx === 0;

              return (
                <button
                  key={`${item.template.id}-${isJustServed ? serveCycle : 'card'}`}
                  type="button"
                  onClick={() => setSelectedTemplate(item)}
                  className={`${
                    isJustServed ? 'slot-enter' : ''
                  } group relative flex flex-col justify-between overflow-hidden rounded-2xl border bg-gradient-to-br ${
                    theme.surface
                  } text-left backdrop-blur-2xl transition duration-200 hover:-translate-y-1.5`}
                >
                  {/* Colourful Liquid Top Accent Bar */}
                  <div className={`h-2 w-full bg-gradient-to-r ${theme.bar}`} />

                  <div className="flex flex-1 flex-col justify-between p-4">
                    <div>
                      <div className="flex items-center justify-between gap-2">
                        {/* Requirement 3: Medium-sized Checkmark Sign replacing "SERVED NOW" text */}
                        {isJustServed ? (
                          <span
                            aria-label="Served"
                            title="Served by PulseMail Dog"
                            className={`inline-flex h-8 w-8 items-center justify-center rounded-xl bg-gradient-to-br ${theme.sign} text-white shadow-md`}
                          >
                            <Check className="h-4 w-4 stroke-[3]" />
                          </span>
                        ) : (
                          <span
                            className={`inline-flex h-7 items-center rounded-full border px-2.5 text-[11px] font-bold ${theme.pill}`}
                          >
                            #{idx + 1}
                          </span>
                        )}

                        <span
                          className={`rounded-full border px-2.5 py-0.5 text-[10px] font-semibold ${theme.pill}`}
                        >
                          {item.campaignsServed}{' '}
                          {item.campaignsServed === 1 ? 'camp' : 'camps'}
                        </span>
                      </div>

                      {/* Colourful Inner Template Card Preview */}
                      <div
                        className={`mt-3 rounded-xl border p-3 shadow-sm backdrop-blur-md ${theme.inner}`}
                      >
                        <div className="mb-1.5 flex items-center gap-1.5">
                          <span className={`h-2 w-2 rounded-full bg-gradient-to-r ${theme.bar}`} />
                          <span className="truncate text-[10px] font-bold tracking-wider text-slate-400">
                            TEMPLATE
                          </span>
                        </div>
                        <h3 className="line-clamp-1 text-xs font-bold text-slate-900 group-hover:text-teal-800">
                          {item.template.name}
                        </h3>
                        <p className="mt-1 line-clamp-2 text-[11px] leading-snug text-slate-600">
                          {item.template.subject}
                        </p>
                      </div>
                    </div>

                    <div className="mt-3 space-y-1.5 border-t border-white/80 pt-2.5 text-[11px]">
                      <div className="flex items-center gap-1.5 truncate font-medium text-slate-700">
                        <Send className={`h-3 w-3 shrink-0 ${theme.iconColor}`} />
                        <span className="truncate">
                          {latestCampaign ? latestCampaign.name : 'Ready to serve'}
                        </span>
                      </div>
                      <div className="flex items-center justify-between">
                        <span className="inline-flex items-center gap-1 text-slate-600">
                          <Users className={`h-3 w-3 ${theme.iconColor}`} />
                          {item.recipientsServed.toLocaleString()}
                        </span>
                        <span className={`inline-flex items-center gap-1 font-bold ${theme.iconColor}`}>
                          <Eye className="h-3 w-3" />
                          Preview
                        </span>
                      </div>
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </section>

      {/* Recent Campaigns (5 Most Recent) placed below without rearranging existing sections */}
      <section className="liquid-glass relative overflow-hidden rounded-3xl p-5 md:p-6">
        <div className="pointer-events-none absolute inset-x-12 top-0 h-px bg-gradient-to-r from-transparent via-white to-transparent" />

        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-2xl bg-gradient-to-br from-indigo-500 via-violet-600 to-purple-600 text-white shadow-sm">
              <Send className="h-4 w-4" />
            </span>
            <div>
              <h2 className="text-base font-semibold text-slate-900">Recent Campaigns</h2>
              <p className="text-xs text-slate-500">Five most recent campaigns in your workspace</p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => onNavigate('campaigns')}
            className="inline-flex items-center gap-1 rounded-xl bg-white px-3 py-1.5 text-xs font-semibold text-slate-700"
          >
            All campaigns
            <ArrowUpRight className="h-3.5 w-3.5" />
          </button>
        </div>

        {recentFiveCampaigns.length === 0 ? (
          <div className="rounded-2xl border border-white/80 bg-white/60 p-6 text-center text-sm text-slate-600 backdrop-blur-md">
            {loading ? 'Loading recent campaigns...' : 'No campaigns created yet.'}
          </div>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
            {recentFiveCampaigns.map((campaign, idx) => {
              const theme = CARD_THEMES[(idx + 2) % CARD_THEMES.length];
              const recipients = campaign.totalRecipients || campaign.list?._count?.contacts || 0;
              return (
                <button
                  key={campaign.id}
                  type="button"
                  onClick={() => setSelectedCampaign(campaign)}
                  className={`group flex flex-col justify-between overflow-hidden rounded-2xl border bg-gradient-to-br ${theme.surface} text-left backdrop-blur-2xl transition duration-200 hover:-translate-y-1`}
                >
                  <div className={`h-1.5 w-full bg-gradient-to-r ${theme.bar}`} />
                  <div className="flex flex-1 flex-col justify-between p-4">
                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <StatusBadge value={campaign.status} />
                        <span className="text-[10px] text-slate-500">
                          {new Date(campaign.createdAt).toLocaleDateString()}
                        </span>
                      </div>
                      <h3 className="mt-2.5 line-clamp-1 text-xs font-bold text-slate-900 group-hover:text-teal-800">
                        {campaign.name}
                      </h3>
                      <p className="mt-1 line-clamp-1 text-[11px] text-slate-600">
                        {campaign.template?.name || 'Custom template'}
                      </p>
                    </div>
                    <div className="mt-3 flex items-center justify-between border-t border-white/80 pt-2.5 text-[11px]">
                      <span className="inline-flex items-center gap-1 text-slate-600">
                        <Users className={`h-3 w-3 ${theme.iconColor}`} />
                        {recipients.toLocaleString()}
                      </span>
                      <span className={`inline-flex items-center gap-1 font-bold ${theme.iconColor}`}>
                        <Eye className="h-3 w-3" />
                        Inspect
                      </span>
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </section>

      {isIdleRoaming && phase === 'free' && screenOn && !paused && (
        <WalkingDog barking={barking} onBark={triggerBark} />
      )}

      {/* Campaign Detail Modal */}
      {selectedCampaign && (
        <Modal
          wide
          title={`Campaign: ${selectedCampaign.name}`}
          onClose={() => setSelectedCampaign(null)}
        >
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200/80 bg-slate-50/80 p-4">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <StatusBadge value={selectedCampaign.status} />
                  <span className="text-xs text-slate-500">
                    Created {new Date(selectedCampaign.createdAt).toLocaleString()}
                  </span>
                </div>
                <p className="text-sm font-semibold text-slate-900">
                  Subject:{' '}
                  {selectedCampaign.subjectOverride ||
                    selectedCampaign.template?.subject ||
                    'No subject'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setSelectedCampaign(null);
                  onNavigate('campaigns');
                }}
                className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#146c70] to-[#4c438b] px-3.5 py-2 text-xs font-semibold text-white shadow-sm"
              >
                Open in Campaigns
                <ArrowUpRight className="h-3.5 w-3.5" />
              </button>
            </div>

            <div className="grid gap-3 sm:grid-cols-3">
              <div className="rounded-xl border border-slate-200/70 bg-white p-3.5">
                <p className="text-[11px] font-medium text-slate-500">Template</p>
                <p className="mt-1 truncate text-sm font-semibold text-slate-900">
                  {selectedCampaign.template?.name || 'Custom'}
                </p>
              </div>
              <div className="rounded-xl border border-slate-200/70 bg-white p-3.5">
                <p className="text-[11px] font-medium text-slate-500">Audience List</p>
                <p className="mt-1 truncate text-sm font-semibold text-slate-900">
                  {selectedCampaign.list?.name || 'Audience'}
                </p>
              </div>
              <div className="rounded-xl border border-slate-200/70 bg-white p-3.5">
                <p className="text-[11px] font-medium text-slate-500">Recipients / Suppressed</p>
                <p className="mt-1 text-sm font-semibold text-slate-900">
                  {selectedCampaign.totalRecipients} total · {selectedCampaign.suppressedCount}{' '}
                  suppressed
                </p>
              </div>
            </div>
          </div>
        </Modal>
      )}

      {/* Template Preview Modal */}
      {selectedTemplate && (
        <Modal
          wide
          title={`Template: ${selectedTemplate.template.name}`}
          onClose={() => setSelectedTemplate(null)}
        >
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200/80 bg-slate-50/80 p-4">
              <div className="min-w-0 space-y-1">
                <p className="truncate text-sm font-semibold text-slate-900">
                  Subject: {selectedTemplate.template.subject}
                </p>
                <p className="text-xs text-slate-500">
                  Served in {selectedTemplate.campaignsServed} campaign(s) ·{' '}
                  {selectedTemplate.recipientsServed.toLocaleString()} total recipients
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setSelectedTemplate(null);
                    onNavigate('automation');
                  }}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#146c70] to-[#4c438b] px-3.5 py-2 text-xs font-semibold text-white shadow-sm"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  Use in Automation Bot
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedTemplate(null);
                    onNavigate('templates');
                  }}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700"
                >
                  Open in Studio
                  <ArrowUpRight className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            {selectedTemplate.recentCampaigns.length > 0 && (
              <div className="rounded-xl border border-slate-200/70 bg-white p-3.5">
                <p className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  Campaigns Served by This Template
                </p>
                <div className="flex flex-wrap gap-2">
                  {selectedTemplate.recentCampaigns.map((camp) => (
                    <span
                      key={camp.id}
                      className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs text-slate-700"
                    >
                      <span className="font-medium">{camp.name}</span>
                      <StatusBadge value={camp.status} />
                    </span>
                  ))}
                </div>
              </div>
            )}

            <iframe
              title={`Preview of ${selectedTemplate.template.name}`}
              srcDoc={selectedTemplate.template.htmlBody}
              sandbox=""
              className="h-72 w-full rounded-xl border border-slate-200 bg-white"
            />
          </div>
        </Modal>
      )}
    </div>
  );
};
