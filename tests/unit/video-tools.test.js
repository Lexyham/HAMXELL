import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createVideoTools, sniffVideo, VideoRejected } from '../../server/src/modules/media/video.js';
import { parseRange, byteResponse } from '../../server/src/modules/media/range.js';

let dir;
beforeAll(async () => { dir = await fs.mkdtemp(path.join(os.tmpdir(), 'hx-vt-')); });
afterAll(async () => { await fs.rm(dir, { recursive: true, force: true }); });
const make = (name, args) => { const f = path.join(dir, name); execFileSync('ffmpeg', ['-v', 'error', '-y', ...args, f]); return f; };

describe('video signature sniffing', () => {
  it('recognises MP4 and WebM and nothing else', () => {
    expect(sniffVideo(Buffer.concat([Buffer.from([0, 0, 0, 32]), Buffer.from('ftypmp42'), Buffer.alloc(20)]))).toBe('mp4');
    expect(sniffVideo(Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.alloc(20)]))).toBe('webm');
    expect(sniffVideo(Buffer.from('GIF89a......................'))).toBeNull();
    expect(sniffVideo(Buffer.alloc(4))).toBeNull();
  });
});

describe('byte ranges', () => {
  it('parses single ranges and rejects bad ones', () => {
    expect(parseRange('bytes=0-9', 100)).toEqual({ start: 0, end: 9 });
    expect(parseRange('bytes=90-', 100)).toEqual({ start: 90, end: 99 });
    expect(parseRange('bytes=-5', 100)).toEqual({ start: 95, end: 99 });
    expect(parseRange('bytes=0-500', 100)).toEqual({ start: 0, end: 99 });
    for (const bad of ['bytes=100-', 'bytes=5-2', 'bytes=-', 'bytes=-0', 'bytes=0-1,5-9', 'items=0-1', 'bytes=a-b']) expect(parseRange(bad, 100)).toBe('invalid');
    expect(parseRange(undefined, 100)).toBeNull();
  });
  it('answers 200, 206 and 416', async () => {
    const b = Buffer.from('0123456789');
    expect((await byteResponse(b, undefined, {})).status).toBe(200);
    const r = byteResponse(b, 'bytes=2-4', { 'Content-Type': 'video/mp4' });
    expect(r.status).toBe(206); expect(await r.text()).toBe('234'); expect(r.headers.get('content-range')).toBe('bytes 2-4/10');
    const bad = byteResponse(b, 'bytes=50-', {}); expect(bad.status).toBe(416); expect(bad.headers.get('content-range')).toBe('bytes */10');
  });
});

describe('probe limits', () => {
  const tools = createVideoTools({ maxSeconds: 2, maxDim: 400 });
  it('accepts a short small video', async () => {
    const f = make('ok.mp4', ['-f', 'lavfi', '-i', 'testsrc=size=320x240:rate=10:duration=1', '-pix_fmt', 'yuv420p']);
    expect(await tools.probe(f)).toMatchObject({ width: 320, height: 240, hasAudio: false });
  });
  it('rejects a video that is too long', async () => {
    const f = make('long.mp4', ['-f', 'lavfi', '-i', 'testsrc=size=320x240:rate=10:duration=4', '-pix_fmt', 'yuv420p']);
    await expect(tools.probe(f)).rejects.toThrow(/at most 2 seconds/);
  });
  it('rejects a video that is too large in pixels', async () => {
    const f = make('big.mp4', ['-f', 'lavfi', '-i', 'testsrc=size=640x480:rate=10:duration=1', '-pix_fmt', 'yuv420p']);
    await expect(tools.probe(f)).rejects.toBeInstanceOf(VideoRejected);
  });
  it('rejects audio-only files and non-video data', async () => {
    const a = make('a.mp4', ['-f', 'lavfi', '-i', 'sine=duration=1']);
    await expect(tools.probe(a)).rejects.toThrow(/no video track/);
    const junk = path.join(dir, 'junk.bin'); await fs.writeFile(junk, Buffer.alloc(200, 1));
    await expect(tools.probe(junk)).rejects.toThrow(/could not be read/);
  });
  it('reports a missing ffmpeg as unavailable', async () => {
    expect(await createVideoTools({ ffmpegPath: '/nonexistent/ffmpeg' }).available()).toBe(false);
    expect(await tools.available()).toBe(true);
  });
});
