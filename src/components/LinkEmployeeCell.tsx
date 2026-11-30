import React, { useState } from 'react';
import { Link2 } from 'lucide-react';
import { apiGet, apiPost } from '../api/client';
import type { RbacUser } from '../data/rbacModel';

// One person = one HR employee record and, optionally, one login. A login without an employee is
// linked to an existing employee (without a login yet) or gets its employee record created, so the
// clock-ins reach Planning & Présence and the pay.
export const LinkEmployeeCell: React.FC<{ user: RbacUser; disabled?: boolean; onLinked: (u: RbacUser) => void }> = ({ user, disabled, onLinked }) => {
  const [open, setOpen] = useState(false);
  const [candidates, setCandidates] = useState<{ id: string; name: string; poste: string }[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (user.employeeName) return <>{user.employeeName}</>;
  const start = async () => {
    setOpen(true);
    setError(null);
    try {
      setCandidates(await apiGet('/users/link-candidates'));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Liste indisponible.');
    }
  };
  const link = async (body: { employeeId: string } | { create: true }) => {
    setBusy(true);
    setError(null);
    try {
      onLinked(await apiPost<RbacUser>(`/users/${user.id}/employee`, body));
      setOpen(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Lien impossible.');
    } finally {
      setBusy(false);
    }
  };
  if (!open) {
    return (
      <button type="button" disabled={disabled} onClick={() => void start()} className="inline-flex items-center gap-1 text-emerald-700 font-semibold hover:underline disabled:opacity-50 disabled:no-underline">
        <Link2 size={12} /> Lier à un employé
      </button>
    );
  }
  return (
    <div className="space-y-1 min-w-[180px]">
      {error && <p className="text-[11px] text-red-600">{error}</p>}
      {!candidates ? (
        <p className="text-[11px] text-gray-400">Chargement…</p>
      ) : (
        <select
          aria-label={`Employé à lier à ${user.fullName}`}
          disabled={busy}
          defaultValue=""
          onChange={(e) => {
            const v = e.target.value;
            if (v === '__new') void link({ create: true });
            else if (v) void link({ employeeId: v });
          }}
          className="w-full px-2 py-1 text-xs rounded-lg border border-gray-200 bg-white"
        >
          <option value="">Choisir…</option>
          {candidates.map((c) => <option key={c.id} value={c.id}>{c.name} · {c.poste}</option>)}
          <option value="__new">+ Créer sa fiche employé</option>
        </select>
      )}
      <button type="button" onClick={() => setOpen(false)} className="text-[11px] text-gray-500 hover:underline">Annuler</button>
    </div>
  );
};
