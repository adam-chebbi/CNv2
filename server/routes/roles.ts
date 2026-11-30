import { randomBytes } from 'node:crypto';
import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { db } from '../db/connection.js';
import { asyncHandler, ApiError, notFound } from '../middleware/errors.js';
import { requireAuth, requirePermission, requireAnyPermission } from '../middleware/auth.js';
import { recordActivity } from '../lib/activity.js';
import { hashPassword } from '../lib/password.js';
import { groupPermissionsByModule, isKnownPermissionKey, MANAGE_ROLES_PERMISSION, PERMISSIONS } from '../../src/data/rbacModel.js';
import { assertCanModifySuperAdminTarget } from '../lib/userGuards.js';
import { userGrants } from '../lib/permissions.js';

export const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_PATTERN = /^(\+216)?\d{8}$/;

interface RoleRow {
  id: string;
  name: string;
  description: string | null;
  is_system: number;
  created_at: string;
}

interface PermissionRow {
  permission_key: string;
}

interface UserCountRow {
  role_id: string;
  count: number;
}

const permissionsArraySchema = z
  .array(z.string())
  .refine((keys) => keys.every(isKnownPermissionKey), { message: 'Clé de permission inconnue.' });

const serializeRole = (row: RoleRow, permissions: string[], userCount: number) => ({
  id: row.id,
  name: row.name,
  description: row.description ?? '',
  isSystem: row.is_system === 1,
  permissions,
  userCount,
  createdAt: row.created_at,
});

const listRolesWithDetails = () => {
  const roles = db.prepare('SELECT id, name, description, is_system, created_at FROM roles ORDER BY is_system DESC, created_at ASC').all() as RoleRow[];
  const permissionRows = db.prepare('SELECT role_id, permission_key FROM role_permissions').all() as { role_id: string; permission_key: string }[];
  const userCounts = db.prepare('SELECT role_id, COUNT(*) as count FROM users WHERE role_id IS NOT NULL GROUP BY role_id').all() as UserCountRow[];

  const permissionsByRole = new Map<string, string[]>();
  permissionRows.forEach((r) => {
    const list = permissionsByRole.get(r.role_id) ?? [];
    list.push(r.permission_key);
    permissionsByRole.set(r.role_id, list);
  });
  const countByRole = new Map(userCounts.map((r) => [r.role_id, r.count]));

  return roles.map((r) => serializeRole(r, permissionsByRole.get(r.id) ?? [], countByRole.get(r.id) ?? 0));
};

export const rolesRouter = Router();
rolesRouter.use(requireAuth);

// The permission catalog is fixed, code-defined data (src/data/rbacModel.ts) — this endpoint just
// exposes it to the client so the Roles & Permissions matrix doesn't need to duplicate it, while
// still gating it behind roles:manage since it's only ever useful on that screen.
rolesRouter.get(
  '/permissions',
  requirePermission(MANAGE_ROLES_PERMISSION),
  asyncHandler((_req, res) => {
    res.json({ groups: groupPermissionsByModule() });
  })
);

// Also reachable with just hr:manage (not only roles:manage) — the employee form's optional
// "Compte de connexion" section needs the role list to populate its picker, without needing full
// Roles & Permissions access itself.
rolesRouter.get(
  '/roles',
  requireAnyPermission(MANAGE_ROLES_PERMISSION, 'hr:manage'),
  asyncHandler((_req, res) => {
    res.json(listRolesWithDetails());
  })
);

const roleSchema = z.object({
  name: z.string().min(1, 'Le nom du rôle est obligatoire.').max(100),
  description: z.string().max(500).optional().default(''),
  permissions: permissionsArraySchema.optional().default([]),
});

