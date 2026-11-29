/**
 * In-browser video preparation: shrink big phone recordings and cut them into parts
 * before upload. Built on Mediabunny (WebCodecs), which reads the File in chunks
 * (never the whole 1 GB in memory) and uses the device's hardware video encoder.
 *
 * Load this module with `import()` only where it's needed; Mediabunny is large.
 */
import {
  ALL_FORMATS,
  AudioSampleSink,
  BlobSource,
  BufferTarget,
  Conversion,
  ConversionCanceledError,
  Input,
  Mp4OutputFormat,
  Output,
  Quality,
  canEncodeAudio,
  canEncodeVideo,
} from 'mediabunny';

/** Largest video the server accepts (keep in sync with MAX_VIDEO_SIZE in app/actions/r2-upload.ts). */
export const MAX_UPLOAD_BYTES = 250 * 1024 * 1024;

export type QualityPreset = 'recommended' | 'high';

export const QUALITY_PRESETS: Record<QualityPreset, { label: string; detail: string; shortSide: number; videoBitrate: number }> = {
  recommended: { label: 'Recommended', detail: 'Smaller file, good on phones and laptops (720p)', shortSide: 720, videoBitrate: 2_500_000 },
  high: { label: 'Higher quality', detail: 'Sharper, about twice the size (1080p)', shortSide: 1080, videoBitrate: 5_000_000 },
};

const AUDIO_BITRATE = 128_000;
const MAX_FRAME_RATE = 30;

/** Seconds of audio summarised by one waveform value. */
export const WAVEFORM_STEP = 0.1;

export interface VideoInfo {
  duration: number;
  width: number;
  height: number;
  hasAudio: boolean;
}

export interface Waveform {
  /** Loudness (RMS, 0–1) for each WAVEFORM_STEP-second window. */
  rms: Float32Array;
  /** Peak level (0–1) for each window. */
  peak: Float32Array;
}

let aacFallbackRegistered = false;

/** Whether this browser can shrink videos (needs WebCodecs with an H.264 encoder). */
export async function canProcessVideo(): Promise<boolean> {
  if (typeof window === 'undefined' || typeof VideoEncoder === 'undefined' || typeof VideoDecoder === 'undefined') {
    return false;
  }
  try {
    return await canEncodeVideo('avc', { width: 1280, height: 720, bitrate: QUALITY_PRESETS.recommended.videoBitrate });
  } catch {
    return false;
  }
}

/** If the browser has no AAC encoder of its own (e.g. Firefox, Chrome on Linux), use the WASM one. */
async function ensureAacEncoder(): Promise<void> {
  if (aacFallbackRegistered) return;
  if (await canEncodeAudio('aac').catch(() => false)) return;
  const { registerAacEncoder } = await import('@mediabunny/aac-encoder');
  registerAacEncoder();
  aacFallbackRegistered = true;
}

function openInput(file: Blob): Input {
  return new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
}

export async function readVideoInfo(file: Blob): Promise<VideoInfo> {
  const input = openInput(file);
  try {
    const video = await input.getPrimaryVideoTrack();
    const audio = await input.getPrimaryAudioTrack();
    const duration = await input.computeDuration();
    return {
      duration,
      width: video?.displayWidth ?? 0,
      height: video?.displayHeight ?? 0,
      hasAudio: Boolean(audio),
    };
  } finally {
    input.dispose();
  }
}

/**
 * Decodes the audio track in a stream and returns a loudness value per WAVEFORM_STEP seconds.
 * Returns null when the video has no (decodable) audio.
 */
