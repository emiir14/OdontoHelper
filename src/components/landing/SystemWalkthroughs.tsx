import React, { useEffect, useState } from 'react';
import {
  Calendar,
  Check,
  CheckCircle2,
  FileText,
  Lock,
  Mic,
  Pause,
  Play,
  Search,
  Share2,
  Sparkles,
  Square,
} from 'lucide-react';

const WAVE_BARS = [26, 54, 82, 46, 92, 68, 36, 76, 96, 58, 44, 84, 62, 38, 78, 50];

/**
 * Crisp anatomical-style SVG tooth icon used in the interactive FDI dental chart
 * and the walkthrough preview so dental pieces read clearly instead of plain boxes.
 */
const ToothSilhouette: React.FC<{
  fdi: string;
  active?: boolean;
  tone?: 'teal' | 'amber' | 'sky' | 'neutral';
}> = ({ fdi, active = false, tone = 'neutral' }) => {
  const isAnterior = ['11', '12', '21', '22', '31', '32', '41', '42'].includes(fdi);
  const strokeClass = active
    ? tone === 'amber'
      ? 'text-amber-600 dark:text-amber-300'
      : tone === 'sky'
      ? 'text-sky-600 dark:text-sky-300'
      : 'text-white dark:text-white'
    : 'text-slate-400 dark:text-slate-500';

  if (isAnterior) {
    return (
      <svg className={`w-6 h-7 mx-auto ${strokeClass}`} viewBox="0 0 28 32" fill="none" aria-hidden="true">
        <path
          d="M8 6.5C8 4.6 10.6 3.5 14 3.5C17.4 3.5 20 4.6 20 6.5C20 11 18.8 14.2 17.7 17.5C16.7 20.6 15.8 25.5 14 28.5C12.2 25.5 11.3 20.6 10.3 17.5C9.2 14.2 8 11 8 6.5Z"
          fill="currentColor"
          fillOpacity={active ? '0.24' : '0.08'}
          stroke="currentColor"
          strokeWidth="1.6"
          strokeLinejoin="round"
        />
      </svg>
    );
  }

  return (
    <svg className={`w-7 h-7 mx-auto ${strokeClass}`} viewBox="0 0 32 32" fill="none" aria-hidden="true">
      <path
        d="M6.5 9.5C6.5 6.2 9.4 4.5 12.6 5.2C14.1 5.5 15 6 16 6C17 6 17.9 5.5 19.4 5.2C22.6 4.5 25.5 6.2 25.5 9.5C25.5 13.8 23.6 17 22.3 22.6C21.7 25.5 20.4 27.2 19 27.2C17.6 27.2 17 24.4 16 22.2C15 24.4 14.4 27.2 13 27.2C11.6 27.2 10.3 25.5 9.7 22.6C8.4 17 6.5 13.8 6.5 9.5Z"
        fill="currentColor"
        fillOpacity={active ? '0.24' : '0.08'}
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinejoin="round"
      />
      <path
        d="M11.5 10.2C13 11.1 19 11.1 20.5 10.2"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
        opacity="0.7"
      />
    </svg>
  );
};

// 192 ticks * 50ms = 9.6s smooth 20fps loop (estrictamente <= 10 segundos, altura fija sin saltos)
const HERO_TOTAL_TICKS = 192;
const HERO_TICK_MS = 50;

const HERO_DICTATION_LINES = [
  'Paciente Lucía Méndez, pieza 36 con pulpitis irreversible.',
  'Aislamiento absoluto, conductometría 3 conductos, Ca(OH)₂.',
  'Agendar próximo control el jueves 26 a las 10:30 horas.',
];

const HERO_DICTATION_WORDS = HERO_DICTATION_LINES.join(' ').split(' ');

const HERO_STAGE_META = [
  { id: 0 as const, startTick: 0, label: 'Grabar', timeRange: '0–1.8s' },
  { id: 1 as const, startTick: 36, label: 'Dictado', timeRange: '1.8–4.8s' },
  { id: 2 as const, startTick: 96, label: 'Ficha', timeRange: '4.8–7.4s' },
  { id: 3 as const, startTick: 148, label: 'Agenda', timeRange: '7.4–9.6s' },
];

const CLINICAL_CHECKLIST_ITEMS = [
  { label: 'Consentimiento informado registrado', triggerTick: 112 },
  { label: 'Pieza 36 marcada en Odontograma FDI', triggerTick: 120 },
  { label: 'Próximo turno detectado: Jue 26 · 10:30', triggerTick: 128 },
];

/**
 * Fixed-height, zero-layout-shift kinetic product animation inspired by voice-hero.mp4
 * and strictly faithful to OdontoHelper's real sidebar, recording, clinical note & agenda UI.
 */