rolesRouter.post(
  '/roles',
  requirePermission(MANAGE_ROLES_PERMISSION),
  asyncHandler((req, res) => {
    const body = roleSchema.parse(req.body);
    const trimmedName = body.name.trim();
    const duplicate = db.prepare('SELECT id FROM roles WHERE LOWER(name) = LOWER(?)').get(trimmedName);
    if (duplicate) throw new ApiError(409, 'Ce nom de rôle est déjà utilisé.');

    const id = randomUUID();
    const tx = db.transaction(() => {
      db.prepare('INSERT INTO roles (id, name, description, is_system, created_at) VALUES (?, ?, ?, 0, ?)').run(
        id,
        trimmedName,
        body.description,
        new Date().toISOString()
      );
      const insertPermission = db.prepare('INSERT OR IGNORE INTO role_permissions (role_id, permission_key) VALUES (?, ?)');
      body.permissions.forEach((key) => insertPermission.run(id, key));
    });
    tx();

    recordActivity('Rôles & permissions', 'Création', `Rôle "${trimmedName}" créé.`, req.user!.fullName);
    const [role] = listRolesWithDetails().filter((r) => r.id === id);
    res.status(201).json(role);
  })
);

const roleUpdateSchema = z.object({
  name: z.string().min(1, 'Le nom du rôle est obligatoire.').max(100).optional(),
  description: z.string().max(500).optional(),
  permissions: permissionsArraySchema.optional(),
});

rolesRouter.put(
  '/roles/:id',
  requirePermission(MANAGE_ROLES_PERMISSION),
  asyncHandler((req, res) => {
    const row = db.prepare('SELECT id, name, description, is_system, created_at FROM roles WHERE id = ?').get(req.params.id) as RoleRow | undefined;
    if (!row) throw notFound('Rôle');
    if (row.is_system === 1) throw new ApiError(403, 'Le rôle Super Admin ne peut pas être modifié.');

    const body = roleUpdateSchema.parse(req.body);
    const trimmedName = body.name?.trim();
    if (trimmedName) {
      const duplicate = db.prepare('SELECT id FROM roles WHERE LOWER(name) = LOWER(?) AND id != ?').get(trimmedName, row.id);
      if (duplicate) throw new ApiError(409, 'Ce nom de rôle est déjà utilisé.');
    }

    const tx = db.transaction(() => {
      if (trimmedName !== undefined || body.description !== undefined) {
        db.prepare('UPDATE roles SET name = ?, description = ? WHERE id = ?').run(
          trimmedName ?? row.name,
          body.description ?? row.description ?? '',
          row.id
        );
      }
      if (body.permissions !== undefined) {
        db.prepare('DELETE FROM role_permissions WHERE role_id = ?').run(row.id);
        const insertPermission = db.prepare('INSERT OR IGNORE INTO role_permissions (role_id, permission_key) VALUES (?, ?)');
        body.permissions.forEach((key) => insertPermission.run(row.id, key));
      }
    });
    tx();

    recordActivity('Rôles & permissions', 'Modification', `Rôle "${trimmedName ?? row.name}" mis à jour.`, req.user!.fullName);
    const [role] = listRolesWithDetails().filter((r) => r.id === row.id);
    res.json(role);
  })
);

rolesRouter.delete(
  '/roles/:id',
  requirePermission(MANAGE_ROLES_PERMISSION),
  asyncHandler((req, res) => {
    const row = db.prepare('SELECT id, name, is_system FROM roles WHERE id = ?').get(req.params.id) as
      | { id: string; name: string; is_system: number }
      | undefined;
    if (!row) throw notFound('Rôle');
    if (row.is_system === 1) throw new ApiError(403, 'Le rôle Super Admin ne peut pas être supprimé.');

    const { count } = db.prepare('SELECT COUNT(*) as count FROM users WHERE role_id = ?').get(row.id) as { count: number };
    if (count > 0) throw new ApiError(409, 'Ce rôle est assigné à un ou plusieurs utilisateurs. Réassignez-les avant de le supprimer.');

    db.prepare('DELETE FROM roles WHERE id = ?').run(row.id);
    recordActivity('Rôles & permissions', 'Suppression', `Rôle "${row.name}" supprimé.`, req.user!.fullName);
    res.status(204).end();
  })
);

