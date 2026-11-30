import React, { useEffect, useMemo, useState } from 'react';
import { Coffee, Minus, Plus, Search } from 'lucide-react';
import { useAuth } from '../auth/AuthContext';
import { createInternalConsumption } from '../api/internalConsumption';
import { posApi, type PosCatalog } from './api';
import { Btn, cx, ErrorNote, Field, inputCls, Loading, Modal, useAction } from './ui';

// "Consommation équipe" at the till: a staff drink or meal is internal consumption (stock deducted,
// no revenue), never an offer. It shows in the Rapport Z and the Fiche de consommation on its own line.

export const StaffConsumptionModal: React.FC<{ onClose: () => void; onDone?: () => void }> = ({ onClose, onDone }) => {
  const { user, hasPermission } = useAuth();
  const self = user?.employeeName ?? user?.fullName ?? '';
  const canPick = hasPermission('hr:select_employee');
  const [catalog, setCatalog] = useState<PosCatalog | null>(null);
  const [team, setTeam] = useState<string[]>([]);
  const [employee, setEmployee] = useState(self);
  const [q, setQ] = useState('');
  const [qty, setQty] = useState<Record<string, number>>({});
  const [comment, setComment] = useState('');
  const { busy, error, run } = useAction();

  useEffect(() => {
    void posApi.catalog().then(setCatalog).catch(() => setCatalog({ categories: [], articles: [], extras: [], incompatibleExtras: [] }));
    if (canPick) void posApi.waiters().then((w) => setTeam(w.map((x) => x.name))).catch(() => undefined);
  }, [canPick]);

  const fold = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  const articles = useMemo(() => (catalog?.articles ?? []).filter((a) => a.availability !== 'hidden' && (!q || fold(a.name).includes(fold(q)))), [catalog, q]);
  const chosen = (Object.entries(qty) as [string, number][]).filter(([, n]) => n > 0);
  const bump = (id: string, d: number) => setQty((m) => ({ ...m, [id]: Math.max(0, (m[id] ?? 0) + d) }));

  const save = () =>
    run(async () => {
      const items = chosen.map(([id, n]) => ({ productId: id, name: catalog!.articles.find((a) => a.id === id)?.name ?? id, qty: n }));
      await createInternalConsumption({ employee, items, comment: comment.trim() || undefined });
      onDone?.();
      onClose();
    });

  return (
    <Modal
      title="Consommation équipe"
      wide
      onClose={onClose}
      footer={
        <>
          <Btn onClick={onClose}>Annuler</Btn>
          <Btn variant="primary" busy={busy} disabled={chosen.length === 0 || !employee} onClick={save}>
            <Coffee size={16} /> Enregistrer ({chosen.reduce((s, [, n]) => s + n, 0)})
          </Btn>
        </>
      }
    >
      <ErrorNote message={error} />
      <p className="text-xs text-gray-500">Boisson ou repas du personnel : le stock est déduit, aucun chiffre d’affaires. Rien à encaisser, rien à offrir.</p>
      {canPick && team.length > 0 ? (
        <Field label="Pour">
          <select className={inputCls} value={employee} onChange={(e) => setEmployee(e.target.value)}>
            {[self, ...team.filter((t) => t !== self)].map((n) => <option key={n} value={n}>{n}</option>)}
          </select>
        </Field>
      ) : (
        <p className="text-sm">Pour : <strong>{self}</strong></p>
      )}
      <div className="relative">
        <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
        <input className={cx(inputCls, 'pl-9')} placeholder="Chercher un article" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Chercher un article" />
      </div>
      {!catalog ? (
        <Loading />
      ) : (
        <div className="grid sm:grid-cols-2 gap-2 max-h-[45vh] overflow-y-auto">
          {articles.map((a) => (
            <div key={a.id} className={cx('flex items-center gap-2 rounded-xl border px-3 py-2', qty[a.id] ? 'border-emerald-400 bg-emerald-50' : 'border-gray-200')}>
              <button className="flex-1 text-left text-sm font-semibold truncate min-h-[40px]" onClick={() => bump(a.id, 1)}>{a.name}</button>
              {qty[a.id] ? (
                <>
                  <button onClick={() => bump(a.id, -1)} aria-label={`Retirer un ${a.name}`} className="w-10 h-10 rounded-lg border border-gray-200 flex items-center justify-center"><Minus size={14} /></button>
                  <span className="w-6 text-center font-bold tabular-nums">{qty[a.id]}</span>
                </>
              ) : null}
              <button onClick={() => bump(a.id, 1)} aria-label={`Ajouter un ${a.name}`} className="w-10 h-10 rounded-lg border border-gray-200 flex items-center justify-center"><Plus size={14} /></button>
            </div>
          ))}
        </div>
      )}
      <Field label="Commentaire (facultatif)"><input className={inputCls} value={comment} onChange={(e) => setComment(e.target.value)} /></Field>
    </Modal>
  );
};