export async function computeWaveform(
  file: Blob,
  duration: number,
  onProgress?: (fraction: number) => void,
  signal?: AbortSignal,
): Promise<Waveform | null> {
  const input = openInput(file);
  try {
    const track = await input.getPrimaryAudioTrack();
    if (!track || !(await track.canDecode())) return null;

    const windows = Math.max(1, Math.ceil(duration / WAVEFORM_STEP));
    const sumSquares = new Float64Array(windows);
    const counts = new Uint32Array(windows);
    const peak = new Float32Array(windows);
    let buffer = new Float32Array(0);
    let lastReport = 0;

    const sink = new AudioSampleSink(track);
    for await (const sample of sink.samples()) {
      if (signal?.aborted) {
        sample.close();
        break;
      }
      const frames = sample.numberOfFrames;
      if (buffer.length < frames) buffer = new Float32Array(frames);
      // The first channel is plenty for a loudness picture and halves the work.
      sample.copyTo(buffer, { planeIndex: 0, format: 'f32-planar' });
      const rate = sample.sampleRate;
      const start = sample.timestamp;
      sample.close();

      for (let i = 0; i < frames; i++) {
        const w = Math.floor((start + i / rate) / WAVEFORM_STEP);
        if (w < 0 || w >= windows) continue;
        const v = buffer[i];
        sumSquares[w] += v * v;
        counts[w]++;
        const a = v < 0 ? -v : v;
        if (a > peak[w]) peak[w] = a;
      }

      if (onProgress && start - lastReport > 5) {
        lastReport = start;
        onProgress(Math.min(1, start / duration));
      }
    }
    if (signal?.aborted) return null;

    const rms = new Float32Array(windows);
    for (let w = 0; w < windows; w++) rms[w] = counts[w] ? Math.sqrt(sumSquares[w] / counts[w]) : 0;
    onProgress?.(1);
    return { rms, peak };
  } finally {
    input.dispose();
  }
}

function percentile(sorted: Float32Array, p: number): number {
  if (sorted.length === 0) return 0;
  const i = Math.min(sorted.length - 1, Math.max(0, Math.round(p * (sorted.length - 1))));
  return sorted[i];
}

/**
 * Suggests cut points (in seconds) at quiet stretches, e.g. the pause between pieces
 * after the applause dies down. A starting point only: the person reviews each one.
 */
export function suggestCuts(
  rms: Float32Array,
  duration: number,
  { minQuiet = 2.5, minPart = 30, edgeMargin = 10 }: { minQuiet?: number; minPart?: number; edgeMargin?: number } = {},
): number[] {
  const n = rms.length;
  if (n === 0 || duration < minPart * 2) return [];

  // Loudness in dB, smoothed over ~1 s so single beats or coughs don't count.
  const db = new Float32Array(n);
  for (let i = 0; i < n; i++) db[i] = 20 * Math.log10(rms[i] + 1e-6);
  const half = Math.round(0.5 / WAVEFORM_STEP);
  const smooth = new Float32Array(n);
  let acc = 0;
  for (let i = 0; i < n + half; i++) {
    if (i < n) acc += db[i];
    if (i - 2 * half - 1 >= 0) acc -= db[i - 2 * half - 1];
    const centre = i - half;
    if (centre >= 0 && centre < n) {
      const lo = Math.max(0, centre - half);
      const hi = Math.min(n - 1, centre + half);
      smooth[centre] = acc / (hi - lo + 1);
    }
  }

  // Breaks are a small share of a concert, so the quiet "floor" is a very low percentile,
  // compared against typical (median) loudness.
  const sorted = Float32Array.from(smooth).sort();
  const floor = percentile(sorted, 0.02);
  const typical = percentile(sorted, 0.5);
  if (typical - floor < 10) return []; // Barely any dynamic range: no reliable quiet gaps.
  // Close to the floor, and always well below normal playing so quiet passages aren't cut.
  const threshold = Math.min(floor + Math.max(6, 0.3 * (typical - floor)), typical - 10);

  const candidates: { time: number; score: number }[] = [];
  let runStart = -1;
  for (let i = 0; i <= n; i++) {
    const quiet = i < n && smooth[i] <= threshold;
    if (quiet && runStart < 0) runStart = i;
    if (!quiet && runStart >= 0) {
      const len = (i - runStart) * WAVEFORM_STEP;
      if (len >= minQuiet) {
        const time = ((runStart + i) / 2) * WAVEFORM_STEP;
        if (time > edgeMargin && time < duration - edgeMargin) {
          // Longer and quieter gaps are more likely to be real breaks between pieces.
          let sum = 0;
          for (let j = runStart; j < i; j++) sum += smooth[j];
          const depth = threshold - sum / (i - runStart);
          candidates.push({ time, score: len + depth * 0.2 });
        }
      }
      runStart = -1;
    }
  }

  const accepted: number[] = [];
  for (const c of candidates.sort((a, b) => b.score - a.score)) {
    if (c.time < minPart || c.time > duration - minPart) continue;
    if (accepted.every((t) => Math.abs(t - c.time) >= minPart)) accepted.push(c.time);
  }
  return accepted.sort((a, b) => a - b).map((t) => Math.round(t * 10) / 10);
}

