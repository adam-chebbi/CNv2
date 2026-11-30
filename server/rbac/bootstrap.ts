import { randomUUID } from 'node:crypto';
import { db } from '../db/connection.js';
import {
  PERMISSION_KEYS,
  PRESET_ROLES,
  RIGHT_PRESETS,
  SUPER_ADMIN_ROLE_NAME,
  COMPTE_SAISIE_ROLE_NAME,
  GERANT_ROLE_NAME,
  HISTORIQUE_ACCESS_PERMISSION,
  DIRECTION_ROLE_NAME,
  PROFILE_STARTER_PERMISSIONS,
  PROFILE_DESCRIPTIONS,
  PROFILE_GRANT_WAVES,
} from '../../src/data/rbacModel.js';

interface RoleRow {
  id: string;
}

// A minimal, deliberately narrow starter set for the seeded "Compte Saisie" role — a Super Admin
// is free to widen or shrink this afterwards via the Roles & Permissions screen; this only decides
// what a brand-new data-entry account can do on day one. Includes products:view and hr:view
// because "Ajout manuel des ventes" needs them just to render (the product picker and the
// employee/shift dropdowns) — without them sales:create is granted but unusable.
const COMPTE_SAISIE_STARTER_PERMISSIONS = ['dashboard:view', 'sales:view', 'sales:create', 'stock:view', 'products:view', 'hr:view'];

// The same two prerequisites, re-applied additively on every boot even to an already-existing
// Compte Saisie role (INSERT OR IGNORE — never revokes anything a Super Admin configured). Without
// this, a role created before these were added to the starter set above stays permanently unable
// to actually use its own sales:create grant, with no obvious link between the two in the UI.
const COMPTE_SAISIE_REQUIRED_FOR_SALES_ENTRY = ['products:view', 'hr:view'];

const GERANT_STARTER_PERMISSIONS = [HISTORIQUE_ACCESS_PERMISSION];

const getRoleByName =(name: string): RoleRow | undefined =>
  db.prepare('SELECT id FROM roles WHERE name = ?').get(name) as RoleRow | undefined;

const createRole = (name: string, description: string, isSystem: boolean, permissions: string[]): string => {
  const id = randomUUID();
  db.prepare('INSERT INTO roles (id, name, description, is_system, created_at) VALUES (?, ?, ?, ?, ?)').run(
    id,
    name,
    description,
    isSystem ? 1 : 0,
    new Date().toISOString()
  );
  const insertPermission = db.prepare('INSERT OR IGNORE INTO role_permissions (role_id, permission_key) VALUES (?, ?)');
  permissions.forEach((key) => insertPermission.run(id, key));
  return id;
};

// Runs on every boot, before the request server starts accepting traffic — idempotent, so it's
// safe to call on a database that already has roles/users. Guarantees, on every boot:
//   1. The Super Admin role exists and carries every permission the catalog currently knows about
//      (re-synced each boot, so a permission added to the catalog later is automatically granted
//      to Super Admin without a migration — see the is_system bypass in requirePermission, which
//      makes this resync belt-and-braces rather than load-bearing).
//   2. The Compte Saisie role exists (created once, then left alone — a Super Admin may have
//      customized its permissions since).
//   3. No user is ever left with a NULL role_id (would otherwise be locked out of everything, since
//      requirePermission has nothing to check) — any such user is backfilled to Super Admin, which
//      only realistically happens once, right after the role_id column migration adds it to every
//      pre-existing account.
export const bootstrapRbac = (): void => {
  let superAdmin = getRoleByName(SUPER_ADMIN_ROLE_NAME);
  if (!superAdmin) {
    const id = createRole(SUPER_ADMIN_ROLE_NAME, 'Accès complet à toute l’application. Seul rôle autorisé à gérer les rôles et permissions.', true, PERMISSION_KEYS);
    superAdmin = { id };
  } else {
    const insertPermission = db.prepare('INSERT OR IGNORE INTO role_permissions (role_id, permission_key) VALUES (?, ?)');
    PERMISSION_KEYS.forEach((key) => insertPermission.run(superAdmin!.id, key));
  }

  const compteSaisie = getRoleByName(COMPTE_SAISIE_ROLE_NAME);
  if (!compteSaisie) {
    createRole(COMPTE_SAISIE_ROLE_NAME, 'Accès limité à la saisie quotidienne (ventes, consultation du stock).', false, COMPTE_SAISIE_STARTER_PERMISSIONS);
  } else {
    const insertPermission = db.prepare('INSERT OR IGNORE INTO role_permissions (role_id, permission_key) VALUES (?, ?)');
    COMPTE_SAISIE_REQUIRED_FOR_SALES_ENTRY.forEach((key) => insertPermission.run(compteSaisie.id, key));
  }

  // Created once, then left alone like Compte Saisie — a Super Admin assigns it to the café's
  // managers (or adds historique:access to any other role) from Rôles & permissions.
  if (!getRoleByName(GERANT_ROLE_NAME)) {
    createRole(GERANT_ROLE_NAME, 'Gérant du café : accès à l’application Historique & Comptage (saisie de la journée, comptages, notes).', false, GERANT_STARTER_PERMISSIONS);
  }

  db.prepare('UPDATE users SET role_id = ? WHERE role_id IS NULL').run(superAdmin.id);

  // One-time, idempotent backfill: 'hr:select_employee' is a new permission — granting it to every
  // role that already existed keeps today's "pick any employee on a sale/purchase/movement" behavior
  // working for current staff (a deliberate, non-breaking rollout choice). Gated on "no NON-Super-Admin
  // role has ever had this key" — checked against non-Super-Admin roles specifically, since Super
  // Admin always already has it from the PERMISSION_KEYS resync a few lines above, which would
  // otherwise make this look "already backfilled" on the very first boot and silently skip every
  // other role. Never re-runs once any such role has the key, so a Super Admin later revoking it
  // from a role isn't fought on the next restart.
  const NEW_PERMISSION_TO_GRANT_TO_EXISTING_ROLES = 'hr:select_employee';
  const alreadyBackfilled = db
    .prepare(
      `SELECT 1 FROM role_permissions rp JOIN roles r ON r.id = rp.role_id
       WHERE rp.permission_key = ? AND r.is_system = 0 LIMIT 1`
    )
    .get(NEW_PERMISSION_TO_GRANT_TO_EXISTING_ROLES);
  if (!alreadyBackfilled) {
    const allRoles = db.prepare('SELECT id FROM roles').all() as RoleRow[];
    const insertPermission = db.prepare('INSERT OR IGNORE INTO role_permissions (role_id, permission_key) VALUES (?, ?)');
    allRoles.forEach((role) => insertPermission.run(role.id, NEW_PERMISSION_TO_GRANT_TO_EXISTING_ROLES));
  }

  seedStaffProfiles();
};