// --- Utilisateurs (comptes de connexion) ----------------------------------------------------
// A minimal user directory lives here rather than as its own sidebar module, per the same
// header-dropdown-only placement as the rest of Roles & Permissions — creating/assigning users to
// roles is part of the same screen and the same roles:manage permission.

interface UserRow {
  id: string;
  full_name: string;
  cin: string;
  email: string | null;
  phone: string | null;
  role_id: string | null;
  role_name: string | null;
  role_is_system: number | null;
  must_change_password: number;
  employee_id: string | null;
  employee_name: string | null;
  is_active: number;
  created_at: string;
  last_login_at: string | null;
}

// Users are now created exclusively from the employee form's optional "Compte de connexion"
// section (see POST /hr/employees) — this list is management-only: who's linked to which employee,
// reset a password, activate/deactivate. There is no POST /users here any more.
const listUsersWithRole = () =>
  (db
    .prepare(
      `SELECT u.id, u.full_name, u.cin, u.email, u.phone, u.role_id, r.name AS role_name, r.is_system AS role_is_system, u.must_change_password,
              u.employee_id, (e.first_name || ' ' || e.last_name) AS employee_name, u.is_active, u.created_at,
              (SELECT MAX(created_at) FROM sessions s WHERE s.user_id = u.id) AS last_login_at
       FROM users u LEFT JOIN roles r ON r.id = u.role_id LEFT JOIN employees e ON e.id = u.employee_id
       ORDER BY u.created_at ASC`
    )
    .all() as UserRow[])
    .map((u) => ({
      id: u.id,
      fullName: u.full_name,
      cin: u.cin,
      email: u.email ?? '',
      phone: u.phone ?? '',
      roleId: u.role_id,
      roleName: u.role_name,
      isSuperAdmin: u.role_is_system === 1,
      mustChangePassword: u.must_change_password === 1,
      employeeId: u.employee_id,
      employeeName: u.employee_name,
      isActive: u.is_active === 1,
      createdAt: u.created_at,
      lastLoginAt: u.last_login_at,
      extraPermissions: userGrants(u.id),
    }));

rolesRouter.get(
  '/users',
  requirePermission(MANAGE_ROLES_PERMISSION),
  asyncHandler((_req, res) => {
    res.json(listUsersWithRole());
  })
);

// Only a Super Admin can make someone Super Admin: otherwise anyone with roles:manage could create an
// account above themselves that they can no longer change or deactivate.
export const assertRoleExists = (roleId: string, actor: { isSuperAdmin: boolean }): void => {
  const role = db.prepare('SELECT id, is_system FROM roles WHERE id = ?').get(roleId) as { id: string; is_system: number } | undefined;
  if (!role) throw new ApiError(400, 'Rôle introuvable.');
  if (role.is_system === 1 && !actor.isSuperAdmin) throw new ApiError(403, 'Seul le Super Admin peut donner le rôle Super Admin.');
};

// Case-insensitive — "Sami@CafeNoir.tn" and "sami@cafenoir.tn" must be treated as the same login
// identifier, matching how POST /auth/login resolves it (LOWER(u.email) = ?).
const assertEmailPhoneAvailable = (email: string, phone: string, excludeUserId?: string): void => {
  if (email) {
    const dup = db.prepare('SELECT id FROM users WHERE LOWER(email) = LOWER(?) AND id != ?').get(email, excludeUserId ?? '');
    if (dup) throw new ApiError(409, 'Cette adresse email est déjà utilisée par un autre compte.');
  }
  if (phone) {
    const dup = db.prepare('SELECT id FROM users WHERE phone = ? AND id != ?').get(phone, excludeUserId ?? '');
    if (dup) throw new ApiError(409, 'Ce numéro de téléphone est déjà utilisé par un autre compte.');
  }
};

