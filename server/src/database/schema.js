import { pgTable, uuid, text, boolean, integer, bigint, timestamp, jsonb, index, uniqueIndex, bigserial, primaryKey, doublePrecision } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';

const id = () => uuid('id').primaryKey().default(sql`gen_random_uuid()`);
const createdAt = () => timestamp('created_at', { withTimezone: true }).notNull().defaultNow();
const updatedAt = () => timestamp('updated_at', { withTimezone: true }).notNull().defaultNow();

export const users = pgTable('users', {
  id: id(),
  email: text('email').notNull(),
  passwordHash: text('password_hash').notNull(),
  role: text('role').notNull().default('OWNER'),
  totpSecretEnc: text('totp_secret_enc'),
  totpEnabled: boolean('totp_enabled').notNull().default(false),
  totpLastStep: bigint('totp_last_step', { mode: 'number' }).notNull().default(0),
  failedLogins: integer('failed_logins').notNull().default(0),
  lockedUntil: timestamp('locked_until', { withTimezone: true }),
  dashboardLayout: jsonb('dashboard_layout'),
  createdAt: createdAt(), updatedAt: updatedAt(),
}, (t) => [uniqueIndex('users_email_uq').on(t.email)]);

export const sessions = pgTable('sessions', {
  id: id(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  tokenHash: text('token_hash').notNull(),
  csrfSecret: text('csrf_secret').notNull(),
  userAgentFamily: text('user_agent_family'),
  createdAt: createdAt(),
  lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).notNull().defaultNow(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  revokedAt: timestamp('revoked_at', { withTimezone: true }),
  vaultUnlockedAt: timestamp('vault_unlocked_at', { withTimezone: true }),
  vaultLastActiveAt: timestamp('vault_last_active_at', { withTimezone: true }),
}, (t) => [uniqueIndex('sessions_token_uq').on(t.tokenHash), index('sessions_user_idx').on(t.userId)]);

export const media = pgTable('media', {
  id: id(),
  storageKey: text('storage_key').notNull(),
  mimeType: text('mime_type').notNull(),
  byteSize: integer('byte_size').notNull(),
  width: integer('width'), height: integer('height'),
  altText: text('alt_text').notNull().default(''),
  sha256: text('sha256').notNull(),
  isPrivate: boolean('is_private').notNull().default(false),
  createdAt: createdAt(), deletedAt: timestamp('deleted_at', { withTimezone: true }),
  orphanedAt: timestamp('orphaned_at', { withTimezone: true }),
  captions: jsonb('captions').notNull().default([]),
  kind: text('kind').notNull().default('IMAGE'),
  processingStatus: text('processing_status').notNull().default('READY'),
  durationMs: integer('duration_ms'),
  posterMediaId: uuid('poster_media_id').references(() => media.id, { onDelete: 'set null' }),
  failureReason: text('failure_reason'),
  dominantColor: text('dominant_color'),
  originalName: text('original_name'),
  meta: jsonb('meta').$type().notNull().default(sql`'{}'::jsonb`),
}, (t) => [uniqueIndex('media_key_uq').on(t.storageKey)]);

// Browser-side multipart uploads: the bytes go straight to object storage through presigned part URLs.
export const mediaUploads = pgTable('media_uploads', {
  id: id(),
  kind: text('kind').notNull(),
  filename: text('filename').notNull(),
  declaredBytes: integer('declared_bytes').notNull(),
  storageKey: text('storage_key').notNull(),
  uploadId: text('upload_id').notNull(),
  partSize: integer('part_size').notNull(),
  partCount: integer('part_count').notNull(),
  altText: text('alt_text').notNull().default(''),
  status: text('status').notNull().default('OPEN'),
  mediaId: uuid('media_id'),
  createdBy: uuid('created_by'),
  createdAt: createdAt(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
}, (t) => [index('media_uploads_status_idx').on(t.status, t.expiresAt)]);

export const projects = pgTable('projects', {
  id: id(),
  slug: text('slug').notNull(),
  name: text('name').notNull(),
  summary: text('summary').notNull().default(''),
  description: text('description').notNull().default(''),
  lifecycleStatus: text('lifecycle_status').notNull().default('CONCEPT'),
  publicationStatus: text('publication_status').notNull().default('DRAFT'),
  layout: text('layout').notNull().default('CASE_STUDY'),
  projectType: text('project_type').notNull().default('OTHER'),
  isExperimental: boolean('is_experimental').notNull().default(false),
  isFeatured: boolean('is_featured').notNull().default(false),
  featuredPosition: integer('featured_position'),
  category: text('category').notNull().default(''),
  tags: jsonb('tags').$type().notNull().default(sql`'[]'::jsonb`),
  technologies: jsonb('technologies').$type().notNull().default(sql`'[]'::jsonb`),
  keywords: jsonb('keywords').$type().notNull().default(sql`'[]'::jsonb`),
  coverMediaId: uuid('cover_media_id').references(() => media.id, { onDelete: 'set null' }),
  externalUrl: text('external_url'),
  embedUrl: text('embed_url'),
  embedDomains: jsonb('embed_domains').$type().notNull().default(sql`'[]'::jsonb`),
  version: integer('version').notNull().default(1),
  demoClass: text('demo_class'),
  ogTitle: text('og_title'), ogDescription: text('og_description'),
  ogImageMediaId: uuid('og_image_media_id').references(() => media.id, { onDelete: 'set null' }),
  thumbsUpCount: integer('thumbs_up_count').notNull().default(0),
  fireCount: integer('fire_count').notNull().default(0),
  publishedAt: timestamp('published_at', { withTimezone: true }),
  createdAt: createdAt(), updatedAt: updatedAt(),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
}, (t) => [
  uniqueIndex('projects_slug_uq').on(t.slug),
  index('projects_listing_idx').on(t.publicationStatus, t.deletedAt, t.publishedAt),
]);

export const contactMessages = pgTable('contact_messages', {
  id: id(),
  name: text('name').notNull(),
  email: text('email').notNull(),
  message: text('message').notNull(),
  projectId: uuid('project_id').references(() => projects.id, { onDelete: 'set null' }),
  projectName: text('project_name'),
  projectUrl: text('project_url'),
  requirements: text('requirements').notNull().default(''),
  starredProjectIds: jsonb('starred_project_ids').$type().notNull().default(sql`'[]'::jsonb`),
  source: text('source').notNull().default('project-drawer'),
  status: text('status').notNull().default('NEW'),
  followUpAt: timestamp('follow_up_at', { withTimezone: true }),
  repliedAt: timestamp('replied_at', { withTimezone: true }),
  convertedProjectId: uuid('converted_project_id').references(() => projects.id, { onDelete: 'set null' }),
  createdAt: createdAt(), updatedAt: updatedAt(),
}, (t) => [index('contact_status_idx').on(t.status, t.createdAt)]);

// Files sent with an inquiry. Private by construction: not in `media`, never served by /media, owner-only download.
export const inquiryAttachments = pgTable('inquiry_attachments', {
  id: id(),
  inquiryId: uuid('inquiry_id').notNull().references(() => contactMessages.id, { onDelete: 'cascade' }),
  originalName: text('original_name').notNull(),
  mimeType: text('mime_type').notNull(),
  kind: text('kind').notNull(),
  byteSize: integer('byte_size').notNull(),
  sha256: text('sha256').notNull(),
  storageKey: text('storage_key').notNull(),
  scanStatus: text('scan_status').notNull(),
  scanEngine: text('scan_engine').notNull(),
  createdAt: createdAt(),
}, (t) => [index('inquiry_attachments_inquiry_idx').on(t.inquiryId), uniqueIndex('inquiry_attachments_key_uq').on(t.storageKey)]);

export const auditLogs = pgTable('audit_logs', {
  id: bigserial('id', { mode: 'number' }).primaryKey(),
  actorUserId: uuid('actor_user_id'),
  action: text('action').notNull(),
  entityType: text('entity_type'), entityId: text('entity_id'),
  metadata: jsonb('metadata').$type().notNull().default(sql`'{}'::jsonb`),
  createdAt: createdAt(),
}, (t) => [index('audit_action_idx').on(t.action, t.createdAt)]);

export const cacheInvalidationEvents = pgTable('cache_invalidation_events', {
  id: bigserial('id', { mode: 'number' }).primaryKey(),
  tags: jsonb('tags').$type().notNull(),
  createdAt: createdAt(),
});

export const siteSettings = pgTable('site_settings', {
  key: text('key').primaryKey(),
  value: jsonb('value').$type().notNull(),
  updatedAt: updatedAt(),
});

export const analyticsEvents = pgTable('analytics_events', {
  id: bigserial('id', { mode: 'number' }).primaryKey(),
  type: text('type').notNull(),
  projectId: uuid('project_id'),
  sessionHash: text('session_hash').notNull(),
  device: text('device'),
  day: text('day').notNull(),
  source: text('source'),
  metric: text('metric'),
  metricValue: doublePrecision('metric_value'),
  path: text('path'),
  country: text('country'),
  createdAt: createdAt(),
}, (t) => [index('analytics_day_type_idx').on(t.day, t.type)]);

export const analyticsDailyAggregates = pgTable('analytics_daily_aggregates', {
  day: text('day').notNull(),
  metric: text('metric').notNull(),
  dimension: text('dimension').notNull(),
  bucket: doublePrecision('bucket').notNull().default(0),
  count: integer('count').notNull(),
}, (t) => [primaryKey({ columns: [t.day, t.metric, t.dimension, t.bucket] })]);

export const analyticsProjectAggregates = pgTable('analytics_project_aggregates', {
  day: text('day').notNull(),
  projectId: uuid('project_id').notNull(),
  views: integer('views').notNull().default(0),
  stars: integer('stars').notNull().default(0),
  opens: integer('opens').notNull().default(0),
  clicks: integer('clicks').notNull().default(0),
}, (t) => [primaryKey({ columns: [t.day, t.projectId] })]);

export const recoveryCodes = pgTable('recovery_codes', {
  id: id(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  codeHash: text('code_hash').notNull(),
  usedAt: timestamp('used_at', { withTimezone: true }),
  createdAt: createdAt(),
}, (t) => [index('recovery_user_idx').on(t.userId)]);

export const inquiryNotes = pgTable('inquiry_notes', {
  id: id(),
  inquiryId: uuid('inquiry_id').notNull().references(() => contactMessages.id, { onDelete: 'cascade' }),
  body: text('body').notNull(),
  createdAt: createdAt(),
}, (t) => [index('inquiry_notes_idx').on(t.inquiryId, t.createdAt)]);

export const inquiryEvents = pgTable('inquiry_events', {
  id: bigserial('id', { mode: 'number' }).primaryKey(),
  inquiryId: uuid('inquiry_id').notNull().references(() => contactMessages.id, { onDelete: 'cascade' }),
  type: text('type').notNull(),
  metadata: jsonb('metadata').$type().notNull().default(sql`'{}'::jsonb`),
  createdAt: createdAt(),
}, (t) => [index('inquiry_events_idx').on(t.inquiryId, t.createdAt)]);

export const vaultKeys = pgTable('vault_keys', {
  id: id(),
  wrappedDek: text('wrapped_dek').notNull(),
  version: integer('version').notNull().default(1),
  createdAt: createdAt(),
});

export const vaultSettings = pgTable('vault_settings', {
  userId: uuid('user_id').primaryKey().references(() => users.id, { onDelete: 'cascade' }),
  pinHash: text('pin_hash').notNull(),
  pinFailed: integer('pin_failed').notNull().default(0),
  pinLockedUntil: timestamp('pin_locked_until', { withTimezone: true }),
  updatedAt: updatedAt(),
});

export const vaultNotes = pgTable('vault_notes', {
  id: id(),
  title: text('title').notNull(),
  body: text('body').notNull().default(''),
  projectId: uuid('project_id').references(() => projects.id, { onDelete: 'set null' }),
  tags: jsonb('tags').$type().notNull().default(sql`'[]'::jsonb`),
  version: integer('version').notNull().default(1),
  createdAt: createdAt(), updatedAt: updatedAt(),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
}, (t) => [index('vault_notes_project_idx').on(t.projectId)]);

export const vaultSecrets = pgTable('vault_secrets', {
  id: id(),
  noteId: uuid('note_id').notNull().references(() => vaultNotes.id, { onDelete: 'cascade' }),
  label: text('label').notNull(),
  environment: text('environment').notNull().default('DEV'),
  ciphertext: text('ciphertext').notNull(),
  keyVersion: integer('key_version').notNull().default(1),
  expiresAt: timestamp('expires_at', { withTimezone: true }),
  createdAt: createdAt(), updatedAt: updatedAt(),
  lastRevealedAt: timestamp('last_revealed_at', { withTimezone: true }),
}, (t) => [index('vault_secrets_note_idx').on(t.noteId), index('vault_secrets_expiry_idx').on(t.expiresAt)]);

export const vaultNoteVersions = pgTable('vault_note_versions', {
  id: id(),
  noteId: uuid('note_id').notNull().references(() => vaultNotes.id, { onDelete: 'cascade' }),
  version: integer('version').notNull(),
  title: text('title').notNull(), body: text('body').notNull(),
  changeSummary: jsonb('change_summary').$type().notNull().default(sql`'{}'::jsonb`),
  createdAt: createdAt(),
}, (t) => [uniqueIndex('vault_versions_uq').on(t.noteId, t.version)]);

export const vaultSecretVersions = pgTable('vault_secret_versions', {
  id: id(),
  secretId: uuid('secret_id').notNull().references(() => vaultSecrets.id, { onDelete: 'cascade' }),
  ciphertext: text('ciphertext').notNull(), keyVersion: integer('key_version').notNull(),
  createdAt: createdAt(),
}, (t) => [index('vault_secret_versions_idx').on(t.secretId, t.createdAt)]);

export const vaultAttachments = pgTable('vault_attachments', {
  id: id(),
  noteId: uuid('note_id').notNull().references(() => vaultNotes.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  mime: text('mime').notNull().default(''),
  size: integer('size').notNull(),
  // New attachments are encrypted in private object storage. Nullable legacy fields allow a safe, non-destructive rollout.
  storageKey: text('storage_key'),
  ciphertext: text('ciphertext'),
  keyVersion: integer('key_version'),
  createdAt: createdAt(),
}, (t) => [index('vault_attachments_note_idx').on(t.noteId), uniqueIndex('vault_attachments_storage_key_uq').on(t.storageKey)]);

export const vaultEnvironments = pgTable('vault_environments', {
  id: id(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  projectId: uuid('project_id').references(() => projects.id, { onDelete: 'cascade' }),
  environment: text('environment').notNull(),
  ciphertext: text('ciphertext').notNull(),
  keyVersion: integer('key_version').notNull(),
  createdAt: createdAt(), updatedAt: updatedAt(),
}, (t) => [
  uniqueIndex('vault_environments_project_scope_uq').on(t.userId, t.projectId, t.environment).where(sql`${t.projectId} is not null`),
  uniqueIndex('vault_environments_global_scope_uq').on(t.userId, t.environment).where(sql`${t.projectId} is null`),
  index('vault_environments_project_idx').on(t.projectId),
]);

export const vaultSecurityEvents = pgTable('vault_security_events', {
  id: bigserial('id', { mode: 'number' }).primaryKey(),
  type: text('type').notNull(),
  severity: text('severity').notNull().default('info'),
  metadata: jsonb('metadata').$type().notNull().default(sql`'{}'::jsonb`),
  createdAt: createdAt(),
}, (t) => [index('vault_events_idx').on(t.type, t.createdAt)]);

export const restrictedGrants = pgTable('restricted_grants', {
  id: text('id').primaryKey(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  revokedAt: timestamp('revoked_at', { withTimezone: true }),
  createdAt: createdAt(),
}, (t) => [index('restricted_grants_expiry_idx').on(t.expiresAt)]);

export const projectReleases = pgTable('project_releases', {
  id: id(),
  projectId: uuid('project_id').notNull().references(() => projects.id, { onDelete: 'cascade' }),
  version: text('version').notNull(),
  releasedAt: timestamp('released_at', { withTimezone: true }).notNull(),
  title: text('title').notNull(),
  featuresAdded: jsonb('features_added').$type().notNull().default(sql`'[]'::jsonb`),
  designChanges: jsonb('design_changes').$type().notNull().default(sql`'[]'::jsonb`),
  improvements: jsonb('improvements').$type().notNull().default(sql`'[]'::jsonb`),
  bugFixes: jsonb('bug_fixes').$type().notNull().default(sql`'[]'::jsonb`),
  reason: text('reason').notNull().default(''),
  mediaIds: jsonb('media_ids').$type().notNull().default(sql`'[]'::jsonb`),
  visibility: text('visibility').notNull().default('PROJECT_PAGE'),
  revision: integer('revision').notNull().default(1),
  thumbsUpCount: integer('thumbs_up_count').notNull().default(0),
  fireCount: integer('fire_count').notNull().default(0),
  createdAt: createdAt(), updatedAt: updatedAt(),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
}, (t) => [
  uniqueIndex('project_releases_version_uq').on(t.projectId, t.version).where(sql`${t.deletedAt} is null`),
  index('project_releases_feed_idx').on(t.visibility, t.releasedAt),
]);

export const projectSections = pgTable('project_sections', {
  id: id(),
  projectId: uuid('project_id').notNull().references(() => projects.id, { onDelete: 'cascade' }),
  kind: text('kind').notNull().default('OTHER'),
  heading: text('heading').notNull(),
  body: text('body').notNull().default(''),
  position: integer('position').notNull(),
  blockType: text('block_type').notNull().default('rich_text'),
  data: jsonb('data').$type().notNull().default(sql`'{}'::jsonb`),
  schemaVersion: integer('schema_version').notNull().default(1),
  isVisible: boolean('is_visible').notNull().default(true),
  revision: integer('revision').notNull().default(1),
  createdAt: createdAt(), updatedAt: updatedAt(),
}, (t) => [index('project_sections_order_idx').on(t.projectId, t.position)]);

export const projectSources = pgTable('project_sources', {
  id: id(),
  projectId: uuid('project_id').notNull().references(() => projects.id, { onDelete: 'cascade' }),
  kind: text('kind').notNull(),
  sourceKey: text('source_key').notNull(),
  sourceUrl: text('source_url'),
  lastSnapshot: jsonb('last_snapshot').$type().notNull().default(sql`'{}'::jsonb`),
  lastSyncedAt: timestamp('last_synced_at', { withTimezone: true }),
  createdAt: createdAt(),
}, (t) => [uniqueIndex('project_sources_key_uq').on(t.kind, t.sourceKey), index('project_sources_project_idx').on(t.projectId)]);

export const projectSyncJobs = pgTable('project_sync_jobs', {
  id: id(),
  projectId: uuid('project_id').references(() => projects.id, { onDelete: 'cascade' }),
  sourceId: uuid('source_id').references(() => projectSources.id, { onDelete: 'set null' }),
  kind: text('kind').notNull(),
  sourceKey: text('source_key').notNull(),
  sourceUrl: text('source_url'),
  status: text('status').notNull().default('PENDING_REVIEW'),
  baseVersion: integer('base_version'),
  proposed: jsonb('proposed').$type().notNull().default(sql`'{}'::jsonb`),
  diff: jsonb('diff').$type().notNull().default(sql`'[]'::jsonb`),
  evidence: jsonb('evidence').$type().notNull().default(sql`'{}'::jsonb`),
  createdAt: createdAt(),
  resolvedAt: timestamp('resolved_at', { withTimezone: true }),
}, (t) => [index('project_sync_jobs_status_idx').on(t.status, t.createdAt), index('project_sync_jobs_project_idx').on(t.projectId)]);

export const revisions = pgTable('revisions', {
  id: id(),
  entityType: text('entity_type').notNull(),
  entityId: uuid('entity_id').notNull(),
  revision: integer('revision').notNull(),
  snapshot: jsonb('snapshot').$type().notNull(),
  reason: text('reason').notNull().default(''),
  actorUserId: uuid('actor_user_id'),
  createdAt: createdAt(),
}, (t) => [index('revisions_entity_idx').on(t.entityType, t.entityId, t.createdAt)]);

export const announcements = pgTable('announcements', {
  id: id(),
  caption: text('caption').notNull(),
  description: text('description').notNull().default(''),
  thumbnailMediaId: uuid('thumbnail_media_id').references(() => media.id, { onDelete: 'set null' }),
  projectId: uuid('project_id').references(() => projects.id, { onDelete: 'set null' }),
  destinationUrl: text('destination_url'),
  isActive: boolean('is_active').notNull().default(false),
  priority: integer('priority').notNull().default(0),
  rotationOrder: integer('rotation_order').notNull().default(0),
  displaySeconds: integer('display_seconds').notNull().default(8),
  maxImpressionsPerSession: integer('max_impressions_per_session').notNull().default(3),
  startsAt: timestamp('starts_at', { withTimezone: true }),
  expiresAt: timestamp('expires_at', { withTimezone: true }),
  revision: integer('revision').notNull().default(1),
  createdAt: createdAt(), updatedAt: updatedAt(),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
}, (t) => [index('announcements_active_idx').on(t.isActive, t.priority)]);

export const announcementImpressions = pgTable('announcement_impressions', {
  id: bigserial('id', { mode: 'number' }).primaryKey(),
  announcementId: uuid('announcement_id').notNull().references(() => announcements.id, { onDelete: 'cascade' }),
  sessionHash: text('session_hash').notNull(),
  day: text('day').notNull(),
  createdAt: createdAt(),
}, (t) => [index('announcement_impressions_idx').on(t.announcementId, t.day)]);

export const announcementClicks = pgTable('announcement_clicks', {
  id: bigserial('id', { mode: 'number' }).primaryKey(),
  announcementId: uuid('announcement_id').notNull().references(() => announcements.id, { onDelete: 'cascade' }),
  sessionHash: text('session_hash').notNull(),
  day: text('day').notNull(),
  createdAt: createdAt(),
}, (t) => [index('announcement_clicks_idx').on(t.announcementId, t.day)]);

export const notifications = pgTable('notifications', {
  id: id(),
  title: text('title').notNull(),
  body: text('body').notNull().default(''),
  severity: text('severity').notNull().default('INFO'),
  display: text('display').notNull().default('BELL'),
  destinationUrl: text('destination_url'),
  isActive: boolean('is_active').notNull().default(false),
  isPaused: boolean('is_paused').notNull().default(false),
  startsAt: timestamp('starts_at', { withTimezone: true }),
  expiresAt: timestamp('expires_at', { withTimezone: true }),
  revision: integer('revision').notNull().default(1),
  createdAt: createdAt(), updatedAt: updatedAt(),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
}, (t) => [index('notifications_active_idx').on(t.isActive, t.createdAt)]);

export const entityReactions = pgTable('entity_reactions', {
  id: bigserial('id', { mode: 'number' }).primaryKey(),
  targetType: text('target_type').notNull(),
  targetId: uuid('target_id').notNull(),
  reactionType: text('reaction_type').notNull(),
  sessionHash: text('session_hash').notNull(),
  day: text('day').notNull(),
  createdAt: createdAt(),
}, (t) => [uniqueIndex('entity_reactions_uq').on(t.targetType, t.targetId, t.reactionType, t.sessionHash), index('entity_reactions_day_idx').on(t.day, t.targetType), index('entity_reactions_target_idx').on(t.targetType, t.targetId)]);

export const journalPosts = pgTable('journal_posts', {
  id: id(),
  slug: text('slug').notNull(),
  title: text('title').notNull(),
  excerpt: text('excerpt').notNull().default(''),
  body: text('body').notNull().default(''),
  tags: jsonb('tags').$type().notNull().default(sql`'[]'::jsonb`),
  relatedProjectIds: jsonb('related_project_ids').$type().notNull().default(sql`'[]'::jsonb`),
  // True only while PUBLISHED (publicly listed). UNLISTED and RESTRICTED live in publicationStatus.
  isPublished: boolean('is_published').notNull().default(false),
  publicationStatus: text('publication_status').notNull().default('DRAFT'),
  publishedAt: timestamp('published_at', { withTimezone: true }),
  sourceNoteId: uuid('source_note_id').references(() => vaultNotes.id, { onDelete: 'set null' }),
  thumbsUpCount: integer('thumbs_up_count').notNull().default(0),
  fireCount: integer('fire_count').notNull().default(0),
  revision: integer('revision').notNull().default(1),
  createdAt: createdAt(), updatedAt: updatedAt(),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
}, (t) => [uniqueIndex('journal_slug_uq').on(t.slug), index('journal_feed_idx').on(t.isPublished, t.publishedAt)]);

export const pages = pgTable('pages', {
  id: id(),
  key: text('key').notNull(),
  title: text('title').notNull(),
  summary: text('summary').notNull().default(''),
  body: text('body').notNull().default(''),
  isPublished: boolean('is_published').notNull().default(true),
  revision: integer('revision').notNull().default(1),
  createdAt: createdAt(), updatedAt: updatedAt(),
}, (t) => [uniqueIndex('pages_key_uq').on(t.key)]);

export const capabilities = pgTable('capabilities', {
  id: id(),
  slug: text('slug').notNull(),
  name: text('name').notNull(),
  summary: text('summary').notNull().default(''),
  evidence: text('evidence').notNull().default(''),
  projectIds: jsonb('project_ids').$type().notNull().default(sql`'[]'::jsonb`),
  position: integer('position').notNull().default(0),
  isVisible: boolean('is_visible').notNull().default(true),
  revision: integer('revision').notNull().default(1),
  createdAt: createdAt(), updatedAt: updatedAt(),
}, (t) => [uniqueIndex('capabilities_slug_uq').on(t.slug), index('capabilities_order_idx').on(t.position)]);

export const backgroundJobs = pgTable('background_jobs', {
  id: id(),
  kind: text('kind').notNull(),
  payload: jsonb('payload').$type().notNull().default(sql`'{}'::jsonb`),
  status: text('status').notNull().default('QUEUED'),
  attempts: integer('attempts').notNull().default(0),
  maxAttempts: integer('max_attempts').notNull().default(3),
  runAt: timestamp('run_at', { withTimezone: true }).notNull().defaultNow(),
  lockedAt: timestamp('locked_at', { withTimezone: true }),
  idempotencyKey: text('idempotency_key'),
  lastError: text('last_error'),
  createdAt: createdAt(),
  finishedAt: timestamp('finished_at', { withTimezone: true }),
}, (t) => [uniqueIndex('background_jobs_idem_uq').on(t.idempotencyKey), index('background_jobs_due_idx').on(t.status, t.runAt)]);

export const mediaVariants = pgTable('media_variants', {
  id: id(),
  mediaId: uuid('media_id').notNull().references(() => media.id, { onDelete: 'cascade' }),
  width: integer('width').notNull(),
  format: text('format').notNull(),
  storageKey: text('storage_key').notNull(),
  byteSize: integer('byte_size').notNull(),
  createdAt: createdAt(),
}, (t) => [uniqueIndex('media_variants_uq').on(t.mediaId, t.width, t.format)]);

export const contactReplies = pgTable('contact_replies', {
  id: id(),
  inquiryId: uuid('inquiry_id').notNull().references(() => contactMessages.id, { onDelete: 'cascade' }),
  subject: text('subject').notNull(),
  body: text('body').notNull(),
  toEmail: text('to_email').notNull(),
  providerUsed: text('provider_used'),
  providerMessageId: text('provider_message_id'),
  deliveryStatus: text('delivery_status').notNull().default('QUEUED'),
  errorReason: text('error_reason'),
  createdAt: createdAt(),
}, (t) => [index('contact_replies_idx').on(t.inquiryId, t.createdAt)]);

export const emailTemplates = pgTable('email_templates', {
  id: id(),
  name: text('name').notNull(),
  subject: text('subject').notNull(),
  body: text('body').notNull(),
  revision: integer('revision').notNull().default(1),
  createdAt: createdAt(), updatedAt: updatedAt(),
}, (t) => [uniqueIndex('email_templates_name_uq').on(t.name)]);

export const siteConfigSnapshots = pgTable('site_config_snapshots', {
  id: id(),
  scope: text('scope').notNull(),
  snapshot: jsonb('snapshot').$type().notNull(),
  createdAt: createdAt(),
}, (t) => [index('site_config_snapshots_idx').on(t.scope, t.createdAt)]);

export const projectRelationships = pgTable('project_relationships', {
  id: id(),
  projectId: uuid('project_id').notNull().references(() => projects.id, { onDelete: 'cascade' }),
  relatedProjectId: uuid('related_project_id').notNull().references(() => projects.id, { onDelete: 'cascade' }),
  position: integer('position').notNull().default(0),
  createdAt: createdAt(),
}, (t) => [uniqueIndex('project_relationships_uq').on(t.projectId, t.relatedProjectId)]);

export const passwordResets = pgTable('password_resets', {
  id: id(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  tokenHash: text('token_hash').notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  usedAt: timestamp('used_at', { withTimezone: true }),
  failedAttempts: integer('failed_attempts').notNull().default(0),
  createdAt: createdAt(),
}, (t) => [uniqueIndex('password_resets_token_uq').on(t.tokenHash), index('password_resets_user_idx').on(t.userId)]);

export const redirects = pgTable('redirects', {
  id: id(),
  fromPath: text('from_path').notNull(),
  toTarget: text('to_target').notNull(),
  statusCode: integer('status_code').notNull().default(301),
  isActive: boolean('is_active').notNull().default(true),
  note: text('note').notNull().default(''),
  hitCount: integer('hit_count').notNull().default(0),
  lastHitAt: timestamp('last_hit_at', { withTimezone: true }),
  revision: integer('revision').notNull().default(1),
  createdAt: createdAt(), updatedAt: updatedAt(),
}, (t) => [uniqueIndex('redirects_from_uq').on(t.fromPath)]);

const dictionary = (name) => pgTable(name, {
  id: id(),
  name: text('name').notNull(),
  slug: text('slug').notNull(),
  description: text('description').notNull().default(''),
  revision: integer('revision').notNull().default(1),
  createdAt: createdAt(), updatedAt: updatedAt(),
}, (t) => [uniqueIndex(`${name}_slug_uq`).on(t.slug)]);

export const categories = dictionary('categories');
export const tags = dictionary('tags');
export const technologies = dictionary('technologies');

export const projectTags = pgTable('project_tags', {
  projectId: uuid('project_id').notNull().references(() => projects.id, { onDelete: 'cascade' }),
  tagId: uuid('tag_id').notNull().references(() => tags.id, { onDelete: 'cascade' }),
}, (t) => [primaryKey({ columns: [t.projectId, t.tagId] }), index('project_tags_tag_idx').on(t.tagId)]);

export const projectTechnologies = pgTable('project_technologies', {
  projectId: uuid('project_id').notNull().references(() => projects.id, { onDelete: 'cascade' }),
  technologyId: uuid('technology_id').notNull().references(() => technologies.id, { onDelete: 'cascade' }),
}, (t) => [primaryKey({ columns: [t.projectId, t.technologyId] }), index('project_technologies_tech_idx').on(t.technologyId)]);

// Unpublished editor state. Never read by public routes.
export const contentDrafts = pgTable('content_drafts', {
  entityType: text('entity_type').notNull(),
  entityKey: text('entity_key').notNull(),
  data: jsonb('data').$type().notNull(),
  baseRevision: integer('base_revision'),
  version: integer('version').notNull().default(1),
  updatedAt: updatedAt(),
}, (t) => [primaryKey({ columns: [t.entityType, t.entityKey] })]);

export const inboundEmails = pgTable('inbound_emails', {
  id: id(),
  provider: text('provider').notNull(),
  replayKey: text('replay_key').notNull(),
  dedupeKey: text('dedupe_key').notNull(),
  inquiryId: uuid('inquiry_id').references(() => contactMessages.id, { onDelete: 'cascade' }),
  matchedBy: text('matched_by'),
  fromEmail: text('from_email').notNull(),
  subject: text('subject').notNull(),
  body: text('body').notNull(),
  kind: text('kind').notNull(),
  receivedAt: timestamp('received_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [uniqueIndex('inbound_emails_replay_uq').on(t.provider, t.replayKey), uniqueIndex('inbound_emails_dedupe_uq').on(t.dedupeKey), index('inbound_emails_inquiry_idx').on(t.inquiryId, t.receivedAt), index('inbound_emails_from_idx').on(t.fromEmail, t.receivedAt)]);

export const followUps = pgTable('follow_ups', {
  id: id(),
  inquiryId: uuid('inquiry_id').notNull().references(() => contactMessages.id, { onDelete: 'cascade' }),
  subject: text('subject').notNull(),
  body: text('body').notNull(),
  sendAt: timestamp('send_at', { withTimezone: true }).notNull(),
  status: text('status').notNull().default('SCHEDULED'),
  attempts: integer('attempts').notNull().default(0),
  reason: text('reason'),
  replyId: uuid('reply_id').references(() => contactReplies.id, { onDelete: 'set null' }),
  createdAt: createdAt(), updatedAt: updatedAt(),
}, (t) => [index('follow_ups_inquiry_idx').on(t.inquiryId, t.createdAt)]);

export const emailSuppressions = pgTable('email_suppressions', {
  email: text('email').primaryKey(),
  reason: text('reason').notNull(),
  createdAt: createdAt(),
});
