import { sqliteTable, text, integer } from 'drizzle-orm/sqlite-core';
import { sql } from 'drizzle-orm';

export const siteSettings = sqliteTable('site_settings', {
  id: integer('id').primaryKey().$defaultFn(() => 1),
  bandName: text('band_name').notNull().default('Westwood Community Band'),
  logoUrl: text('logo_url').notNull().default('/treble-clef.svg'),
  primaryColor: text('primary_color').notNull().default('#991b1b'),
  secondaryColor: text('secondary_color').notNull().default('#1e3a8a'),
  footerText: text('footer_text').notNull().default(''),
  footerTagline: text('footer_tagline'),
  contactAddress: text('contact_address'),
  contactPhone: text('contact_phone'),
  contactPageSlug: text('contact_page_slug'),
  facebookUrl: text('facebook_url'),
  instagramUrl: text('instagram_url'),
  youtubeUrl: text('youtube_url'),
  globalSidebarBlocks: text('global_sidebar_blocks', { mode: 'json' }).$type<unknown[] | null>(),
  updatedAt: text('updated_at').notNull().default(sql`(datetime('now'))`),
});

export const pages = sqliteTable('pages', {
  id: text('id').primaryKey(),
  title: text('title').notNull(),
  slug: text('slug').notNull().unique(),
  layout: text('layout', { enum: ['full', 'sidebar-left', 'sidebar-right'] }).notNull().default('full'),
  sidebarWidth: integer('sidebar_width').notNull().default(25),
  sections: text('sections', { mode: 'json' }).notNull().$type<unknown[]>().default([]),
  sidebarBlocks: text('sidebar_blocks', { mode: 'json' }).$type<unknown[] | null>(),
  showInNav: integer('show_in_nav', { mode: 'boolean' }).default(true),
  navOrder: integer('nav_order').default(999),
  navLabel: text('nav_label'),
  isArchived: integer('is_archived', { mode: 'boolean' }).notNull().default(false),
  createdAt: text('created_at').notNull().default(sql`(datetime('now'))`),
  updatedAt: text('updated_at').notNull().default(sql`(datetime('now'))`),
});

export const profiles = sqliteTable('profiles', {
  id: text('id').primaryKey(),
  username: text('username').notNull(),
  role: text('role').notNull().default('GUEST'),
  email: text('email'),
  passwordHash: text('password_hash'),
  isContactRecipient: integer('is_contact_recipient', { mode: 'boolean' }).notNull().default(false),
  contactLabel: text('contact_label'),
  /** Where contact form messages for this recipient are emailed; falls back to `email` when null. */
  contactEmail: text('contact_email'),
  passwordResetTokenHash: text('password_reset_token_hash'),
  passwordResetTokenExpiresAt: text('password_reset_token_expires_at'),
  mustChangePassword: integer('must_change_password', { mode: 'boolean' }).notNull().default(false),
  updatedAt: text('updated_at').notNull().default(sql`(datetime('now'))`),
});

export const pageRevisions = sqliteTable('page_revisions', {
  id: text('id').primaryKey(),
  pageId: text('page_id').notNull(),
  snapshot: text('snapshot', { mode: 'json' }).notNull().$type<Record<string, unknown>>(),
  label: text('label'),
  createdAt: text('created_at').notNull().default(sql`(datetime('now'))`),
});

export const rolePermissions = sqliteTable('role_permissions', {
  role: text('role').primaryKey(),
  canAccessAdmin: integer('can_access_admin', { mode: 'boolean' }).notNull().default(false),
  canManageUsers: integer('can_manage_users', { mode: 'boolean' }).notNull().default(false),
  canManagePages: integer('can_manage_pages', { mode: 'boolean' }).notNull().default(false),
  canManageArchive: integer('can_manage_archive', { mode: 'boolean' }).notNull().default(false),
  canManageSettings: integer('can_manage_settings', { mode: 'boolean' }).notNull().default(false),
  updatedAt: text('updated_at').notNull().default(sql`(datetime('now'))`),
});

export const contactMessages = sqliteTable('contact_messages', {
  id: text('id').primaryKey(),
  createdAt: text('created_at').notNull().default(sql`(datetime('now'))`),
  senderName: text('sender_name').notNull(),
  senderEmail: text('sender_email').notNull(),
  subject: text('subject'),
  message: text('message').notNull(),
  recipientLabel: text('recipient_label').notNull(),
  recipientId: text('recipient_id').notNull(),
  userAgent: text('user_agent'),
  remoteIp: text('remote_ip'),
});