// Resets an existing account's password back to its own CIN (forgotten password, account handed to
// someone new, etc.) — same rule as account creation, and forces the change-password screen again
// on next login (must_change_password), so every reset always ends with the user picking a real
// password of their own before they can do anything else.
rolesRouter.post(
  '/users/:id/reset-password',
  requirePermission(MANAGE_ROLES_PERMISSION),
  asyncHandler((req, res) => {
    const existing = db.prepare('SELECT id, full_name, cin FROM users WHERE id = ?').get(req.params.id) as
      | { id: string; full_name: string; cin: string }
      | undefined;
    if (!existing) throw notFound('Utilisateur');
    assertCanModifySuperAdminTarget(req.user!, existing.id);

    // A random temporary password (not the CIN, which colleagues know), and every open session ends:
    // a lost or stolen phone is logged out at once and cannot pick the new password itself.
    const alphabet = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
    const temporaryPassword = Array.from(randomBytes(8), (b) => alphabet[b % alphabet.length]).join('');
    const now = new Date().toISOString();
    db.transaction(() => {
      db.prepare(
        'UPDATE users SET password_hash = ?, must_change_password = 1, failed_login_attempts = 0, locked_until = NULL, password_updated_at = ? WHERE id = ?'
      ).run(hashPassword(temporaryPassword), now, existing.id);
      db.prepare('UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL').run(now, existing.id);
    })();

    recordActivity('Rôles & permissions', 'Modification', `Mot de passe réinitialisé — ${existing.full_name} (toutes ses sessions fermées).`, req.user!.fullName);
    res.json({ temporaryPassword });
  })
);

const userUpdateSchema = z.object({
  fullName: z.string().min(1).max(150).optional(),
  email: z.string().trim().regex(EMAIL_PATTERN, 'Adresse email invalide.').optional().or(z.literal('')),
  phone: z.string().trim().regex(PHONE_PATTERN, 'Numéro de téléphone invalide.').optional().or(z.literal('')),
  roleId: z.string().min(1).optional(),
});

// Guards against ending up with zero Super Admin accounts, which would permanently lock everyone
// out of Roles & Permissions (no one left with roles:manage to fix it) — checked before any role
// reassignment or deletion actually touches the last remaining one.
const assertNotLastSuperAdmin = (userId: string): void => {
  const target = db
    .prepare(`SELECT r.is_system FROM users u LEFT JOIN roles r ON r.id = u.role_id WHERE u.id = ?`)
    .get(userId) as { is_system: number | null } | undefined;
  if (!target || target.is_system !== 1) return;

  const { count } = db
    .prepare(`SELECT COUNT(*) as count FROM users u JOIN roles r ON r.id = u.role_id WHERE r.is_system = 1`)
    .get() as { count: number };
  if (count <= 1) throw new ApiError(409, 'Impossible : il doit toujours rester au moins un compte Super Admin.');
};

rolesRouter.put(
  '/users/:id',
  requirePermission(MANAGE_ROLES_PERMISSION),
  asyncHandler((req, res) => {
    const existing = db.prepare('SELECT id FROM users WHERE id = ?').get(req.params.id);
    if (!existing) throw notFound('Utilisateur');
    assertCanModifySuperAdminTarget(req.user!, req.params.id);

    const body = userUpdateSchema.parse(req.body);
    if (body.roleId !== undefined) {
      assertRoleExists(body.roleId, req.user!);
      assertNotLastSuperAdmin(req.params.id);
    }
    if (body.email !== undefined || body.phone !== undefined) {
      assertEmailPhoneAvailable(body.email ?? '', body.phone ?? '', req.params.id);
    }

    const tx = db.transaction(() => {
      if (body.fullName !== undefined) db.prepare('UPDATE users SET full_name = ? WHERE id = ?').run(body.fullName.trim(), req.params.id);
      if (body.roleId !== undefined) db.prepare('UPDATE users SET role_id = ? WHERE id = ?').run(body.roleId, req.params.id);
      if (body.email !== undefined) db.prepare('UPDATE users SET email = ? WHERE id = ?').run(body.email || null, req.params.id);
      if (body.phone !== undefined) db.prepare('UPDATE users SET phone = ? WHERE id = ?').run(body.phone || null, req.params.id);
    });
    tx();

    recordActivity('Rôles & permissions', 'Modification', `Utilisateur mis à jour.`, req.user!.fullName);
    const [updated] = listUsersWithRole().filter((u) => u.id === req.params.id);
    res.json(updated);
  })
);

