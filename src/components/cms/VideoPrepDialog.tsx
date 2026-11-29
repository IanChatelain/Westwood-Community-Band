'use client';

/**
 * "Get your video ready" window: shrinks a big phone recording before upload and,
 * optionally, cuts one long recording into parts (one video per piece).
 *
 * Load with next/dynamic: it pulls in Mediabunny, which only admins uploading video need.
 */
import React, { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Headphones,
  Loader2,
  Pause,
  Play,
  RotateCcw,
  RotateCw,
  Scissors,
  Sparkles,
  Trash2,
  Video,
  XCircle,
} from 'lucide-react';
import { Button, Modal, cx, focusRing, hintClass, inputClass, labelClass } from '@/components/cms/ui';
import {
  MAX_UPLOAD_BYTES,
  QUALITY_PRESETS,
  WAVEFORM_STEP,
  canCutWithoutShrinking,
  canProcessVideo,
  computeWaveform,
  estimateFastPartBytes,
  estimatePartBytes,
  exportPart,
  formatBytes,
  formatTime,
  isCancelError,
  readVideoInfo,
  suggestCuts,
  VideoPrepError,
  type QualityPreset,
  type VideoInfo,
  type Waveform,
} from '@/lib/video-processing';

export interface PreparedVideo {
  file: File;
  /** The part's name, or null when it's a single, unnamed video (caller picks a fallback). */
  caption: string | null;
}

export interface VideoPrepDialogProps {
  file: File;
  /** `split` lets people cut the video into parts; `single` (replacing one video) only shrinks it. */
  mode: 'split' | 'single';
  /** Extra title text, e.g. "Video 1 of 3". */
  titleSuffix?: string;
  /** Uploads one finished video and adds it to the page. Resolves to an error message, or null on success. */
  uploadPart: (part: PreparedVideo, onProgress: (fraction: number) => void) => Promise<string | null>;
  onClose: () => void;
}

/** Cuts can't be closer than this to each other or to the ends (seconds). */
const MIN_GAP = 1;
const SEEK_STEP = 10;
const ORIGINAL_TYPES = ['video/mp4', 'video/quicktime', 'video/webm', 'video/x-m4v', ''];

type QualityChoice = QualityPreset | 'fast' | 'original';

// ---------------------------------------------------------------------------
// Cuts + per-part settings, kept together so splitting/merging keeps names straight.

interface PartMeta {
  name: string | null;
  include: boolean;
}
interface CutState {
  cuts: number[];
  meta: PartMeta[];
}
type CutAction =
  | { type: 'add'; time: number; duration: number }
  | { type: 'remove'; index: number }
  | { type: 'move'; index: number; time: number; duration: number }
  | { type: 'replace'; cuts: number[] }
  | { type: 'name'; part: number; name: string }
  | { type: 'include'; part: number; include: boolean }
  | { type: 'onlyInclude'; parts: number[] };

const freshMeta = (): PartMeta => ({ name: null, include: true });

function cutReducer(state: CutState, action: CutAction): CutState {
  switch (action.type) {
    case 'add': {
      const t = action.time;
      if (t < MIN_GAP || t > action.duration - MIN_GAP) return state;
      if (state.cuts.some((c) => Math.abs(c - t) < MIN_GAP)) return state;
      const k = state.cuts.filter((c) => c < t).length; // part k gets split in two
      const cuts = [...state.cuts.slice(0, k), t, ...state.cuts.slice(k)];
      const meta = [...state.meta];
      meta.splice(k + 1, 0, { name: null, include: meta[k]?.include ?? true });
      return { cuts, meta };
    }
    case 'remove': {
      const i = action.index;
      if (i < 0 || i >= state.cuts.length) return state;
      const cuts = state.cuts.filter((_, j) => j !== i);
      const meta = [...state.meta];
      meta[i] = { ...meta[i], include: meta[i].include || meta[i + 1].include };
      meta.splice(i + 1, 1);
      return { cuts, meta };
    }
    case 'move': {
      const i = action.index;
      const lo = (state.cuts[i - 1] ?? 0) + MIN_GAP;
      const hi = (state.cuts[i + 1] ?? action.duration) - MIN_GAP;
      if (lo > hi) return state;
      const time = Math.min(hi, Math.max(lo, action.time));
      const cuts = [...state.cuts];
      cuts[i] = time;
      return { ...state, cuts };
    }
    case 'replace': {
      const cuts = [...action.cuts].sort((a, b) => a - b);
      return { cuts, meta: Array.from({ length: cuts.length + 1 }, freshMeta) };
    }
    case 'name': {
      const meta = [...state.meta];
      meta[action.part] = { ...meta[action.part], name: action.name };
      return { ...state, meta };
    }
    case 'include': {
      const meta = [...state.meta];
      meta[action.part] = { ...meta[action.part], include: action.include };
      return { ...state, meta };
    }
    case 'onlyInclude':
      return { ...state, meta: state.meta.map((m, i) => ({ ...m, include: action.parts.includes(i) })) };
  }
}

interface Part {
  index: number;
  start: number;
  end: number;
  name: string;
  isDefaultName: boolean;
  include: boolean;
}

// ---------------------------------------------------------------------------

type PartStatus =
  | { state: 'waiting' }
  | { state: 'shrinking'; progress: number; fast: boolean }
  | { state: 'uploading'; progress: number }
  | { state: 'done' }
  | { state: 'failed'; message: string }
  | { state: 'stopped' };

type Phase = 'editing' | 'working' | 'finished';

