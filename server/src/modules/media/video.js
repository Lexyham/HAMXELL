import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const run = promisify(execFile);

export class VideoRejected extends Error {
  constructor(message) { super(message); this.name = 'VideoRejected'; }
}

export function sniffVideo(buf) {
  if (buf.length > 16 && buf.subarray(4, 8).toString('latin1') === 'ftyp') return 'mp4';
  if (buf.length > 16 && buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) return 'webm';
  return null;
}

const SCALE = "scale='min(1280,trunc(iw/2)*2)':-2";

export function createVideoTools({ ffmpegPath = 'ffmpeg', ffprobePath = 'ffprobe', timeoutMs = 180_000, maxSeconds = 180, maxDim = 4096, maxAudioSeconds = 900 } = {}) {
  let availability = null;
  const exec = (bin, args, timeout = timeoutMs) => run(bin, args, { timeout, killSignal: 'SIGKILL', maxBuffer: 8 * 1024 * 1024, windowsHide: true });
  const tools = {
    async available() {
      if (availability === null) {
        availability = Promise.all([exec(ffmpegPath, ['-version'], 10_000), exec(ffprobePath, ['-version'], 10_000)]).then(() => true, () => false);
      }
      return availability;
    },
    async probe(file) {
      let out;
      try {
        out = await exec(ffprobePath, ['-v', 'error', '-protocol_whitelist', 'file', '-print_format', 'json', '-show_format', '-show_streams', file], 30_000);
      } catch { throw new VideoRejected('The file could not be read as a video'); }
      let info;
      try { info = JSON.parse(out.stdout); } catch { throw new VideoRejected('The file could not be read as a video'); }
      const format = String(info.format?.format_name ?? '');
      if (!/(^|,)(mov|matroska|webm)(,|$)/.test(format)) throw new VideoRejected('Only MP4, MOV and WebM videos are accepted');
      const streams = Array.isArray(info.streams) ? info.streams : [];
      if (streams.length > 8) throw new VideoRejected('The video has too many streams');
      const v = streams.find((s) => s.codec_type === 'video' && !s.disposition?.attached_pic);
      if (!v) throw new VideoRejected('The file has no video track');
      const width = Number(v.width); const height = Number(v.height);
      if (!(width > 0 && height > 0) || width > maxDim || height > maxDim) throw new VideoRejected(`Video dimensions must be at most ${maxDim} pixels`);
      const seconds = Number(info.format?.duration ?? v.duration);
      if (!Number.isFinite(seconds) || seconds <= 0) throw new VideoRejected('The video has no readable duration');
      if (seconds > maxSeconds) throw new VideoRejected(`Video must be at most ${maxSeconds} seconds long`);
      return { width, height, durationMs: Math.round(seconds * 1000), hasAudio: streams.some((s) => s.codec_type === 'audio') };
    },
    async transcode(input, output) {
      await exec(ffmpegPath, ['-nostdin', '-y', '-v', 'error', '-protocol_whitelist', 'file', '-i', input, '-t', String(maxSeconds),
        '-map', '0:v:0', '-map', '0:a:0?', '-vf', `${SCALE},format=yuv420p`, '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '27',
        '-c:a', 'aac', '-b:a', '96k', '-ac', '2', '-map_metadata', '-1', '-movflags', '+faststart', '-threads', '2', output]);
    },
    /** Audio-only files. Cover art (an attached picture) is tolerated and dropped on transcode. */
    async probeAudio(file) {
      let info;
      try {
        const out = await exec(ffprobePath, ['-v', 'error', '-protocol_whitelist', 'file', '-print_format', 'json', '-show_format', '-show_streams', file], 30_000);
        info = JSON.parse(out.stdout);
      } catch { throw new VideoRejected('The file could not be read as audio'); }
      const format = String(info.format?.format_name ?? '');
      if (!/(^|,)(mp3|ogg|wav|flac|mov|mp4|m4a|matroska|webm)(,|$)/.test(format)) throw new VideoRejected('Only MP3, M4A, OGG, FLAC, WAV and WebM audio is accepted');
      const streams = Array.isArray(info.streams) ? info.streams : [];
      if (streams.length > 8) throw new VideoRejected('The file has too many streams');
      if (streams.some((s) => s.codec_type === 'video' && !s.disposition?.attached_pic)) throw new VideoRejected('The file contains video; upload it as a video instead');
      if (!streams.some((s) => s.codec_type === 'audio')) throw new VideoRejected('The file has no audio track');
      const seconds = Number(info.format?.duration);
      if (!Number.isFinite(seconds) || seconds <= 0) throw new VideoRejected('The audio has no readable duration');
      if (seconds > maxAudioSeconds) throw new VideoRejected(`Audio must be at most ${maxAudioSeconds} seconds long`);
      return { durationMs: Math.round(seconds * 1000) };
    },
    async transcodeAudio(input, output) {
      await exec(ffmpegPath, ['-nostdin', '-y', '-v', 'error', '-protocol_whitelist', 'file', '-i', input, '-t', String(maxAudioSeconds), '-map', '0:a:0', '-vn',
        '-c:a', 'aac', '-b:a', '128k', '-ac', '2', '-map_metadata', '-1', '-movflags', '+faststart', '-threads', '2', output]);
    },
    async poster(input, output, atMs) {
      const at = Math.max(0, Math.min(atMs / 1000, 1)).toFixed(2);
      await exec(ffmpegPath, ['-nostdin', '-y', '-v', 'error', '-protocol_whitelist', 'file', '-ss', at, '-i', input, '-frames:v', '1', '-vf', SCALE, output], 60_000);
    },
  };
  return tools;
}