// Point-of-sale profiles (Direction, Caisse, Serveur, Cuisine, Bar) are created once with their
// starter grants. The existing Gérant role receives the point-of-sale grants once as well (flag in
// pos_settings), so a later revocation by the direction is never undone on restart.
const seedStaffProfiles = (): void => {
  if (!getRoleByName(DIRECTION_ROLE_NAME)) {
    createRole(DIRECTION_ROLE_NAME, PROFILE_DESCRIPTIONS[DIRECTION_ROLE_NAME], false, PERMISSION_KEYS);
  }
  Object.entries(PROFILE_STARTER_PERMISSIONS).forEach(([name, permissions]) => {
    if (name === GERANT_ROLE_NAME) return;
    if (!getRoleByName(name)) createRole(name, PROFILE_DESCRIPTIONS[name] ?? name, false, permissions);
  });

  const insertPermission = db.prepare('INSERT OR IGNORE INTO role_permissions (role_id, permission_key) VALUES (?, ?)');
  const markDone = (flag: string) => db.prepare('INSERT INTO pos_settings (key, value, updated_at) VALUES (?, ?, ?)').run(flag, '1', new Date().toISOString());
  const isDone = (flag: string) => Boolean(db.prepare('SELECT 1 FROM pos_settings WHERE key = ?').get(flag));

  const FLAG = 'rbac_pos_profiles_seeded';
  if (!isDone(FLAG)) {
    const gerant = getRoleByName(GERANT_ROLE_NAME);
    if (gerant) PROFILE_STARTER_PERMISSIONS[GERANT_ROLE_NAME].forEach((key) => insertPermission.run(gerant.id, key));
    markDone(FLAG);
  }

  // The one-tap presets also exist as roles (Gérant complet, Caissier confirmé, Chef de rang): the
  // base role's current rights plus the preset's. Created once; the Direction may edit them after.
  if (!isDone('rbac_preset_roles')) {
    PRESET_ROLES.forEach((r) => {
      if (getRoleByName(r.name)) return;
      const base = getRoleByName(r.base);
      const baseKeys = base ? (db.prepare('SELECT permission_key AS k FROM role_permissions WHERE role_id = ?').all(base.id) as { k: string }[]).map((x) => x.k) : [];
      const preset = RIGHT_PRESETS.find((p) => p.id === r.presetId)?.permissions ?? [];
      createRole(r.name, r.description, false, [...new Set([...baseKeys, ...preset])].filter((k) => PERMISSION_KEYS.includes(k)));
    });
    markDone('rbac_preset_roles');
  }

  // One refund right: "Rembourser" (sales:refund) is folded into pos:correct. Whoever could refund
  // keeps that ability through pos:correct; the old key is removed everywhere.
  if (!isDone('rbac_fold_sales_refund')) {
    db.prepare("INSERT OR IGNORE INTO role_permissions (role_id, permission_key) SELECT role_id, 'pos:correct' FROM role_permissions WHERE permission_key = 'sales:refund'").run();
    db.prepare("INSERT OR IGNORE INTO user_permissions (user_id, permission_key, granted_by, granted_at) SELECT user_id, 'pos:correct', granted_by, granted_at FROM user_permissions WHERE permission_key = 'sales:refund'").run();
    db.prepare("DELETE FROM role_permissions WHERE permission_key = 'sales:refund'").run();
    db.prepare("DELETE FROM user_permissions WHERE permission_key = 'sales:refund'").run();
    markDone('rbac_fold_sales_refund');
  }

  PROFILE_GRANT_WAVES.forEach((wave) => {
    if (isDone(wave.flag)) return;
    Object.entries(wave.grants).forEach(([name, keys]) => {
      const role = getRoleByName(name);
      if (role) keys.forEach((key) => insertPermission.run(role.id, key));
    });
    Object.entries(wave.revokes ?? {}).forEach(([name, keys]) => {
      const role = getRoleByName(name);
      if (role) keys.forEach((key) => db.prepare('DELETE FROM role_permissions WHERE role_id = ? AND permission_key = ?').run(role.id, key));
    });
    markDone(wave.flag);
  });
};