// Deactivating replaces deletion for login accounts: the account, its history, and everything it's
// linked to (an employee record, activity log entries...) all stay exactly as they are — only
// future logins are blocked. Revokes active sessions immediately, same as the old delete route did.
rolesRouter.post(
  '/users/:id/deactivate',
  requirePermission(MANAGE_ROLES_PERMISSION),
  asyncHandler((req, res) => {
    const existing = db.prepare('SELECT id, full_name FROM users WHERE id = ?').get(req.params.id) as { id: string; full_name: string } | undefined;
    if (!existing) throw notFound('Utilisateur');
    if (existing.id === req.user!.id) throw new ApiError(400, 'Vous ne pouvez pas désactiver votre propre compte.');
    assertCanModifySuperAdminTarget(req.user!, existing.id);
    assertNotLastSuperAdmin(req.params.id);

    const tx = db.transaction(() => {
      db.prepare('UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL').run(new Date().toISOString(), existing.id);
      db.prepare('UPDATE users SET is_active = 0 WHERE id = ?').run(existing.id);
    });
    tx();

    recordActivity('Rôles & permissions', 'Modification', `Utilisateur désactivé — ${existing.full_name}.`, req.user!.fullName);
    const [updated] = listUsersWithRole().filter((u) => u.id === existing.id);
    res.json(updated);
  })
);

rolesRouter.post(
  '/users/:id/reactivate',
  requirePermission(MANAGE_ROLES_PERMISSION),
  asyncHandler((req, res) => {
    const existing = db.prepare('SELECT id, full_name FROM users WHERE id = ?').get(req.params.id) as { id: string; full_name: string } | undefined;
    if (!existing) throw notFound('Utilisateur');
    assertCanModifySuperAdminTarget(req.user!, existing.id);

    db.prepare('UPDATE users SET is_active = 1 WHERE id = ?').run(existing.id);

    recordActivity('Rôles & permissions', 'Modification', `Utilisateur réactivé — ${existing.full_name}.`, req.user!.fullName);
    const [updated] = listUsersWithRole().filter((u) => u.id === existing.id);
    res.json(updated);
  })
);

// Rights granted to one person on top of their profile ("if granted"). Replaces the person's whole
// set; the activity log keeps what was added and removed, and by whom. Takes effect on the person's
// next request (permissions are read per request).
rolesRouter.put(
  '/users/:id/permissions',
  requirePermission(MANAGE_ROLES_PERMISSION),
  asyncHandler((req, res) => {
    const { permissions } = z.object({ permissions: permissionsArraySchema }).parse(req.body);
    const existing = db.prepare('SELECT id, full_name FROM users WHERE id = ?').get(req.params.id) as { id: string; full_name: string } | undefined;
    if (!existing) throw notFound('Utilisateur');
    assertCanModifySuperAdminTarget(req.user!, existing.id);
    if (existing.id === req.user!.id) throw new ApiError(400, 'Vous ne pouvez pas modifier vos propres droits.');

    const before = new Set(userGrants(existing.id));
    const after = new Set(permissions);
    const added = [...after].filter((k) => !before.has(k));
    const removed = [...before].filter((k) => !after.has(k));
    if (added.length || removed.length) {
      const now = new Date().toISOString();
      const label = (k: string) => PERMISSIONS.find((p) => p.key === k)?.label ?? k;
      const parts = [added.length ? `ajoutés : ${added.map(label).join(', ')}` : '', removed.length ? `retirés : ${removed.map(label).join(', ')}` : ''].filter(Boolean);
      db.transaction(() => {
        removed.forEach((k) => db.prepare('DELETE FROM user_permissions WHERE user_id = ? AND permission_key = ?').run(existing.id, k));
        added.forEach((k) => db.prepare('INSERT INTO user_permissions (user_id, permission_key, granted_by, granted_at) VALUES (?, ?, ?, ?)').run(existing.id, k, req.user!.fullName, now));
        recordActivity('Rôles & permissions', 'Modification', `Droits personnels de ${existing.full_name} — ${parts.join(' ; ')}.`, req.user!.fullName, {
          userId: req.user!.id, entityType: 'user', entityId: existing.id, before: [...before].sort(), after: [...after].sort(),
        });
      })();
    }
    const [updated] = listUsersWithRole().filter((u) => u.id === existing.id);
    res.json(updated);
  })
);