export const HeroMultiDeviceShowcase: React.FC = () => {
  const [tick, setTick] = useState(0);
  const [isPlaying, setIsPlaying] = useState(true);
  const [reducedMotion, setReducedMotion] = useState(false);

  useEffect(() => {
    if (
      typeof window !== 'undefined' &&
      window.matchMedia &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    ) {
      setReducedMotion(true);
      setTick(124);
      return;
    }
    if (!isPlaying) return;

    const id = window.setInterval(() => {
      setTick((t) => (t + 1) % HERO_TOTAL_TICKS);
    }, HERO_TICK_MS);
    return () => window.clearInterval(id);
  }, [isPlaying]);

  const effectiveTick = reducedMotion ? 132 : tick;
  const stage: 0 | 1 | 2 | 3 =
    effectiveTick < 36 ? 0 : effectiveTick < 96 ? 1 : effectiveTick < 148 ? 2 : 3;

  // Stage-specific smooth sub-progress (0 -> 1)
  const stage0Progress = Math.min(1, effectiveTick / 36);
  const stage1Progress = Math.max(0, Math.min(1, (effectiveTick - 36) / 60));
  const isCursorPressingMic = effectiveTick >= 22 && effectiveTick < 36;
  const isCursorClickingAgenda = effectiveTick >= 136 && effectiveTick < 148;
  const isSkeletonMorphing = stage === 2 && effectiveTick < 108;

  const visibleWordCount =
    stage === 1
      ? Math.max(2, Math.min(HERO_DICTATION_WORDS.length, Math.ceil(stage1Progress * HERO_DICTATION_WORDS.length)))
      : HERO_DICTATION_WORDS.length;

  const elapsedSecStr = ((effectiveTick * HERO_TICK_MS) / 1000).toFixed(1);
  const loopProgress = (effectiveTick + 1) / HERO_TOTAL_TICKS;

  const sidebarNav: Array<{
    id: string;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    active: boolean;
  }> = [
    { id: 'patients', label: 'Pacientes', icon: Search, active: false },
    { id: 'record', label: 'Grabar', icon: Mic, active: stage === 0 || stage === 1 },
    { id: 'note', label: 'Historia', icon: FileText, active: stage === 2 },
    { id: 'agenda', label: 'Agenda', icon: Calendar, active: stage === 3 },
  ];

  const getStagePanelClass = (targetStage: 0 | 1 | 2 | 3) =>
    `absolute inset-4 flex flex-col justify-between transition-all duration-300 ease-out ${
      stage === targetStage
        ? 'opacity-100 translate-y-0 pointer-events-auto'
        : 'opacity-0 translate-y-2 pointer-events-none'
    }`;

  return (
    <div className="relative mx-auto w-full max-w-[600px] select-none">
      <div
        aria-hidden="true"
        className="absolute -inset-3 rounded-[32px] bg-gradient-to-br from-teal-500/12 via-cyan-500/5 to-slate-200/20 dark:from-teal-500/15 dark:via-cyan-500/10 dark:to-transparent pointer-events-none"
      />

      {/* Real OdontoHelper Browser Frame (Strict Fixed Height — Zero Reflow) */}
      <div className="relative rounded-3xl bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 shadow-xl overflow-hidden">
        {/* Top Window Chrome (Fixed 48px) */}
        <div className="h-12 px-4 bg-[#F6FAFA] dark:bg-slate-950 border-b border-slate-200/80 dark:border-slate-800 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-6 h-6 rounded-lg bg-teal-600 text-white flex items-center justify-center shrink-0">
              <svg className="w-3.5 h-3.5" viewBox="0 0 32 32" fill="none" aria-hidden="true">
                <path
                  d="M16 4.5C11.2 4.5 8 7.5 8 12.2C8 16.5 9.8 19.8 10.9 24.4C11.5 26.8 12.7 27.8 13.9 27.8C15 27.8 15.5 25.4 16 23.8C16.5 25.4 17 27.8 18.1 27.8C19.3 27.8 20.5 26.8 21.1 24.4C22.2 19.8 24 16.5 24 12.2C24 7.5 20.8 4.5 16 4.5Z"
                  fill="currentColor"
                  fillOpacity="0.24"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinejoin="round"
                />
              </svg>
            </div>
            <div className="min-w-0">
              <div className="text-xs font-bold text-slate-900 dark:text-white truncate">
                OdontoHelper · Lucía Méndez
              </div>
              <div className="text-[10.5px] text-slate-500 dark:text-slate-400 truncate">
                {stage === 0 && 'Nueva consulta · Esperando dictado'}
                {stage === 1 && 'Grabación clínica en curso'}
                {stage === 2 && 'Historia clínica y odontograma FDI'}
                {stage === 3 && 'Agenda · Control confirmado'}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <span className="font-mono text-[11px] font-semibold text-slate-500 dark:text-slate-400 tabular-nums w-[74px] text-right">
              {elapsedSecStr}s / 9.6s
            </span>
            <button
              type="button"
              onClick={() => setIsPlaying((p) => !p)}
              aria-label={isPlaying ? 'Pausar demostración' : 'Reproducir demostración'}
              className="w-7 h-7 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 flex items-center justify-center hover:border-teal-500 transition-colors cursor-pointer"
            >
              {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
            </button>
          </div>
        </div>

        {/* Continuous Progress Bar */}
        <div className="h-0.5 w-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
          <div
            className="h-full bg-teal-600 transition-transform duration-75 ease-linear origin-left"
            style={{ transform: `scaleX(${loopProgress})` }}
          />
        </div>

        {/* Fixed-Height OdontoHelper App Body (Zero Height Change Across All Stages) */}
        <div className="h-[344px] sm:h-[356px] flex overflow-hidden bg-white dark:bg-slate-900">
          {/* Faithful OdontoHelper Left Sidebar (Desktop/Tablet within card) */}
          <aside className="hidden sm:flex w-[132px] shrink-0 bg-[#F8F9F5] dark:bg-slate-950/75 border-r border-slate-200/80 dark:border-slate-800 p-2.5 flex-col justify-between">
            <div className="space-y-1">
              <div className="px-2 py-1 text-[10px] font-semibold text-slate-400 dark:text-slate-500">
                Consultorio
              </div>
              {sidebarNav.map((item) => {
                const Icon = item.icon;
                return (
                  <div
                    key={item.id}
                    className={`flex items-center gap-2 px-2.5 py-2 rounded-xl text-[11px] font-semibold transition-colors duration-200 ${
                      item.active
                        ? 'bg-teal-600 text-white shadow-xs'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">{item.label}</span>
                  </div>
                );
              })}
            </div>

            <div className="p-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 space-y-0.5">
              <div className="text-[10.5px] font-bold text-slate-900 dark:text-white truncate">
                Dra. Sofía Méndez
              </div>
              <div className="text-[9.5px] text-slate-500 dark:text-slate-400 truncate">
                Odontología · MSP
              </div>
            </div>
          </aside>

          {/* Main Stage Viewport (Strictly Contained & Non-Growing) */}
          <div className="flex-1 min-w-0 h-full relative overflow-hidden">
            {/* STAGE 0: Click "Iniciar dictado" */}
            <div className={getStagePanelClass(0)}>
              <div className="flex items-center justify-between text-xs pb-2.5 border-b border-slate-100 dark:border-slate-800">
                <span className="font-bold text-slate-900 dark:text-white">
                  Consultas odontológicas
                </span>
                <span className="text-[11px] font-mono text-slate-400 tabular-nums">00:00</span>
              </div>

              <div className="flex-1 flex flex-col items-center justify-center gap-4">
                <div className="relative">
                  {/* Soft expanding ring before click */}
                  <span
                    aria-hidden="true"
                    className={`absolute inset-0 rounded-full bg-teal-500/20 transition-transform duration-300 ${
                      isCursorPressingMic ? 'scale-125 opacity-100' : 'scale-100 opacity-0'
                    }`}
                  />
                  <button
                    type="button"
                    onClick={() => {
                      setTick(36);
                      setIsPlaying(true);
                    }}
                    aria-label="Iniciar dictado odontológico"
                    className={`relative w-16 h-16 rounded-full flex items-center justify-center text-white shadow-md transition-transform duration-200 cursor-pointer ${
                      isCursorPressingMic
                        ? 'bg-teal-700 scale-92'
                        : 'bg-teal-600 hover:bg-teal-700 scale-100'
                    }`}
                  >
                    <Mic className="w-6 h-6" />
                  </button>

                  {/* Smooth Gliding Pointer Cursor */}
                  {!reducedMotion && (
                    <svg
                      aria-hidden="true"
                      viewBox="0 0 24 24"
                      style={{
                        transform: isCursorPressingMic
                          ? 'translate(-4px, -4px) scale(0.88)'
                          : `translate(${Math.round((1 - stage0Progress) * 26)}px, ${Math.round(
                              (1 - stage0Progress) * 18
                            )}px) scale(1)`,
                      }}
                      className="w-6 h-6 absolute -bottom-2 -right-3 text-slate-900 dark:text-white drop-shadow transition-transform duration-150 ease-out pointer-events-none"
                    >
                      <path
                        d="M5 3L19 12L12.5 13.8L15 20L12.5 21L10 14.8L5 18V3Z"
                        fill="currentColor"
                        stroke="#ffffff"
                        strokeWidth="1.4"
                        strokeLinejoin="round"
                      />
                    </svg>
                  )}
                </div>

                <div className="text-center space-y-1">
                  <div className="text-sm font-bold text-slate-900 dark:text-white">
                    Dictar evolución al terminar
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400">
                    Un clic desde tu PC o celular al despedir al paciente
                  </div>
                </div>
              </div>

              <div className="h-[52px] px-3.5 rounded-2xl bg-[#F8F9F5] dark:bg-slate-950/60 border border-slate-200/80 dark:border-slate-800 flex items-center justify-between text-xs shrink-0">
                <span className="font-medium text-slate-700 dark:text-slate-200 truncate">
                  Lucía Méndez · CI 4.512.890-1
                </span>
                <span className="font-semibold text-teal-700 dark:text-teal-300 shrink-0">
                  Ficha vinculada
                </span>
              </div>
            </div>

            {/* STAGE 1: Real RecordingView Wave + Pre-Allocated Fixed-Height Transcript */}
            <div className={getStagePanelClass(1)}>
              <div className="flex items-center justify-between text-xs pb-2.5 border-b border-slate-100 dark:border-slate-800">
                <div className="flex items-center gap-2 font-bold text-slate-900 dark:text-white">
                  <span className="w-2 h-2 rounded-full bg-rose-500 animate-pulse shrink-0" />
                  <span>Dictado clínico · Lucía Méndez</span>
                </div>
                <span className="font-mono font-bold text-rose-600 dark:text-rose-400 tabular-nums">
                  00:{String(Math.min(14, Math.max(1, Math.floor((effectiveTick - 34) / 4)))).padStart(2, '0')}
                </span>
              </div>

              {/* Compact Waveform + Controls */}
              <div className="flex items-center justify-between gap-4 px-3.5 py-2.5 rounded-2xl bg-[#F8F9F5] dark:bg-slate-950/60 border border-slate-200/80 dark:border-slate-800 shrink-0">
                <div className="flex-1 flex items-center gap-1 h-7">
                  {WAVE_BARS.map((h, i) => {
                    const phase = Math.abs(Math.sin((effectiveTick * 0.28) + i * 0.65));
                    const heightPct = Math.max(22, Math.min(100, Math.round(h * (0.45 + 0.55 * phase))));
                    return (
                      <span
                        key={i}
                        style={{ height: `${heightPct}%` }}
                        className="flex-1 rounded-full bg-teal-600 dark:bg-teal-400 transition-transform duration-75"
                      />
                    );
                  })}
                </div>

                <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-[11px] font-semibold bg-rose-600 text-white shrink-0">
                  <Square className="w-3 h-3 fill-current" />
                  <span>Finalizar y transcribir</span>
                </span>
              </div>

              {/* Fixed-Height Transcript Box (Never Expands Container!) */}
              <div className="h-[138px] p-3.5 rounded-2xl bg-[#F6FAFA] dark:bg-slate-950/70 border border-teal-200/80 dark:border-teal-800/70 flex flex-col justify-between overflow-hidden shrink-0">
                <div className="text-[11px] font-semibold text-teal-700 dark:text-teal-300">
                  Voz reconocida (contexto odontológico)
                </div>
                <p className="text-xs sm:text-[12.5px] leading-relaxed text-slate-800 dark:text-slate-100 h-[76px] overflow-hidden">
                  “{HERO_DICTATION_WORDS.slice(0, visibleWordCount).join(' ')}”
                </p>
                <div className="text-[10.5px] text-slate-500 dark:text-slate-400 truncate">
                  Pieza 36 y fecha de control detectadas automáticamente
                </div>
              </div>

              <div className="h-[36px] flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400 shrink-0">
                <span>Glosario dental uruguayo activo</span>
                <span className="font-semibold text-teal-700 dark:text-teal-300">
                  Audio solo en memoria de sesión
                </span>
              </div>
            </div>

            {/* STAGE 2: Skeleton Morph -> Real Clinical Record Form (Checkboxes + FDI + Next Visit) */}
            <div className={getStagePanelClass(2)}>
              <div className="flex items-center justify-between text-xs pb-2.5 border-b border-slate-100 dark:border-slate-800">
                <span className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5 truncate">
                  <Sparkles className="w-3.5 h-3.5 text-teal-600 shrink-0" />
                  <span className="truncate">
                    {isSkeletonMorphing
                      ? 'Llenando historia clínica...'
                      : 'Historia clínica completada'}
                  </span>
                </span>
                <span className="text-[11px] font-semibold text-teal-700 dark:text-teal-300 shrink-0">
                  Pieza 36 · FDI
                </span>
              </div>

              {/* Fixed Height Inner Region: Either Shimmer or Real Structured Clinical Note */}
              <div className="flex-1 min-h-0 flex flex-col justify-between py-2">
                {isSkeletonMorphing ? (
                  <div className="space-y-2.5 my-auto animate-pulse">
                    <div className="grid grid-cols-2 gap-2">
                      <div className="h-14 rounded-xl bg-teal-50 dark:bg-teal-950/40" />
                      <div className="h-14 rounded-xl bg-slate-100 dark:bg-slate-800/80" />
                    </div>
                    <div className="h-16 rounded-xl bg-slate-100 dark:bg-slate-800/80" />
                    <div className="h-12 rounded-xl bg-slate-100 dark:bg-slate-800/80" />
                  </div>
                ) : (
                  <>
                    <div className="grid grid-cols-2 gap-2 text-xs">
                      <div className="p-2.5 rounded-xl bg-[#F8F9F5] dark:bg-slate-950/60 border border-slate-200/80 dark:border-slate-800">
                        <div className="text-[10px] text-slate-500 dark:text-slate-400">
                          Diagnóstico
                        </div>
                        <div className="font-bold text-slate-900 dark:text-white truncate mt-0.5">
                          Pulpitis irreversible (36)
                        </div>
                      </div>
                      <div className="p-2.5 rounded-xl bg-[#F8F9F5] dark:bg-slate-950/60 border border-slate-200/80 dark:border-slate-800">
                        <div className="text-[10px] text-slate-500 dark:text-slate-400">
                          Procedimiento
                        </div>
                        <div className="font-semibold text-slate-900 dark:text-white truncate mt-0.5">
                          Conductometría + Ca(OH)₂
                        </div>
                      </div>
                    </div>

                    {/* Animated Auto-Checked Clinical Options (faithful to "opciones que se tildan") */}
                    <div className="space-y-1.5 py-1">
                      {CLINICAL_CHECKLIST_ITEMS.map((item) => {
                        const checked = effectiveTick >= item.triggerTick;
                        return (
                          <div
                            key={item.label}
                            className="flex items-center gap-2 text-[11px] text-slate-700 dark:text-slate-200"
                          >
                            <span
                              className={`w-4 h-4 rounded flex items-center justify-center border transition-all duration-200 shrink-0 ${
                                checked
                                  ? 'bg-teal-600 border-teal-600 text-white scale-100'
                                  : 'bg-white dark:bg-slate-900 border-slate-300 dark:border-slate-700 text-transparent scale-95'
                              }`}
                            >
                              <Check className="w-3 h-3 stroke-[3]" />
                            </span>
                            <span className="truncate">{item.label}</span>
                          </div>
                        );
                      })}
                    </div>
                  </>
                )}
              </div>

              {/* Action Bar with Pointer Hover/Click into Agenda */}
              <div className="relative h-[44px] flex items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800 shrink-0">
                <span className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                  Sugerencia: Jue 26 · 10:30
                </span>
                <button
                  type="button"
                  onClick={() => setTick(148)}
                  className={`px-3 py-1.5 rounded-xl text-[11px] font-semibold text-white transition-transform duration-150 cursor-pointer shrink-0 ${
                    isCursorClickingAgenda ? 'bg-teal-700 scale-95' : 'bg-teal-600 hover:bg-teal-700'
                  }`}
                >
                  Confirmar en Agenda
                </button>
              </div>
            </div>

            {/* STAGE 3: Real OdontoHelper Agenda Slot + WhatsApp Ready */}
            <div className={getStagePanelClass(3)}>
              <div className="flex items-center justify-between text-xs pb-2.5 border-b border-slate-100 dark:border-slate-800">
                <span className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5 truncate">
                  <Calendar className="w-3.5 h-3.5 text-teal-600 shrink-0" />
                  <span>Agenda · Jueves 26 de noviembre</span>
                </span>
                <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300 shrink-0">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>Guardado</span>
                </span>
              </div>

              <div className="flex-1 flex flex-col justify-center gap-2 text-xs tabular-nums">
                {[
                  {
                    time: '09:45',
                    patient: 'Carolina Vega',
                    task: 'Resina estética pieza 14',
                    highlight: false,
                  },
                  {
                    time: '10:30',
                    patient: 'Lucía Méndez',
                    task: 'Control de endodoncia pieza 36',
                    highlight: true,
                  },
                  {
                    time: '11:30',
                    patient: 'Federico Acosta',
                    task: 'Corona sobre implante 26',
                    highlight: false,
                  },
                ].map((slot) => (
                  <div
                    key={slot.time}
                    className={`flex items-center justify-between gap-2 px-3 py-2 rounded-xl border transition-all duration-300 ${
                      slot.highlight
                        ? 'border-teal-600 bg-teal-600 text-white shadow-sm'
                        : 'border-slate-200/80 dark:border-slate-800 bg-[#F8F9F5] dark:bg-slate-950/40 text-slate-800 dark:text-slate-100'
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span className="font-mono font-bold shrink-0">{slot.time}</span>
                      <div className="min-w-0">
                        <div className="font-semibold truncate">{slot.patient}</div>
                        <div
                          className={`text-[10.5px] truncate ${
                            slot.highlight ? 'text-teal-50' : 'text-slate-500 dark:text-slate-400'
                          }`}
                        >
                          {slot.task}
                        </div>
                      </div>
                    </div>
                    <span
                      className={`text-[10px] font-semibold shrink-0 ${
                        slot.highlight ? 'text-white' : 'text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      {slot.highlight ? 'Agendado' : 'En agenda'}
                    </span>
                  </div>
                ))}
              </div>

              <div className="h-[44px] px-3 rounded-xl bg-emerald-50/85 dark:bg-emerald-950/35 border border-emerald-200/80 dark:border-emerald-800/60 flex items-center justify-between gap-2 text-[11px] text-emerald-900 dark:text-emerald-200 shrink-0">
                <span className="truncate">Aviso por WhatsApp listo para enviar a Lucía</span>
                <span className="font-mono font-semibold shrink-0">Jue 10:30</span>
              </div>
            </div>
          </div>
        </div>

        {/* Fixed 4-Step Timeline Selector Footer */}
        <div className="h-[54px] px-3 bg-[#F6FAFA] dark:bg-slate-950 border-t border-slate-200/80 dark:border-slate-800 grid grid-cols-4 gap-1.5 items-center">
          {HERO_STAGE_META.map((item) => {
            const active = stage === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTick(item.startTick)}
                className={`px-2 py-1.5 rounded-lg text-left transition-colors cursor-pointer ${
                  active
                    ? 'bg-teal-600 text-white'
                    : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border border-slate-200/70 dark:border-slate-800 hover:border-teal-400'
                }`}
              >
                <div className="text-[11px] font-bold truncate leading-tight">{item.label}</div>
                <div
                  className={`text-[9.5px] font-mono tabular-nums leading-tight ${
                    active ? 'text-teal-100' : 'text-slate-400 dark:text-slate-500'
                  }`}
                >
                  {item.timeRange}
                </div>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
};

/**
 * Interactive 2-column visual showcases:
 * 1. Historia clínica, Odontograma FDI con piezas vectoriales y derivación privada a colegas
 * 2. Presupuestos, caja diaria ($ UYU / USD) y seguimiento de trabajos de laboratorio
 */
export const AlternatingModuleShowcases: React.FC = () => {
  const [markedTeeth, setMarkedTeeth] = useState<Record<string, string>>({
    '14': 'Resina',
    '36': 'Endodoncia',
    '46': 'Corona',
  });
  const [colleagueView, setColleagueView] = useState(false);
  const [demoCurrency, setDemoCurrency] = useState<'UYU' | 'USD'>('UYU');
  const [labStage, setLabStage] = useState<'sin_enviar' | 'en_laboratorio' | 'en_clinica' | 'instalado'>(
    'en_laboratorio'
  );

  const cycleTooth = (fdi: string) => {
    const order = ['', 'Resina', 'Endodoncia', 'Corona'];
    setMarkedTeeth((prev) => {
      const current = prev[fdi] || '';
      const nextIdx = (order.indexOf(current) + 1) % order.length;
      const nextVal = order[nextIdx];
      const next = { ...prev };
      if (!nextVal) {
        delete next[fdi];
      } else {
        next[fdi] = nextVal;
      }
      return next;
    });
  };

  const labStatusHint: Record<typeof labStage, string> = {
    sin_enviar: 'Recordatorio en Agenda: impresión aún pendiente de retiro por el laboratorio.',
    en_laboratorio: 'En confección en Lab. Dental Sur · Entrega prevista viernes 15:00 h.',
    en_clinica: 'Trabajo recibido en el consultorio · Listo para prueba en sillón.',
    instalado: 'Corona instalada y cementada · Orden cerrada sin alertas pendientes.',
  };

  return (
    <div className="space-y-16 lg:space-y-24">
      {/* Row 1: Historia Clínica, Odontograma FDI y Derivación */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-center">
        <div className="lg:col-span-5 space-y-4">
          <p className="text-xs font-semibold text-teal-700 dark:text-teal-300">
            Historia clínica y odontograma
          </p>
          <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white text-balance">
            Odontograma FDI interactivo y derivación segura a colegas
          </h2>
          <p className="text-sm sm:text-base text-slate-600 dark:text-slate-300 leading-relaxed">
            Registrá caras dentarias, periodontograma, radiografías y evoluciones ordenadas por fecha. Cuando trabajás con otro especialista, enviás un enlace por WhatsApp sin mostrar tus presupuestos ni tu caja.
          </p>
          <ul className="space-y-2 text-sm text-slate-700 dark:text-slate-200 pt-1">
            <li className="flex items-start gap-2">
              <Check className="w-4 h-4 text-teal-600 shrink-0 mt-0.5" />
              <span>Odontograma permanente y temporario conectado a cada evolución.</span>
            </li>
            <li className="flex items-start gap-2">
              <Check className="w-4 h-4 text-teal-600 shrink-0 mt-0.5" />
              <span>Derivación por WhatsApp con privacidad total sobre aranceles y saldos.</span>
            </li>
          </ul>
        </div>

        <div className="lg:col-span-7">
          <div className="rounded-3xl bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 p-5 sm:p-6 shadow-md space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-100 dark:border-slate-800">
              <div className="min-w-0">
                <div className="text-xs font-bold text-slate-900 dark:text-white">
                  Ficha clínica · Lucía Méndez
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                  {colleagueView
                    ? 'Vista que recibe el colega derivado · Presupuestos y caja ocultos'
                    : 'Vista completa de tu consultorio · Hacé clic en una pieza para editar'}
                </div>
              </div>

              <div
                role="tablist"
                aria-label="Comparar vista de tu consultorio y enlace para colega"
                className="inline-flex rounded-xl bg-slate-100 dark:bg-slate-800 p-1 shrink-0"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={!colleagueView}
                  onClick={() => setColleagueView(false)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    !colleagueView
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  Tu consultorio
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={colleagueView}
                  onClick={() => setColleagueView(true)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    colleagueView
                      ? 'bg-teal-600 text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  <Share2 className="w-3.5 h-3.5 shrink-0" />
                  <span>Vista del colega</span>
                </button>
              </div>
            </div>

            {colleagueView && (
              <div className="p-3 rounded-2xl bg-teal-50/75 dark:bg-teal-950/35 border border-teal-200/80 dark:border-teal-800/60 flex items-start gap-2.5 text-xs text-teal-900 dark:text-teal-100">
                <Share2 className="w-4 h-4 text-teal-600 dark:text-teal-400 shrink-0 mt-0.5" />
                <div className="leading-relaxed">
                  <strong>Enlace de derivación activo</strong> · El especialista accede en tiempo real al odontograma, evoluciones y radiografías, pero no ve aranceles ni movimientos de caja.
                </div>
              </div>
            )}

            <div className="grid grid-cols-3 sm:grid-cols-6 gap-2 text-center">
              {['16', '14', '11', '21', '36', '46'].map((fdi) => {
                const state = markedTeeth[fdi];
                const isMarked = Boolean(state);
                return (
                  <button
                    key={fdi}
                    type="button"
                    onClick={() => cycleTooth(fdi)}
                    className={`p-2.5 rounded-xl border transition-colors cursor-pointer ${
                      isMarked
                        ? 'bg-teal-600 border-teal-700 text-white shadow-xs'
                        : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:border-teal-400'
                    }`}
                  >
                    <ToothSilhouette fdi={fdi} active={isMarked} />
                    <div className="font-mono text-xs font-bold mt-1">{fdi}</div>
                    <div className={`text-[10px] truncate mt-0.5 ${isMarked ? 'text-teal-50' : 'text-slate-500'}`}>
                      {state || 'Sana'}
                    </div>
                  </button>
                );
              })}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs pt-1">
              <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200/80 dark:border-slate-800 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-slate-900 dark:text-white">
                    Evolución clínica compartida
                  </span>
                  <span className="text-[11px] font-medium text-teal-700 dark:text-teal-300 whitespace-nowrap">
                    {colleagueView ? 'Visible · Solo lectura' : 'Editable'}
                  </span>
                </div>
                <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
                  Endodoncia mecanizada pieza 36 + radiografía periapical adjunta.
                </p>
              </div>
              <div
                className={`p-3.5 rounded-2xl border space-y-1.5 transition-colors ${
                  colleagueView
                    ? 'bg-slate-100/85 dark:bg-slate-950/85 border-dashed border-slate-300 dark:border-slate-700'
                    : 'bg-slate-50 dark:bg-slate-950/60 border-slate-200/80 dark:border-slate-800'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-slate-900 dark:text-white">
                    Presupuestos y caja
                  </span>
                  {colleagueView ? (
                    <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-500 dark:text-slate-400 whitespace-nowrap">
                      <Lock className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400 shrink-0" />
                      <span>Bloqueado</span>
                    </span>
                  ) : (
                    <span className="text-[11px] font-medium text-emerald-700 dark:text-emerald-300 whitespace-nowrap">
                      Solo tu consultorio
                    </span>
                  )}
                </div>
                {colleagueView ? (
                  <p className="text-slate-500 dark:text-slate-400 leading-relaxed">
                    Privado de tu consultorio. El colega no ve presupuestos, aranceles ni cobros.
                  </p>
                ) : (
                  <p className="font-mono font-bold tabular-nums text-slate-800 dark:text-slate-100">
                    $ 18.500 UYU · Al día
                  </p>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Row 2: Presupuestos, Caja diaria ($ UYU / USD) & Trabajos de Laboratorio */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-center">
        <div className="lg:col-span-7 order-2 lg:order-1">
          <div className="rounded-3xl bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 p-5 sm:p-6 shadow-md space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-100 dark:border-slate-800">
              <div>
                <div className="text-xs font-bold text-slate-900 dark:text-white">
                  Caja diaria y trabajos de laboratorio
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                  Alterná la moneda del consultorio o probá los estados del protésico
                </div>
              </div>

              <div className="inline-flex rounded-xl bg-slate-100 dark:bg-slate-800 p-1">
                {(['UYU', 'USD'] as const).map((curr) => (
                  <button
                    key={curr}
                    type="button"
                    onClick={() => setDemoCurrency(curr)}
                    className={`px-3 py-1 rounded-lg text-xs font-bold transition-colors cursor-pointer whitespace-nowrap ${
                      demoCurrency === curr
                        ? 'bg-white dark:bg-slate-900 text-teal-700 dark:text-teal-300 shadow-xs'
                        : 'text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    {curr === 'UYU' ? '$ UYU' : 'USD'}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 tabular-nums">
              <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200/80 dark:border-slate-800">
                <div className="text-[11px] text-slate-500 dark:text-slate-400">Cobrado en el día</div>
                <div className="text-base sm:text-lg font-mono font-bold text-teal-700 dark:text-teal-300 mt-1">
                  {demoCurrency === 'UYU' ? '$ 24.800' : 'USD 620'}
                </div>
              </div>
              <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200/80 dark:border-slate-800">
                <div className="text-[11px] text-slate-500 dark:text-slate-400">Gastos laboratorio</div>
                <div className="text-base sm:text-lg font-mono font-bold text-slate-900 dark:text-white mt-1">
                  {demoCurrency === 'UYU' ? '$ 5.400' : 'USD 135'}
                </div>
              </div>
              <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200/80 dark:border-slate-800">
                <div className="text-[11px] text-slate-500 dark:text-slate-400">Saldo neto</div>
                <div className="text-base sm:text-lg font-mono font-bold text-emerald-700 dark:text-emerald-300 mt-1">
                  {demoCurrency === 'UYU' ? '$ 19.400' : 'USD 485'}
                </div>
              </div>
            </div>

            {/* Interactive Lab Order Tracking Row */}
            <div className="p-4 rounded-2xl bg-[#F4F8F8] dark:bg-slate-950/60 border border-slate-200/80 dark:border-slate-800 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-bold text-slate-900 dark:text-white">
                  Trabajo de prótesis · Corona Zirconia pieza 46 (Lab. Dental Sur)
                </span>
                <span className="text-[11px] font-semibold text-teal-700 dark:text-teal-300 tabular-nums">
                  Entrega: Viernes 15:00 h
                </span>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {(
                  [
                    { id: 'sin_enviar', label: 'Sin enviar' },
                    { id: 'en_laboratorio', label: 'En laboratorio' },
                    { id: 'en_clinica', label: 'En clínica' },
                    { id: 'instalado', label: 'Instalado' },
                  ] as const
                ).map((stage) => {
                  const active = labStage === stage.id;
                  return (
                    <button
                      key={stage.id}
                      type="button"
                      onClick={() => setLabStage(stage.id)}
                      className={`py-2 px-2.5 rounded-xl text-[11px] font-semibold border transition-colors cursor-pointer whitespace-nowrap ${
                        active
                          ? 'bg-teal-600 text-white border-teal-700'
                          : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-teal-400'
                      }`}
                    >
                      {stage.label}
                    </button>
                  );
                })}
              </div>

              <p className="text-[11px] text-slate-600 dark:text-slate-300">
                {labStatusHint[labStage]}
              </p>
            </div>
          </div>
        </div>

        <div className="lg:col-span-5 order-1 lg:order-2 space-y-4">
          <p className="text-xs font-semibold text-teal-700 dark:text-teal-300">
            Presupuestos, caja y laboratorio
          </p>
          <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white text-balance">
            Controlá cobros en pesos uruguayos, dólares y órdenes al protesista
          </h2>
          <p className="text-sm sm:text-base text-slate-600 dark:text-slate-300 leading-relaxed">
            Armá presupuestos claros, registrá señas o pagos en cuotas (efectivo, transferencia o POS) y verificá si la prótesis ya llegó al consultorio antes de confirmar el turno.
          </p>
          <ul className="space-y-2 text-sm text-slate-700 dark:text-slate-200 pt-1">
            <li className="flex items-start gap-2">
              <Check className="w-4 h-4 text-teal-600 shrink-0 mt-0.5" />
              <span>Avisos automáticos en Agenda si un trabajo sigue en el laboratorio.</span>
            </li>
            <li className="flex items-start gap-2">
              <Check className="w-4 h-4 text-teal-600 shrink-0 mt-0.5" />
              <span>Cierre diario de caja, saldos pendientes y liquidación por profesional.</span>
            </li>
          </ul>
        </div>
      </div>
    </div>
  );
};