export default function VideoPrepDialog({ file, mode, titleSuffix, uploadPart, onClose }: VideoPrepDialogProps) {
  const baseName = useMemo(() => file.name.replace(/\.[^.]+$/, ''), [file.name]);
  const [objectUrl, setObjectUrl] = useState<string | undefined>(undefined);
  useEffect(() => {
    const url = URL.createObjectURL(file);
    setObjectUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  const videoRef = useRef<HTMLVideoElement>(null);
  const [supported, setSupported] = useState<boolean | null>(null);
  const [info, setInfo] = useState<VideoInfo | null>(null);
  const [infoFailed, setInfoFailed] = useState(false);
  const [elementDuration, setElementDuration] = useState<number | null>(null);
  const [previewFailed, setPreviewFailed] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);

  const [waveform, setWaveform] = useState<Waveform | null>(null);
  const [waveformState, setWaveformState] = useState<'loading' | 'ready' | 'none'>('loading');
  const [waveformProgress, setWaveformProgress] = useState(0);
  const [suggestions, setSuggestions] = useState<number[]>([]);

  const [{ cuts, meta }, dispatch] = useReducer(cutReducer, { cuts: [], meta: [freshMeta()] });
  const [selectedCut, setSelectedCut] = useState<number | null>(null);

  const canUploadOriginal = file.size <= MAX_UPLOAD_BYTES && ORIGINAL_TYPES.includes(file.type);
  const [quality, setQuality] = useState<QualityChoice>('recommended');

  const [phase, setPhase] = useState<Phase>('editing');
  const [statuses, setStatuses] = useState<Record<number, PartStatus>>({});
  const [stopping, setStopping] = useState(false);
  const abortRef = useRef<AbortController | null>(null);

  const duration = info?.duration ?? elementDuration ?? 0;
  const splitting = mode === 'split';

  // --- Load: capability check, file info, sound wave ------------------------------------------
  useEffect(() => {
    let cancelled = false;
    canProcessVideo().then((ok) => {
      if (cancelled) return;
      setSupported(ok);
      if (!ok) setQuality(canUploadOriginal ? 'original' : 'recommended');
    });
    readVideoInfo(file)
      .then((i) => { if (!cancelled) setInfo(i); })
      .catch(() => { if (!cancelled) setInfoFailed(true); });
    return () => { cancelled = true; };
  }, [file, canUploadOriginal]);

  useEffect(() => {
    if (!splitting || !info) return;
    if (!info.hasAudio) {
      setWaveformState('none');
      return;
    }
    const controller = new AbortController();
    computeWaveform(file, info.duration, setWaveformProgress, controller.signal)
      .then((wf) => {
        if (controller.signal.aborted) return;
        if (!wf) { setWaveformState('none'); return; }
        setWaveform(wf);
        setSuggestions(suggestCuts(wf.rms, info.duration));
        setWaveformState('ready');
      })
      .catch(() => { if (!controller.signal.aborted) setWaveformState('none'); });
    return () => controller.abort();
  }, [file, info, splitting]);

  // --- Playback --------------------------------------------------------------------------------
  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    const tick = () => {
      const v = videoRef.current;
      if (v) setCurrentTime(v.currentTime);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing]);

  const seek = useCallback((t: number) => {
    const clamped = Math.max(0, Math.min(duration || 0, t));
    const v = videoRef.current;
    if (v) v.currentTime = clamped;
    setCurrentTime(clamped);
  }, [duration]);

  const togglePlay = useCallback(() => {
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) void v.play().catch(() => setPreviewFailed(true));
    else v.pause();
  }, []);

  const playFrom = useCallback((t: number) => {
    seek(t);
    const v = videoRef.current;
    if (v) void v.play().catch(() => setPreviewFailed(true));
  }, [seek]);

  // Stop playback when work starts.
  useEffect(() => {
    if (phase !== 'editing') videoRef.current?.pause();
  }, [phase]);

  // --- Parts -----------------------------------------------------------------------------------
  const parts: Part[] = useMemo(() => {
    const bounds = [0, ...cuts, duration];
    const single = cuts.length === 0;
    return meta.map((m, i) => {
      const fallback = single ? baseName : `${baseName} – Part ${i + 1}`;
      const named = m.name !== null && m.name.trim() !== '';
      return {
        index: i,
        start: bounds[i],
        end: bounds[i + 1],
        name: named ? m.name!.trim() : fallback,
        isDefaultName: !named,
        include: m.include,
      };
    });
  }, [cuts, meta, duration, baseName]);

  const includedParts = parts.filter((p) => p.include);
  const fastAvailable = supported !== false && canCutWithoutShrinking(info);
  const fastEstimate = (p: Part) => estimateFastPartBytes(p.end - p.start, file.size, duration);
  const estimateFor = (p: Part) =>
    quality === 'original'
      ? file.size
      : quality === 'fast'
        ? fastEstimate(p)
        : estimatePartBytes(p.end - p.start, quality, info ?? undefined);
  const tooBig = includedParts.filter((p) => estimateFor(p) > MAX_UPLOAD_BYTES);
  const totalEstimate = includedParts.reduce((sum, p) => sum + estimateFor(p), 0);

  // "Fast" only works when every part it would upload fits under the size limit.
  const fastFits = fastAvailable && includedParts.length > 0 && includedParts.every((p) => fastEstimate(p) <= MAX_UPLOAD_BYTES);

  useEffect(() => {
    // Cutting can't upload the file unchanged; use the fast cut (or shrinking) instead.
    if (cuts.length > 0 && quality === 'original' && supported) setQuality(fastFits ? 'fast' : 'recommended');
  }, [cuts.length, quality, supported, fastFits]);

  // Pick "Fast" by default once we know it's possible — until the person picks a quality themselves.
  const qualityTouched = useRef(false);
  useEffect(() => {
    if (!fastFits && quality === 'fast') setQuality('recommended');
    else if (fastFits && quality === 'recommended' && !qualityTouched.current) setQuality('fast');
  }, [fastFits, quality]);
  const chooseQuality = (q: QualityChoice) => {
    qualityTouched.current = true;
    setQuality(q);
  };

  const addCutAtPlayhead = () => {
    const t = currentTime;
    const valid = t >= MIN_GAP && t <= duration - MIN_GAP && !cuts.some((c) => Math.abs(c - t) < MIN_GAP);
    if (!valid) return;
    dispatch({ type: 'add', time: t, duration });
    // Select the new cut so "Remove this cut" is right there if it was a mistake.
    setSelectedCut(cuts.filter((c) => c < t).length);
  };

  const removeSelectedCut = () => {
    if (selectedCut === null) return;
    dispatch({ type: 'remove', index: selectedCut });
    setSelectedCut(null);
  };

  const pendingSuggestions = suggestions.filter((s) => !cuts.some((c) => Math.abs(c - s) < MIN_GAP));

  // --- Keyboard shortcuts (only when focus isn't in a text box or on a button) ------------------
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (phase !== 'editing') return;
    const target = e.target as HTMLElement;
    if (target.closest('input, textarea, select, button, [role="slider"]')) return;
    if (e.key === ' ') { e.preventDefault(); togglePlay(); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); seek(currentTime - 5); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); seek(currentTime + 5); }
    else if (splitting && (e.key === 'c' || e.key === 'C')) { e.preventDefault(); addCutAtPlayhead(); }
    else if (splitting && (e.key === 'Delete' || e.key === 'Backspace') && selectedCut !== null) { e.preventDefault(); removeSelectedCut(); }
  };

  // --- Doing the work --------------------------------------------------------------------------
  useEffect(() => {
    if (phase !== 'working') return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [phase]);

  const run = async (toDo: Part[]) => {
    const controller = new AbortController();
    abortRef.current = controller;
    setStopping(false);
    setPhase('working');
    setStatuses((prev) => {
      const next = { ...prev };
      for (const p of toDo) next[p.index] = { state: 'waiting' };
      return next;
    });
    const setStatus = (i: number, s: PartStatus) => setStatuses((prev) => ({ ...prev, [i]: s }));
    const original = quality === 'original';
    const multiple = parts.length > 1;

    const fail = (p: Part, err: unknown) => {
      if (isCancelError(err) || controller.signal.aborted) {
        setStatus(p.index, { state: 'stopped' });
      } else {
        console.error('[VideoPrepDialog] part failed', err);
        const message = err instanceof VideoPrepError ? err.message : 'Something went wrong while preparing this part.';
        setStatus(p.index, { state: 'failed', message });
      }
    };

    // Shrink one part at a time (the video encoder is the bottleneck), but upload in the background,
    // so the next part is being shrunk while the previous one uploads. Uploads go one after another too,
    // so parts still appear on the page in order. At most one finished part waits for its upload,
    // so a fast cut of a long recording doesn't pile every part up in memory.
    let uploads: Promise<void> = Promise.resolve();
    let beforeLast: Promise<void> = Promise.resolve();
    const fast = quality === 'fast';
    for (const p of toDo) {
      await beforeLast;
      if (controller.signal.aborted) { setStatus(p.index, { state: 'stopped' }); continue; }
      let out: File;
      try {
        if (original) {
          out = file;
        } else {
          setStatus(p.index, { state: 'shrinking', progress: 0, fast });
          out = await exportPart(
            file,
            {
              start: p.start,
              end: p.end,
              preset: quality,
              fileName: multiple ? `${baseName}-part-${p.index + 1}.mp4` : `${baseName}.mp4`,
            },
            (progress) => setStatus(p.index, { state: 'shrinking', progress, fast }),
            controller.signal,
          );
        }
      } catch (err) {
        fail(p, err);
        continue;
      }
      if (out.size > MAX_UPLOAD_BYTES) {
        setStatus(p.index, { state: 'failed', message: `Still too big (${formatBytes(out.size)}). Add a cut to make this part shorter.` });
        continue;
      }
      // Stays at 100% until its turn to upload comes.
      setStatus(p.index, { state: 'shrinking', progress: 1, fast });
      const caption = p.isDefaultName && !multiple ? null : p.name;
      beforeLast = uploads;
      uploads = uploads.then(async () => {
        if (controller.signal.aborted) { setStatus(p.index, { state: 'stopped' }); return; }
        setStatus(p.index, { state: 'uploading', progress: 0 });
        try {
          const error = await uploadPart({ file: out, caption }, (progress) => setStatus(p.index, { state: 'uploading', progress }));
          setStatus(p.index, error ? { state: 'failed', message: error } : { state: 'done' });
        } catch (err) {
          fail(p, err);
        }
      });
    }
    await uploads;
    abortRef.current = null;
    setStopping(false);
    setPhase('finished');
  };

  const stop = () => {
    setStopping(true);
    abortRef.current?.abort();
  };

  const finishedParts = parts.filter((p) => statuses[p.index]);
  const failedParts = finishedParts.filter((p) => {
    const s = statuses[p.index];
    return s.state === 'failed' || s.state === 'stopped';
  });
  const doneCount = finishedParts.filter((p) => statuses[p.index].state === 'done').length;

  const retryFailed = () => {
    dispatch({ type: 'onlyInclude', parts: failedParts.map((p) => p.index) });
    void run(failedParts);
  };

  // --- Rendering -------------------------------------------------------------------------------
  const ready = supported !== null && duration > 0;
  const blocked = supported === false && !canUploadOriginal;
  const startLabel = includedParts.length > 1 ? `Upload ${includedParts.length} videos` : 'Upload video';

  const title = (
    <>
      Get your video ready
      {titleSuffix && <span className="font-normal text-slate-500 text-sm">({titleSuffix})</span>}
    </>
  );

  const footer =
    phase === 'editing' ? (
      <>
        <Button variant="secondary" size="md" onClick={onClose}>Cancel</Button>
        <Button
          variant="primary"
          size="md"
          icon={Video}
          disabled={!ready || blocked || includedParts.length === 0 || tooBig.length > 0}
          onClick={() => void run(includedParts)}
        >
          {startLabel}
        </Button>
      </>
    ) : phase === 'working' ? (
      <Button variant="secondary" size="md" onClick={stop} loading={stopping}>
        {stopping ? 'Stopping…' : 'Stop'}
      </Button>
    ) : (
      <>
        {failedParts.length > 0 && (
          <Button variant="secondary" size="md" icon={RotateCw} onClick={retryFailed}>
            Try {failedParts.length === 1 ? 'it' : `those ${failedParts.length}`} again
          </Button>
        )}
        <Button variant="primary" size="md" onClick={onClose} data-autofocus>
          {failedParts.length > 0 ? 'Close' : 'Done'}
        </Button>
      </>
    );

  return (
    <Modal
      title={title}
      icon={Video}
      size={splitting ? '2xl' : 'lg'}
      onClose={onClose}
      busy={phase === 'working'}
      scrollBody
      description={
        phase === 'editing'
          ? splitting
            ? 'We shrink the video so it uploads quickly. If it’s one long recording, cut it into parts — each part becomes its own video.'
            : 'We shrink the video so it uploads quickly.'
          : undefined
      }
      footer={footer}
    >
      <div onKeyDown={onKeyDown} className="space-y-4">
        {phase === 'editing' ? (
          <>
            {supported === false && (
              <Notice tone="warn">
                This browser can’t shrink videos. Try again in Chrome, Edge or Safari on a computer.
                {canUploadOriginal ? ' You can still upload the original file below.' : ' This file is too big to upload as it is.'}
              </Notice>
            )}
            {infoFailed && !elementDuration && (
              <Notice tone="warn">This file couldn’t be opened. It may not be a video, or it may be damaged.</Notice>
            )}

            {/* Preview */}
            <div className="rounded-lg overflow-hidden bg-slate-900">
              <video
                ref={videoRef}
                src={objectUrl}
                playsInline
                preload="metadata"
                className="w-full max-h-[34vh] object-contain cursor-pointer"
                onClick={togglePlay}
                onLoadedMetadata={(e) => {
                  const d = e.currentTarget.duration;
                  if (Number.isFinite(d)) setElementDuration(d);
                }}
                onPlay={() => setPlaying(true)}
                onPause={() => { setPlaying(false); setCurrentTime(videoRef.current?.currentTime ?? 0); }}
                onSeeked={() => setCurrentTime(videoRef.current?.currentTime ?? 0)}
                onError={() => setPreviewFailed(true)}
              />
            </div>
            {previewFailed && (
              <p className={hintClass}>
                This browser can’t show a preview of this video{splitting ? ', but you can still use the sound wave to place cuts' : ''}.
              </p>
            )}

            <div className="flex flex-wrap items-center gap-2">
              <Button variant="primary" size="md" icon={playing ? Pause : Play} onClick={togglePlay} disabled={previewFailed} className="min-w-[6.5rem]">
                {playing ? 'Pause' : 'Play'}
              </Button>
              <Button size="md" icon={RotateCcw} onClick={() => seek(currentTime - SEEK_STEP)} aria-label="Back 10 seconds">10s</Button>
              <Button size="md" icon={RotateCw} onClick={() => seek(currentTime + SEEK_STEP)} aria-label="Forward 10 seconds">10s</Button>
              <span className="ml-1 text-sm tabular-nums text-slate-700">
                {formatTime(currentTime)} <span className="text-slate-400">/ {formatTime(duration)}</span>
              </span>
            </div>

            {splitting && (
              <>
                <Timeline
                  duration={duration}
                  waveform={waveform}
                  waveformState={waveformState}
                  waveformProgress={waveformProgress}
                  cuts={cuts}
                  parts={parts}
                  suggestions={pendingSuggestions}
                  selectedCut={selectedCut}
                  currentTime={currentTime}
                  onSeek={(t) => { setSelectedCut(null); seek(t); }}
                  onSelectCut={(i) => { setSelectedCut(i); seek(cuts[i]); }}
                  onMoveCut={(i, t) => dispatch({ type: 'move', index: i, time: t, duration })}
                  onRemoveCut={(i) => { dispatch({ type: 'remove', index: i }); setSelectedCut(null); }}
                  onAcceptSuggestion={(t) => dispatch({ type: 'add', time: t, duration })}
                />

                <div className="flex flex-wrap items-center gap-2">
                  <Button variant="primary" size="md" icon={Scissors} onClick={addCutAtPlayhead} disabled={!ready}>
                    Add cut here
                  </Button>
                  {selectedCut !== null && (
                    <>
                      <Button size="md" icon={Headphones} onClick={() => playFrom(Math.max(0, cuts[selectedCut] - 3))}>
                        Listen around this cut
                      </Button>
                      <Button size="md" icon={Scissors} onClick={() => dispatch({ type: 'move', index: selectedCut, time: currentTime, duration })}>
                        Move cut to here
                      </Button>
                      <Button size="md" variant="secondary" icon={Trash2} onClick={removeSelectedCut} className="text-red-700">
                        Remove this cut
                      </Button>
                    </>
                  )}
                  {cuts.length > 0 && selectedCut === null && (
                    <Button size="md" variant="ghost" icon={Trash2} onClick={() => dispatch({ type: 'replace', cuts: [] })}>
                      Remove all cuts
                    </Button>
                  )}
                </div>

                {waveformState === 'ready' && suggestions.length > 0 && pendingSuggestions.length > 0 && (
                  <div className="flex flex-wrap items-center gap-3 rounded-lg bg-amber-50 ring-1 ring-amber-200 px-3 py-2.5">
                    <Sparkles size={18} className="text-amber-600 shrink-0" />
                    <p className="text-sm text-amber-900 flex-1 min-w-[12rem]">
                      We found {suggestions.length} quiet {suggestions.length === 1 ? 'spot' : 'spots'} that might be breaks between pieces
                      (shown as dashed lines). Listen to check them.
                    </p>
                    <Button
                      size="md"
                      variant="secondary"
                      icon={Sparkles}
                      onClick={() => { dispatch({ type: 'replace', cuts: suggestions }); setSelectedCut(null); }}
                    >
                      {cuts.length > 0 ? 'Replace my cuts with these' : 'Use suggested cuts'}
                    </Button>
                  </div>
                )}

                <p className={hintClass}>
                  Tip: click the sound wave to jump there. Drag a scissors marker to move a cut. Keys: Space play/pause, ← → skip 5s, C add cut.
                </p>

                <PartsList
                  parts={parts}
                  estimateFor={estimateFor}
                  onPlay={(p) => playFrom(p.start)}
                  onName={(i, name) => dispatch({ type: 'name', part: i, name })}
                  onInclude={(i, include) => dispatch({ type: 'include', part: i, include })}
                />
              </>
            )}

            <QualityPicker
              value={quality}
              onChange={chooseQuality}
              shrinkAvailable={supported !== false}
              fastAvailable={fastFits}
              fastHint={
                fastFits
                  ? 'Fastest — no shrinking, original sound. Bigger files; cuts may land a second or two early.'
                  : !fastAvailable
                    ? 'Not available for this video’s format'
                    : 'A part is too big to upload without shrinking'
              }
              originalAvailable={canUploadOriginal && cuts.length === 0}
              originalHint={
                !canUploadOriginal
                  ? `Over ${formatBytes(MAX_UPLOAD_BYTES)}, so it must be shrunk`
                  : cuts.length > 0 ? 'Not available when cutting into parts' : `${formatBytes(file.size)}, may be slow to load for visitors`
              }
            />

            <p className="text-sm text-slate-700">
              Original file: <strong>{formatBytes(file.size)}</strong>
              {includedParts.length > 0 && duration > 0 && (
                <> · After: about <strong>{formatBytes(totalEstimate)}</strong>{includedParts.length > 1 ? ` in ${includedParts.length} videos` : ''}</>
              )}
            </p>
            {tooBig.length > 0 && (
              <Notice tone="warn">
                {tooBig.length === 1 && parts.length === 1 ? 'This video is' : `${tooBig.map((p) => p.name).join(', ')} ${tooBig.length === 1 ? 'is' : 'are'}`}{' '}
                too long to upload in one piece. Add a cut to split it{quality === 'high' ? ', or choose Recommended quality' : ''}.
              </Notice>
            )}
          </>
        ) : (
          <WorkProgress parts={finishedParts} statuses={statuses} phase={phase} doneCount={doneCount} failedCount={failedParts.length} />
        )}
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------------------

function Notice({ tone, children }: { tone: 'warn' | 'info'; children: React.ReactNode }) {
  return (
    <div
      role={tone === 'warn' ? 'alert' : undefined}
      className={cx(
        'flex gap-2 rounded-lg px-3 py-2.5 text-sm',
        tone === 'warn' ? 'bg-amber-50 text-amber-900 ring-1 ring-amber-200' : 'bg-slate-50 text-slate-700 ring-1 ring-slate-200',
      )}
    >
      <AlertTriangle size={18} className="shrink-0 mt-0.5" />
      <div>{children}</div>
    </div>
  );
}

// ---------------------------------------------------------------------------

const PART_COLOURS = ['bg-red-500/10', 'bg-sky-500/10'];

function Timeline({
  duration,
  waveform,
  waveformState,
  waveformProgress,
  cuts,
  parts,
  suggestions,
  selectedCut,
  currentTime,
  onSeek,
  onSelectCut,
  onMoveCut,
  onRemoveCut,
  onAcceptSuggestion,
}: {
  duration: number;
  waveform: Waveform | null;
  waveformState: 'loading' | 'ready' | 'none';
  waveformProgress: number;
  cuts: number[];
  parts: Part[];
  suggestions: number[];
  selectedCut: number | null;
  currentTime: number;
  onSeek: (t: number) => void;
  onSelectCut: (index: number) => void;
  onMoveCut: (index: number, t: number) => void;
  onRemoveCut: (index: number) => void;
  onAcceptSuggestion: (t: number) => void;
}) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [width, setWidth] = useState(0);
  const height = 112;
  const dragRef = useRef<{ kind: 'seek' } | { kind: 'cut'; index: number } | null>(null);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    setWidth(el.clientWidth);
    return () => ro.disconnect();
  }, []);

  // Draw the sound wave.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || width === 0) return;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);
    if (!waveform || duration <= 0) return;

    const { peak, rms } = waveform;
    const n = peak.length;
    let maxPeak = 0;
    for (let i = 0; i < n; i++) if (peak[i] > maxPeak) maxPeak = peak[i];
    const scale = maxPeak > 0 ? 1 / maxPeak : 1;
    const mid = height / 2;
    const amp = height / 2 - 6;
    const barW = 2;
    const gap = 1;
    for (let x = 0; x < width; x += barW + gap) {
      const from = Math.floor(((x / width) * duration) / WAVEFORM_STEP);
      const to = Math.max(from + 1, Math.floor((((x + barW + gap) / width) * duration) / WAVEFORM_STEP));
      let p = 0;
      let r = 0;
      for (let i = from; i < to && i < n; i++) {
        if (peak[i] > p) p = peak[i];
        if (rms[i] > r) r = rms[i];
      }
      const ph = Math.max(1, Math.sqrt(p * scale) * amp);
      const rh = Math.max(1, Math.sqrt(r * scale) * amp);
      ctx.fillStyle = '#cbd5e1'; // slate-300
      ctx.fillRect(x, mid - ph, barW, ph * 2);
      ctx.fillStyle = '#475569'; // slate-600
      ctx.fillRect(x, mid - rh, barW, rh * 2);
    }
  }, [waveform, width, duration]);

  const pct = (t: number) => (duration > 0 ? (t / duration) * 100 : 0);
  const timeAt = (clientX: number) => {
    const rect = wrapRef.current?.getBoundingClientRect();
    if (!rect || rect.width === 0) return 0;
    return Math.max(0, Math.min(duration, ((clientX - rect.left) / rect.width) * duration));
  };

  const onPointerDown = (e: React.PointerEvent) => {
    if (duration <= 0) return;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    dragRef.current = { kind: 'seek' };
    onSeek(timeAt(e.clientX));
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const drag = dragRef.current;
    if (!drag) return;
    if (drag.kind === 'seek') onSeek(timeAt(e.clientX));
    else onMoveCut(drag.index, timeAt(e.clientX));
  };
  const endDrag = () => { dragRef.current = null; };

  const ticks = useMemo(() => {
    if (duration <= 0) return [];
    const steps = [10, 30, 60, 120, 300, 600, 900, 1800];
    const step = steps.find((s) => duration / s <= 8) ?? 3600;
    const out: number[] = [];
    for (let t = 0; t <= duration; t += step) out.push(t);
    return out;
  }, [duration]);

  return (
    <div>
      <div
        ref={wrapRef}
        className="relative rounded-lg bg-slate-50 ring-1 ring-slate-200 select-none touch-none cursor-pointer overflow-hidden"
        style={{ height }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        aria-label="Sound wave. Click to jump to a point in the video."
      >
        {/* Part shading + labels */}
        {parts.map((p) => (
          <div
            key={p.index}
            className={cx(
              'absolute top-0 bottom-0 pointer-events-none',
              p.include ? PART_COLOURS[p.index % 2] : 'bg-slate-300/50 [background-image:repeating-linear-gradient(45deg,transparent,transparent_6px,rgba(100,116,139,.18)_6px,rgba(100,116,139,.18)_12px)]',
            )}
            style={{ left: `${pct(p.start)}%`, width: `${pct(p.end - p.start)}%` }}
          />
        ))}

        <canvas ref={canvasRef} className="absolute inset-0 w-full h-full pointer-events-none" />

        {parts.length > 1 &&
          parts.map((p) => (
            <span
              key={`l-${p.index}`}
              className={cx(
                'absolute bottom-1 ml-1.5 px-1.5 py-px rounded text-[10px] font-bold uppercase tracking-wide whitespace-nowrap pointer-events-none shadow-sm ring-1',
                p.include ? 'bg-white/90 text-slate-700 ring-slate-200' : 'bg-slate-100/95 text-slate-500 ring-slate-300',
              )}
              style={{ left: `${pct(p.start)}%` }}
            >
              {p.include ? `Part ${p.index + 1}` : `Part ${p.index + 1} · skipped`}
            </span>
          ))}

        {waveformState !== 'ready' && (
          <div className="absolute inset-0 flex items-center justify-center gap-2 text-sm text-slate-500 pointer-events-none">
            {waveformState === 'loading' ? (
              <><Loader2 size={16} className="animate-spin" /> Reading the sound… {Math.round(waveformProgress * 100)}%</>
            ) : (
              'No sound wave for this video — use the preview to find the spots'
            )}
          </div>
        )}

        {/* Suggested (not yet used) cut spots */}
        {suggestions.map((t) => (
          <button
            key={`s-${t}`}
            type="button"
            title={`Suggested cut at ${formatTime(t)} — click to add`}
            aria-label={`Add suggested cut at ${formatTime(t)}`}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={() => onAcceptSuggestion(t)}
            className={cx('absolute top-0 bottom-0 w-4 -translate-x-1/2 group', focusRing)}
            style={{ left: `${pct(t)}%` }}
          >
            <span className="absolute left-1/2 top-0 bottom-0 border-l-2 border-dashed border-amber-500/80 group-hover:border-amber-600" />
          </button>
        ))}

        {/* Playhead */}
        <div className="absolute top-0 bottom-0 w-0.5 bg-red-600 pointer-events-none" style={{ left: `${pct(currentTime)}%` }}>
          <span className="absolute -top-0.5 left-1/2 -translate-x-1/2 w-0 h-0 border-x-[6px] border-x-transparent border-t-[8px] border-t-red-600" />
        </div>

        {/* Cut markers */}
        {cuts.map((t, i) => {
          const selected = selectedCut === i;
          return (
            <div
              key={`c-${i}`}
              role="slider"
              tabIndex={0}
              aria-label={`Cut ${i + 1} at ${formatTime(t)}. Arrow keys move it, Delete removes it.`}
              aria-valuemin={0}
              aria-valuemax={Math.round(duration)}
              aria-valuenow={Math.round(t)}
              aria-valuetext={formatTime(t, true)}
              className={cx('absolute top-0 bottom-0 w-6 -translate-x-1/2 cursor-ew-resize z-10 group', focusRing)}
              style={{ left: `${pct(t)}%` }}
              onPointerDown={(e) => {
                e.stopPropagation();
                wrapRef.current?.setPointerCapture(e.pointerId);
                dragRef.current = { kind: 'cut', index: i };
                onSelectCut(i);
              }}
              onKeyDown={(e) => {
                const step = e.shiftKey ? 0.1 : 1;
                if (e.key === 'ArrowLeft') { e.preventDefault(); onMoveCut(i, t - step); }
                else if (e.key === 'ArrowRight') { e.preventDefault(); onMoveCut(i, t + step); }
                else if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); onRemoveCut(i); }
              }}
              onFocus={() => { if (!selected) onSelectCut(i); }}
            >
              <span className={cx('absolute left-1/2 -translate-x-1/2 top-0 bottom-0 w-0.5', selected ? 'bg-red-700' : 'bg-slate-800 group-hover:bg-red-700')} />
              <span
                className={cx(
                  'absolute left-1/2 -translate-x-1/2 top-1 h-6 w-6 rounded-full flex items-center justify-center shadow ring-2 ring-white',
                  selected ? 'bg-red-700 text-white' : 'bg-slate-800 text-white group-hover:bg-red-700',
                )}
              >
                <Scissors size={13} />
              </span>
            </div>
          );
        })}
      </div>

      {/* Time ruler */}
      <div className="relative h-5 mt-1 text-[10px] tabular-nums text-slate-500">
        {ticks.map((t) => (
          <span
            key={t}
            className={cx('absolute top-0', t === 0 ? '' : '-translate-x-1/2')}
            style={{ left: `${pct(t)}%`, display: t > 0 && pct(t) > 96 ? 'none' : undefined }}
          >
            {formatTime(t)}
          </span>
        ))}
        <span className="absolute top-0 right-0">{formatTime(duration)}</span>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------

