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
  type InputVideoTrack,
  Mp4OutputFormat,
  Output,
  Quality,
  canEncodeAudio,
  canEncodeVideo,
} from 'mediabunny';

/** Largest video the server accepts (keep in sync with MAX_VIDEO_SIZE in app/actions/r2-upload.ts). */
export const MAX_UPLOAD_BYTES = 250 * 1024 * 1024;

export type QualityPreset = 'recommended' | 'high';

/** Every quality choice: a shrink preset, or `fast` (cut without re-encoding). */
export type ExportMode = QualityPreset | 'fast';

export const QUALITY_PRESETS: Record<QualityPreset, { label: string; detail: string; shortSide: number; videoBitrate: number }> = {
  recommended: { label: 'Recommended', detail: 'Smaller file, good on phones and laptops (720p)', shortSide: 720, videoBitrate: 2_500_000 },
  high: { label: 'Higher quality', detail: 'Sharper, about twice the size (1080p)', shortSide: 1080, videoBitrate: 5_000_000 },
};

/** Music needs more than speech: below this, cymbals and brass start to sound harsh. */
const AUDIO_BITRATE = 192_000;
const MAX_FRAME_RATE = 30;

/** Seconds of audio summarised by one waveform value. */
export const WAVEFORM_STEP = 0.1;

export interface VideoInfo {
  duration: number;
  width: number;
  height: number;
  hasAudio: boolean;
  /** Video codec, e.g. 'avc' (H.264) or 'hevc'; null if unknown. */
  videoCodec: string | null;
  /** Audio codec, e.g. 'aac'; null if none or unknown. */
  audioCodec: string | null;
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
      videoCodec: video?.codec ?? null,
      audioCodec: audio?.codec ?? null,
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

/**
 * Whether parts can be cut without re-encoding (`fast` mode). Only H.264 video with AAC (or no) sound:
 * those play in every browser. HEVC (iPhone "High Efficiency") doesn't, so it still gets shrunk.
 */
export function canCutWithoutShrinking(info: Pick<VideoInfo, 'videoCodec' | 'audioCodec' | 'hasAudio'> | null): boolean {
  if (!info) return false;
  return info.videoCodec === 'avc' && (!info.hasAudio || info.audioCodec === 'aac');
}

/** Rough size of a part cut without re-encoding: the original's average rate times its length. */
export function estimateFastPartBytes(seconds: number, fileBytes: number, duration: number): number {
  if (duration <= 0) return fileBytes;
  return Math.round((fileBytes / duration) * seconds);
}

export class VideoPrepError extends Error {}

export function isCancelError(err: unknown): boolean {
  return err instanceof ConversionCanceledError || (err instanceof DOMException && err.name === 'AbortError');
}

/**
 * Whether this device can both decode the source and encode H.264 in hardware. Chrome treats
 * `prefer-hardware` as "hardware only" and fails without it, so only ask for it when it's there.
 */
async function hardwareAvailable(videoTrack: InputVideoTrack, width: number, height: number, bitrate: number): Promise<boolean> {
  try {
    const decoderConfig = await videoTrack.getDecoderConfig();
    if (!decoderConfig) return false;
    const even = (n: number) => Math.max(2, n - (n % 2));
    const [dec, enc] = await Promise.all([
      VideoDecoder.isConfigSupported({ ...decoderConfig, hardwareAcceleration: 'prefer-hardware' }),
      VideoEncoder.isConfigSupported({
        codec: 'avc1.640028', // H.264 High profile, level 4.0 (up to 1080p30)
        width: even(width),
        height: even(height),
        bitrate,
        hardwareAcceleration: 'prefer-hardware',
      }),
    ]);
    return Boolean(dec.supported && enc.supported);
  } catch {
    return false;
  }
}

/** Sets up a re-encode to H.264 at the preset's size, frame rate and bitrate. */
async function initShrink(
  input: Input,
  output: Output,
  videoTrack: InputVideoTrack,
  start: number,
  end: number,
  preset: QualityPreset,
): Promise<Conversion> {
  const { shortSide, videoBitrate } = QUALITY_PRESETS[preset];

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
  const resize = Math.min(w, h) > shortSide ? (landscape ? { height: shortSide } : { width: shortSide }) : {};
  const outW = Math.min(w, h) > shortSide ? (landscape ? Math.round((w * shortSide) / h) : shortSide) : w;
  const outH = Math.min(w, h) > shortSide ? (landscape ? shortSide : Math.round((h * shortSide) / w)) : h;
  const hardwareAcceleration = (await hardwareAvailable(videoTrack, outW, outH, videoBitrate)) ? 'prefer-hardware' : 'no-preference';

  return Conversion.init({
    input,
    output,
    tracks: 'primary',
    trim: { start, end },
    video: {
      codec: 'avc',
      ...resize,
      ...(frameRate ? { frameRate } : {}),
      quality: new Quality({ bitrate: videoBitrate }),
      // The graphics chip's decoder/encoder, where there is one: much faster than software.
      hardwareAcceleration,
      forceTranscode: true,
    },
    // AAC sound (what phones record) is copied untouched. Anything else becomes AAC at a bitrate
    // high enough for music (setting a bitrate forces a re-encode, so only set it when needed).
    audio: (track) => (track.codec === 'aac' ? { codec: 'aac' } : { codec: 'aac', bitrate: AUDIO_BITRATE }),
    showWarnings: false,
  });
}

/**
 * Trims a video to `start`–`end` into a new MP4 file.
 * With a shrink preset it re-encodes to H.264 at that size; with `fast` it copies the original
 * video and sound untouched (seconds instead of minutes), starting at the key frame just before `start`.
 */
export async function exportPart(
  file: Blob,
  {
    start,
    end,
    preset,
    fileName,
  }: { start: number; end: number; preset: ExportMode; fileName: string },
  onProgress?: (fraction: number) => void,
  signal?: AbortSignal,
): Promise<File> {
  if (signal?.aborted) throw new DOMException('Canceled', 'AbortError');
  const fast = preset === 'fast';
  if (!fast) await ensureAacEncoder();

  const input = openInput(file);
  try {
    const videoTrack = await input.getPrimaryVideoTrack();
    if (!videoTrack) throw new VideoPrepError('This file has no video in it.');

    const output = new Output({
      format: new Mp4OutputFormat({ fastStart: 'in-memory' }),
      target: new BufferTarget(),
    });

    const conversion = fast
      ? await Conversion.init({
          input,
          output,
          tracks: 'primary',
          trim: { start, end },
          // Copy only: never fall back to a slow re-encode. Start at the key frame before `start`.
          copy: { mode: 'forced', boundaryPolicy: 'expand' },
          video: { codec: 'avc' },
          audio: { codec: 'aac' },
          showWarnings: false,
        })
      : await initShrink(input, output, videoTrack, start, end, preset);

    // Audio alone would still be a "valid" conversion, so check the video survived too.
    const videoProblem = conversion.discardedTracks.find((d) => d.track.type === 'video');
    if (!conversion.isValid || videoProblem) {
      if (videoProblem) console.warn('[video-processing] video track discarded:', videoProblem.reason);
      if (fast) throw new VideoPrepError('This video can’t be cut without shrinking. Choose Recommended quality instead.');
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
