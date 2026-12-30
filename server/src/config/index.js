import { z } from 'zod';
import { devViolations } from './devGuard.js';
import { secretProblems, DEV_MASTER_KEY, DEV_SERVER_SECRET } from './secrets.js';

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  DEV_ALLOW_EXTERNAL_SERVICES: z.enum(['true', 'false']).default('false'),
  DEV_OWNER_EMAIL: z.string().email().optional(),
  DEV_OWNER_PASSWORD: z.string().min(12).optional(),
  PORT: z.coerce.number().int().default(4321),
  HOST: z.string().default('127.0.0.1'),
  DATABASE_URL: z.string().default('postgres://hamxell:hamxell_dev@127.0.0.1:5432/hamxell_dev'),
  MASTER_ENCRYPTION_KEY: z.string().optional(),
  SERVER_SECRET: z.string().optional(),
  MEDIA_DIR: z.string().default('./.data/media'),
  STORAGE_DRIVER: z.enum(['local', 's3']).default('local'),
  S3_ENDPOINT: z.string().optional(),
  S3_REGION: z.string().default('auto'),
  S3_BUCKET: z.string().optional(),
  S3_ACCESS_KEY_ID: z.string().optional(),
  S3_SECRET_ACCESS_KEY: z.string().optional(),
  S3_PATH_STYLE: z.enum(['true', 'false']).default('true'),
  S3_KEY_PREFIX: z.string().default(''),
  PUBLIC_ORIGIN: z.string().default('http://localhost:4321'),
  SESSION_IDLE_MINUTES: z.coerce.number().default(30),
  SESSION_ABSOLUTE_HOURS: z.coerce.number().default(12),
  COUNTRY_HEADER: z.string().regex(/^[A-Za-z0-9-]+$/).default('cf-ipcountry'),
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(5).default(0),
  LOGIN_RATE_LIMIT: z.coerce.number().int().min(1).default(10),
  FFMPEG_PATH: z.string().default('ffmpeg'),
  FFPROBE_PATH: z.string().default('ffprobe'),
  MAX_VIDEO_BYTES: z.coerce.number().int().min(1024).default(50 * 1024 * 1024),
  MAX_VIDEO_SECONDS: z.coerce.number().int().min(1).max(1800).default(180),
  MAX_AUDIO_BYTES: z.coerce.number().int().min(1024).default(25 * 1024 * 1024),
  MAX_AUDIO_SECONDS: z.coerce.number().int().min(1).max(7200).default(900),
  MAX_DOCUMENT_BYTES: z.coerce.number().int().min(1024).default(20 * 1024 * 1024),
  MAX_MODEL_BYTES: z.coerce.number().int().min(1024).default(15 * 1024 * 1024),
  S3_MULTIPART_THRESHOLD_MB: z.coerce.number().int().min(5).default(16),
  S3_MULTIPART_PART_MB: z.coerce.number().int().min(5).max(512).default(8),
  MEDIA_PRESIGN_REDIRECT: z.enum(['true', 'false']).default('false'),
  MEDIA_PRESIGN_SECONDS: z.coerce.number().int().min(30).max(3600).default(300),
  INQUIRY_ATTACHMENTS: z.enum(['true', 'false']).default('true'),
  INQUIRY_ATTACHMENT_MAX_FILES: z.coerce.number().int().min(1).max(10).default(3),
  INQUIRY_ATTACHMENT_MAX_BYTES: z.coerce.number().int().min(1024).max(25 * 1024 * 1024).default(5 * 1024 * 1024),
  SECURITY_ALERT_WEBHOOK: z.string().url().optional().or(z.literal('')),
  CLAMAV_HOST: z.string().optional(),
  CLAMAV_PORT: z.coerce.number().int().default(3310),
  PAGE_RATE_LIMIT: z.coerce.number().int().min(1).default(240),
  AUTO_MIGRATE: z.enum(['true', 'false']).default('true'),
  TURNSTILE_SITE_KEY: z.string().optional(),
  TURNSTILE_SECRET_KEY: z.string().optional(),
  VAULT_REMINDER_TO: z.string().email().optional().or(z.literal('')),
  VAULT_IDLE_SECONDS: z.coerce.number().int().min(30).default(180),
});

export function loadConfig(input = process.env) {
  // A blank line such as SERVER_SECRET= means unset, never an empty secret.
  const env = Object.fromEntries(Object.entries(input).filter(([, v]) => v !== ''));
  const cfg = schema.parse(env);
  if (cfg.NODE_ENV !== 'development' && (cfg.DEV_OWNER_EMAIL || cfg.DEV_OWNER_PASSWORD)) throw new Error('DEV_OWNER_EMAIL and DEV_OWNER_PASSWORD are development-only');
  if (cfg.NODE_ENV === 'production') {
    if (!env.DATABASE_URL) throw new Error('DATABASE_URL is required in production');
    const weak = secretProblems(cfg);
    if (weak.length) throw new Error(weak.join('; '));
  }
  // Test mode is not a way around production rules: it may only use a local database.
  if (cfg.NODE_ENV === 'test') {
    const bad = devViolations({ DATABASE_URL: env.DATABASE_URL });
    if (bad.length) throw new Error(`test mode: ${bad.join('; ')}`);
  }
  if (cfg.NODE_ENV === 'development') {
    const bad = devViolations(env);
    if (bad.length) throw new Error(`development isolation failed: ${bad.join('; ')}`);
  }
  if (cfg.STORAGE_DRIVER === 's3') {
    const missing = ['S3_ENDPOINT', 'S3_BUCKET', 'S3_ACCESS_KEY_ID', 'S3_SECRET_ACCESS_KEY'].filter((k) => !cfg[k]);
    if (missing.length) throw new Error(`STORAGE_DRIVER=s3 requires ${missing.join(', ')}`);
  }
  if (cfg.MEDIA_PRESIGN_REDIRECT === 'true' && cfg.STORAGE_DRIVER !== 's3') throw new Error('MEDIA_PRESIGN_REDIRECT=true requires STORAGE_DRIVER=s3');
  if (Boolean(cfg.TURNSTILE_SITE_KEY) !== Boolean(cfg.TURNSTILE_SECRET_KEY)) throw new Error('TURNSTILE_SITE_KEY and TURNSTILE_SECRET_KEY must be set together');
  return {
    ...cfg,
    MASTER_ENCRYPTION_KEY: cfg.MASTER_ENCRYPTION_KEY ?? DEV_MASTER_KEY,
    SERVER_SECRET: cfg.SERVER_SECRET ?? DEV_SERVER_SECRET,
    isProd: cfg.NODE_ENV === 'production',
  };
}