function PartsList({
  parts,
  estimateFor,
  onPlay,
  onName,
  onInclude,
}: {
  parts: Part[];
  estimateFor: (p: Part) => number;
  onPlay: (p: Part) => void;
  onName: (index: number, name: string) => void;
  onInclude: (index: number, include: boolean) => void;
}) {
  if (parts.length < 2) {
    return (
      <p className="text-sm text-slate-600 rounded-lg bg-slate-50 ring-1 ring-slate-200 px-3 py-2.5">
        No cuts yet, so this will upload as <strong>one video</strong>. To split it, play to where a piece ends and press <strong>Add cut here</strong>.
      </p>
    );
  }
  return (
    <div>
      <p className={labelClass}>Your videos ({parts.filter((p) => p.include).length} of {parts.length} will be uploaded)</p>
      <ul className="space-y-1.5">
        {parts.map((p) => {
          const est = estimateFor(p);
          return (
            <li
              key={p.index}
              className={cx(
                'flex flex-wrap sm:flex-nowrap items-center gap-2 rounded-lg border px-2.5 py-2',
                p.include ? 'border-slate-200 bg-white' : 'border-dashed border-slate-300 bg-slate-50',
              )}
            >
              <label className="flex items-center gap-2 shrink-0 cursor-pointer">
                <input
                  type="checkbox"
                  className="h-5 w-5 accent-red-700 cursor-pointer"
                  checked={p.include}
                  onChange={(e) => onInclude(p.index, e.target.checked)}
                  aria-label={`Upload part ${p.index + 1}`}
                />
                <span className="text-xs font-bold text-slate-700 w-12">Part {p.index + 1}</span>
              </label>
              <input
                type="text"
                className={cx(inputClass, 'flex-1 min-w-[10rem]', !p.include && 'opacity-60')}
                value={p.name}
                onChange={(e) => onName(p.index, e.target.value)}
                aria-label={`Name for part ${p.index + 1}`}
                placeholder="Name of this piece"
              />
              <span className="text-xs tabular-nums text-slate-600 whitespace-nowrap">
                {formatTime(p.start)}–{formatTime(p.end)} · {formatTime(p.end - p.start)}
              </span>
              <span className={cx('text-xs tabular-nums whitespace-nowrap', est > MAX_UPLOAD_BYTES ? 'text-red-700 font-semibold' : 'text-slate-500')}>
                ~{formatBytes(est)}
              </span>
              <Button size="sm" icon={Play} onClick={() => onPlay(p)} aria-label={`Play part ${p.index + 1}`}>
                Play
              </Button>
            </li>
          );
        })}
      </ul>
      {parts.some((p) => !p.include) && <p className={cx(hintClass, 'mt-1')}>Unticked parts (like warm-ups or talking) won’t be uploaded.</p>}
    </div>
  );
}

