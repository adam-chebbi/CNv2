import { randomBytes } from 'node:crypto';
import type Database from 'better-sqlite3';
import { db } from '../db/connection.js';
import { ApiError, notFound } from '../middleware/errors.js';

// The printed QR code is a sticker ("slot") with a fixed short code, never a table: which table a
// sticker opens is a setting, changed in "Carrés & QR codes" without reprinting anything.
// URL printed: <site vitrine>/q/<code>. Old stickers (/t/<qr_token>) keep working.

const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // no 0/O, 1/I/L
const newCode = (): string => Array.from(randomBytes(5), (b) => ALPHABET[b % ALPHABET.length]).join('');

export const uniqueSlotCode = (database: Database.Database = db): string => {
  for (;;) {
    const code = newCode();
    if (!database.prepare('SELECT 1 FROM qr_slots WHERE code = ?').get(code)) return code;
  }
};

export const createSlot = (tableId: string | null, label: string | null = null, legacyToken: string | null = null, database: Database.Database = db): string => {
  const code = uniqueSlotCode(database);
  database
    .prepare("INSERT INTO qr_slots (code, table_id, status, label, legacy_token, created_at) VALUES (?, ?, 'active', ?, ?, ?)")
    .run(code, tableId, label, legacyToken, new Date().toISOString());
  return code;
};

/** Every live table gets one sticker; old tokens are kept so printed codes still open their table. */
export const ensureTableSlots = (database: Database.Database): void => {
  const missing = database
    .prepare('SELECT id, qr_token FROM dining_tables t WHERE archived_at IS NULL AND NOT EXISTS (SELECT 1 FROM qr_slots s WHERE s.table_id = t.id)')
    .all() as { id: string; qr_token: string }[];
  missing.forEach((t) => createSlot(t.id, null, t.qr_token, database));
};

export interface QrTable {
  id: string;
  name: string;
  qr_token: string;
}

/** The table a scanned code opens: a sticker code, or an old printed token. */
export const resolveQr = (codeOrToken: string): QrTable => {
  const code = codeOrToken.trim().toUpperCase();
  const slot = db.prepare('SELECT table_id, status FROM qr_slots WHERE code = ? OR legacy_token = ?').get(code, codeOrToken) as
    | { table_id: string | null; status: string }
    | undefined;
  if (slot) {
    if (slot.status !== 'active') throw new ApiError(410, 'Ce QR code n’est plus actif. Demandez à notre équipe.');
    if (!slot.table_id) throw new ApiError(409, 'Ce QR code n’est attribué à aucune table pour le moment. Demandez à notre équipe.');
    const t = db.prepare('SELECT id, name, qr_token FROM dining_tables WHERE id = ? AND archived_at IS NULL').get(slot.table_id) as QrTable | undefined;
    if (!t) throw notFound('Table');
    return t;
  }
  const legacy = db.prepare('SELECT id, name, qr_token FROM dining_tables WHERE qr_token = ? AND archived_at IS NULL').get(codeOrToken) as QrTable | undefined;
  if (!legacy) throw notFound('Table');
  return legacy;
};