// One person = one HR employee record, and optionally one login (users.employee_id). A login
// without an employee is linked to one that has no login yet, or gets its employee record created.
rolesRouter.get(
  '/users/link-candidates',
  requirePermission(MANAGE_ROLES_PERMISSION),
  asyncHandler((_req, res) => {
    res.json(
      db
        .prepare("SELECT e.id, e.first_name || ' ' || e.last_name AS name, e.poste FROM employees e WHERE e.status = 'Actif' AND NOT EXISTS (SELECT 1 FROM users u WHERE u.employee_id = e.id) ORDER BY e.first_name")
        .all()
    );
  })
);

rolesRouter.post(
  '/users/:id/employee',
  requirePermission(MANAGE_ROLES_PERMISSION),
  asyncHandler((req, res) => {
    const body = z.union([z.object({ employeeId: z.string().min(1) }), z.object({ create: z.literal(true), poste: z.string().trim().max(60).optional() })]).parse(req.body);
    const user = db.prepare('SELECT id, full_name, cin, phone, employee_id FROM users WHERE id = ?').get(req.params.id) as
      | { id: string; full_name: string; cin: string; phone: string | null; employee_id: string | null }
      | undefined;
    if (!user) throw notFound('Utilisateur');
    assertCanModifySuperAdminTarget(req.user!, user.id);
    if (user.employee_id) throw new ApiError(409, 'Ce compte est déjà lié à un employé.');
    let employeeId: string;
    if ('employeeId' in body) {
      const employee = db.prepare('SELECT id FROM employees WHERE id = ?').get(body.employeeId) as { id: string } | undefined;
      if (!employee) throw notFound('Employé');
      if (db.prepare('SELECT 1 FROM users WHERE employee_id = ?').get(employee.id)) throw new ApiError(409, 'Cet employé a déjà un compte de connexion.');
      employeeId = employee.id;
    } else {
      const [first, ...rest] = user.full_name.trim().split(/\s+/);
      employeeId = randomUUID();
      const today = new Date().toISOString().slice(0, 10);
      db.prepare(
        `INSERT INTO employees (id, first_name, last_name, phone, photo_url, poste, entry_date, status, salary, cin_number, cin_issue_date, cin_document, created_at)
         VALUES (?, ?, ?, ?, NULL, ?, ?, 'Actif', 0, ?, '', NULL, ?)`
      ).run(employeeId, first || user.full_name, rest.join(' ') || '-', user.phone ?? '', body.poste || 'Équipe', today, user.cin, today);
    }
    db.prepare('UPDATE users SET employee_id = ? WHERE id = ?').run(employeeId, user.id);
    recordActivity('Rôles & permissions', 'Modification', `Compte ${user.full_name} lié à sa fiche employé${'create' in body ? ' (créée)' : ''}.`, req.user!.fullName);
    const [updated] = listUsersWithRole().filter((u) => u.id === user.id);
    res.json(updated);
  })
);