// ---------------------------------------------------------------------------

function QualityPicker({
  value,
  onChange,
  shrinkAvailable,
  fastAvailable,
  fastHint,
  originalAvailable,
  originalHint,
}: {
  value: QualityChoice;
  onChange: (q: QualityChoice) => void;
  shrinkAvailable: boolean;
  fastAvailable: boolean;
  fastHint: string;
  originalAvailable: boolean;
  originalHint: string;
}) {
  const options: { value: QualityChoice; label: string; detail: string; disabled: boolean }[] = [
    { value: 'fast', label: 'Fast (no shrinking)', detail: fastHint, disabled: !fastAvailable },
    { value: 'recommended', label: QUALITY_PRESETS.recommended.label, detail: QUALITY_PRESETS.recommended.detail, disabled: !shrinkAvailable },
    { value: 'high', label: QUALITY_PRESETS.high.label, detail: QUALITY_PRESETS.high.detail, disabled: !shrinkAvailable },
    { value: 'original', label: 'Upload unchanged', detail: originalHint, disabled: !originalAvailable },
  ];
  return (
    <fieldset>
      <legend className={labelClass}>Quality</legend>
      <div className="grid gap-2 sm:grid-cols-2">
        {options.map((o) => (
          <label
            key={o.value}
            className={cx(
              'flex gap-2 rounded-lg border px-3 py-2.5 transition-colors',
              o.disabled ? 'opacity-50 cursor-not-allowed border-slate-200' : 'cursor-pointer',
              !o.disabled && value === o.value ? 'border-red-600 bg-red-50/60 ring-1 ring-red-600' : !o.disabled && 'border-slate-200 hover:border-slate-400',
            )}
          >
            <input
              type="radio"
              name="video-quality"
              className="mt-0.5 h-4 w-4 accent-red-700"
              checked={value === o.value}
              disabled={o.disabled}
              onChange={() => onChange(o.value)}
            />
            <span>
              <span className="block text-sm font-semibold text-slate-900">{o.label}</span>
              <span className="block text-xs text-slate-600">{o.detail}</span>
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

// ---------------------------------------------------------------------------

function WorkProgress({
  parts,
  statuses,
  phase,
  doneCount,
  failedCount,
}: {
  parts: Part[];
  statuses: Record<number, PartStatus>;
  phase: Phase;
  doneCount: number;
  failedCount: number;
}) {
  const fractionOf = (s: PartStatus) =>
    s.state === 'done' ? 1 : s.state === 'shrinking' ? s.progress * 0.85 : s.state === 'uploading' ? 0.85 + s.progress * 0.15 : 0;
  const overall = parts.length ? parts.reduce((sum, p) => sum + fractionOf(statuses[p.index]), 0) / parts.length : 0;

  return (
    <div className="space-y-4">
      {phase === 'working' ? (
        <div>
          <div className="flex items-baseline justify-between mb-1.5">
            <p className="text-sm font-semibold text-slate-900">Working on it… {Math.round(overall * 100)}%</p>
            <p className={hintClass}>Keep this tab open until it’s finished.</p>
          </div>
          <div className="h-3 rounded-full bg-slate-100 overflow-hidden ring-1 ring-inset ring-slate-200">
            <div className="h-full bg-red-700 transition-[width] duration-300" style={{ width: `${overall * 100}%` }} />
          </div>
        </div>
      ) : failedCount === 0 ? (
        <div className="flex items-center gap-3 rounded-lg bg-emerald-50 ring-1 ring-emerald-200 px-4 py-3">
          <CheckCircle2 size={24} className="text-emerald-600 shrink-0" />
          <p className="text-sm text-emerald-900">
            <strong>All done!</strong> {doneCount === 1 ? 'Your video was added.' : `${doneCount} videos were added.`} Remember to save the page.
          </p>
        </div>
      ) : (
        <Notice tone="warn">
          {doneCount > 0 ? `${doneCount} uploaded. ` : ''}
          {failedCount} didn’t finish — see below. You can try again.
        </Notice>
      )}

      <ul className="space-y-1.5">
        {parts.map((p) => {
          const s = statuses[p.index];
          return (
            <li key={p.index} className="flex items-center gap-3 rounded-lg border border-slate-200 bg-white px-3 py-2">
              <StatusIcon status={s} />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium text-slate-900 truncate">{p.name}</p>
                <p className={cx('text-xs', s.state === 'failed' ? 'text-red-700' : 'text-slate-500')}>{statusText(s)}</p>
              </div>
              {(s.state === 'shrinking' || s.state === 'uploading') && (
                <div className="w-24 h-1.5 rounded-full bg-slate-100 overflow-hidden shrink-0">
                  <div className="h-full bg-red-600 transition-[width] duration-300" style={{ width: `${s.progress * 100}%` }} />
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function StatusIcon({ status }: { status: PartStatus }) {
  switch (status.state) {
    case 'done':
      return <CheckCircle2 size={20} className="text-emerald-600 shrink-0" />;
    case 'failed':
      return <XCircle size={20} className="text-red-600 shrink-0" />;
    case 'stopped':
      return <XCircle size={20} className="text-slate-400 shrink-0" />;
    case 'waiting':
      return <span className="h-5 w-5 rounded-full border-2 border-slate-300 shrink-0" />;
    default:
      return <Loader2 size={20} className="animate-spin text-red-700 shrink-0" />;
  }
}

function statusText(s: PartStatus): string {
  switch (s.state) {
    case 'waiting': return 'Waiting…';
    case 'shrinking': return `${s.fast ? 'Cutting' : 'Shrinking'}… ${Math.round(s.progress * 100)}%`;
    case 'uploading': return `Uploading… ${Math.round(s.progress * 100)}%`;
    case 'done': return 'Uploaded';
    case 'failed': return s.message;
    case 'stopped': return 'Stopped';
  }
}
