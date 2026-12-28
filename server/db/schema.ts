import { boolean, integer, jsonb, pgTable, index, serial, text, timestamp, unique, varchar } from 'drizzle-orm/pg-core'

import type { OutgoingInteractive } from '../services/whatsapp'

import type { WhatsAppRoute } from '../services/whatsapp-routing'

// Existing JSONB column; no schema migration. Legacy rows have no routing.
export type OutboxPayload = ({ kind: 'text', text: string } | OutgoingInteractive) & { routing?: WhatsAppRoute }

export const products = pgTable('products', {
  id: serial('id').primaryKey(),
  name: text('name').notNull(),
  description: text('description').notNull().default(''),
  priceCents: integer('price_cents').notNull(),
  currency: varchar('currency', { length: 3 }).notNull().default('USD'),
  imageUrl: text('image_url'),
  stock: integer('stock').notNull().default(0),
  active: boolean('active').notNull().default(true),
  createdAt: timestamp('created_at').notNull().defaultNow(),
})

export const customers = pgTable('customers', {
  id: serial('id').primaryKey(),
  // WhatsApp ID — the customer's phone number in international format
  waId: varchar('wa_id', { length: 20 }).notNull().unique(),
  name: text('name'),
  createdAt: timestamp('created_at').notNull().defaultNow(),
})

export const messages = pgTable('messages', {
  id: serial('id').primaryKey(),
  customerId: integer('customer_id').notNull().references(() => customers.id),
  role: varchar('role', { length: 10 }).notNull().$type<'user' | 'assistant'>(),
  content: text('content').notNull(),
  // Meta redelivers webhooks; the unique constraint lets us drop duplicates
  waMessageId: varchar('wa_message_id', { length: 128 }).unique(),
  wabaId: varchar('waba_id', { length: 30 }),
  phoneNumberId: varchar('phone_number_id', { length: 30 }),
  source: varchar('source', { length: 20 }),
  createdAt: timestamp('created_at').notNull().defaultNow(),
})

export const cartItems = pgTable('cart_items', {
  id: serial('id').primaryKey(),
  customerId: integer('customer_id').notNull().references(() => customers.id),
  productId: integer('product_id').notNull().references(() => products.id),
  quantity: integer('quantity').notNull().default(1),
}, table => [unique().on(table.customerId, table.productId)])

export const orders = pgTable('orders', {
  id: serial('id').primaryKey(),
  customerId: integer('customer_id').notNull().references(() => customers.id),
  status: varchar('status', { length: 20 }).notNull().default('pending')
    .$type<'pending' | 'confirmed' | 'shipped' | 'delivered' | 'cancelled'>(),
  totalCents: integer('total_cents').notNull(),
  currency: varchar('currency', { length: 3 }).notNull().default('USD'),
  createdAt: timestamp('created_at').notNull().defaultNow(),
})

export const orderItems = pgTable('order_items', {
  id: serial('id').primaryKey(),
  orderId: integer('order_id').notNull().references(() => orders.id),
  productId: integer('product_id').notNull().references(() => products.id),
  quantity: integer('quantity').notNull(),
  // Unit price captured at purchase time, so later catalog edits don't rewrite history
  priceCents: integer('price_cents').notNull(),
})

export const whatsappOutbox = pgTable('whatsapp_outbox', {
  id: serial('id').primaryKey(),
  inboundId: integer('inbound_id').notNull().references(() => messages.id),
  customerId: integer('customer_id').notNull().references(() => customers.id),
  position: integer('position').notNull(),
  payload: jsonb('payload').notNull().$type<OutboxPayload>(),
  status: varchar('status', { length: 20 }).notNull().default('queued')
    .$type<'queued' | 'sending' | 'accepted' | 'failed' | 'unknown' | 'sent' | 'delivered' | 'read' | 'delivery_failed'>(),
  attempts: integer('attempts').notNull().default(0),
  graphMessageId: text('graph_message_id'),
  errorCode: integer('error_code'),
  retryUntil: timestamp('retry_until', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, table => [unique().on(table.inboundId, table.position), index('whatsapp_outbox_customer_idx').on(table.customerId, table.id)])

/** Editable manual payment destinations. Demo rows are disabled until admin configures real details. */
export const paymentAccounts = pgTable('payment_accounts', {
  id: serial('id').primaryKey(),
  type: varchar('type', { length: 20 }).notNull().$type<'bank' | 'ewallet'>(),
  provider: varchar('provider', { length: 60 }).notNull(),
  accountNumber: varchar('account_number', { length: 100 }).notNull(),
  accountName: varchar('account_name', { length: 150 }).notNull(),
  active: boolean('active').notNull().default(false),
  createdAt: timestamp('created_at').notNull().defaultNow(),
})


// Registered candidates are intentionally separate from the existing active runtime route.
export const whatsappConnections = pgTable('whatsapp_connections', {
  id: serial('id').primaryKey(),
  label: varchar('label', { length: 100 }).notNull(),
  wabaId: varchar('waba_id', { length: 30 }).notNull(),
  phoneNumberId: varchar('phone_number_id', { length: 30 }).notNull().unique(),
  coexistence: boolean('coexistence'),
  enabled: boolean('enabled').notNull().default(false),
  accessTokenCiphertext: text('access_token_ciphertext'),
  onboardingStatus: varchar('onboarding_status', { length: 30 }),
  contactsSyncStatus: varchar('contacts_sync_status', { length: 30 }),
  historySyncStatus: varchar('history_sync_status', { length: 30 }),
  contactsRequestId: text('contacts_request_id'),
  historyRequestId: text('history_request_id'),
  syncProgress: integer('sync_progress'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
})


export const whatsappCoexistenceEvents = pgTable('whatsapp_coexistence_events', {
  id: serial('id').primaryKey(),
  eventKey: varchar('event_key', { length: 64 }).notNull().unique(),
  wabaId: varchar('waba_id', { length: 30 }).notNull(),
  phoneNumberId: varchar('phone_number_id', { length: 30 }).notNull(),
  field: varchar('field', { length: 30 }).notNull(),
  payload: jsonb('payload'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  processedAt: timestamp('processed_at', { withTimezone: true }),
})


/** Persistent switch allowing an administrator to disconnect the env-configured primary route. */
export const whatsappPrimaryControl = pgTable('whatsapp_primary_control', {
  id: integer('id').primaryKey(),
  disabled: boolean('disabled').notNull().default(false),
})