/** Rough output size for a part, so people can see it will fit before they start. */
export function estimatePartBytes(seconds: number, preset: QualityPreset, info?: Pick<VideoInfo, 'width' | 'height'>): number {
  let videoBitrate = QUALITY_PRESETS[preset].videoBitrate;
  if (info && info.width && info.height) {
    // Smaller-than-target sources aren't upscaled, so scale the estimate down with them.
    const shortSide = Math.min(info.width, info.height);
    const target = QUALITY_PRESETS[preset].shortSide;
    if (shortSide < target) videoBitrate *= (shortSide / target) ** 2;
  }
  return Math.round(((videoBitrate + AUDIO_BITRATE) * seconds) / 8);
}

export class VideoPrepError extends Error {}

export function isCancelError(err: unknown): boolean {
  return err instanceof ConversionCanceledError || (err instanceof DOMException && err.name === 'AbortError');
}

/** Shrinks (and trims to `start`–`end`) a video into a new H.264 MP4 file. */
export async function exportPart(
  file: Blob,
  {
    start,
    end,
    preset,
    fileName,
  }: { start: number; end: number; preset: QualityPreset; fileName: string },
  onProgress?: (fraction: number) => void,
  signal?: AbortSignal,
): Promise<File> {
  if (signal?.aborted) throw new DOMException('Canceled', 'AbortError');
  await ensureAacEncoder();

  const { shortSide, videoBitrate } = QUALITY_PRESETS[preset];
  const input = openInput(file);
  try {
    const videoTrack = await input.getPrimaryVideoTrack();
    if (!videoTrack) throw new VideoPrepError('This file has no video in it.');

    let frameRate: number | undefined;
    try {
      const stats = await videoTrack.computePacketStats(120);
      if (stats.averagePacketRate > MAX_FRAME_RATE + 1) frameRate = MAX_FRAME_RATE;
    } catch {
      // Unknown frame rate: keep the original.
    }

    const w = videoTrack.displayWidth;
    const h = videoTrack.displayHeight;
    const landscape = w >= h;
    const resize =
      Math.min(w, h) > shortSide ? (landscape ? { height: shortSide } : { width: shortSide }) : {};

    const output = new Output({
      format: new Mp4OutputFormat({ fastStart: 'in-memory' }),
      target: new BufferTarget(),
    });

    const conversion = await Conversion.init({
      input,
      output,
      tracks: 'primary',
      trim: { start, end },
      video: {
        codec: 'avc',
        ...resize,
        ...(frameRate ? { frameRate } : {}),
        quality: new Quality({ bitrate: videoBitrate }),
        forceTranscode: true,
      },
      // AAC sound (what phones record) is copied untouched; anything else becomes AAC.
      audio: { codec: 'aac' },
      showWarnings: false,
    });

    // Audio alone would still be a "valid" conversion, so check the video survived too.
    const videoProblem = conversion.discardedTracks.find((d) => d.track.type === 'video');
    if (!conversion.isValid || videoProblem) {
      if (videoProblem) console.warn('[video-processing] video track discarded:', videoProblem.reason);
      if (videoProblem?.reason === 'undecodable_source_codec') {
        throw new VideoPrepError("This browser can't read this video's format. Try again in Chrome, Edge or Safari.");
      }
      throw new VideoPrepError("This browser can't shrink this video. Try again in Chrome, Edge or Safari.");
    }

    const onAbort = () => { void conversion.cancel(); };
    signal?.addEventListener('abort', onAbort, { once: true });
    if (onProgress) conversion.onProgress = (p) => onProgress(p);
    try {
      await conversion.execute();
    } finally {
      signal?.removeEventListener('abort', onAbort);
    }

    const buffer = (output.target as BufferTarget).buffer;
    if (!buffer) throw new VideoPrepError('Shrinking the video failed.');
    return new File([buffer], fileName, { type: 'video/mp4' });
  } finally {
    input.dispose();
  }
}

export function formatTime(seconds: number, withTenths = false): string {
  const s = Math.max(0, seconds);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = withTenths ? (s % 60).toFixed(1).padStart(4, '0') : Math.floor(s % 60).toString().padStart(2, '0');
  return h > 0 ? `${h}:${m.toString().padStart(2, '0')}:${sec}` : `${m}:${sec}`;
}

export function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
  if (bytes >= 1024 * 1024) return `${Math.round(bytes / (1024 * 1024))} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}
