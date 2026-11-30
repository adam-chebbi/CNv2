import React, { useState } from 'react';
import QRCode from 'qrcode';
import { CheckCircle2, LayoutDashboard, PenTool, Plus, Printer, RefreshCw, Trash2 } from 'lucide-react';
import { useAuth } from '../auth/AuthContext';
import { posApi, type FloorState, type FloorTable, type QrSlot, type TableInput } from './api';
import { Badge, Btn, Card, cx, dateTime, Empty, ErrorNote, Field, inputCls, Loading, Modal, openPosScreen, PageHeader, useAction, useLoader } from './ui';

// Carrés & QR codes, and the table identity form used by the designer (cahier des charges §6.4, §17.3).
// Tables are created, moved and resized in the designer only (FloorDesignerPage).


// The printed QR opens the public showcase site, never the system: <site vitrine>/q/<code>.
const qrUrl = (base: string, code: string) => `${base.replace(/\/$/, '')}/q/${code}`;

const printQrSheet = async (slots: QrSlot[], base: string) => {
  const cards = await Promise.all(
    slots.map(async (s) => {
      const url = qrUrl(base, s.code);
      const img = await QRCode.toDataURL(url, { margin: 1, width: 360, errorCorrectionLevel: 'M' });
      const title = s.tableName ? `Table ${s.tableName.replace(/</g, '')}` : '';
      return `<div class="card"><p class="brand">Café Noir</p><img src="${img}" alt=""><p class="t">${title}</p><p class="s">Scannez pour voir le menu et commander</p><p class="u">${s.code}</p></div>`;
    })
  );
  const html = `<!doctype html><html lang="fr"><head><meta charset="utf-8"><title>QR codes des tables</title><style>
@page { size: A4; margin: 10mm; } body { font-family: Arial, sans-serif; margin: 0; }
.grid { display: grid; grid-template-columns: repeat(2, 1fr); gap: 8mm; }
.card { border: 1px dashed #999; border-radius: 6mm; padding: 6mm; text-align: center; break-inside: avoid; }
.card img { width: 55mm; height: 55mm; } .brand { font: bold 18px Georgia, serif; margin: 0 0 2mm; } .t { font-size: 22px; font-weight: bold; margin: 2mm 0 0; min-height: 26px; }
.s { font-size: 12px; color: #444; margin: 1mm 0; } .u { font-size: 11px; color: #777; letter-spacing: 2px; margin: 0; }
</style></head><body><div class="grid">${cards.join('')}</div></body></html>`;
  const w = window.open('', '_blank');
  if (!w) return;
  w.document.write(html);
  w.document.close();
  w.onload = () => w.print();
};

// Stickers are printed once. A sticker is assigned to a table here; a damaged or copied one is
// switched off and a spare one takes its place, without reprinting the others.
const QrSlotsCard: React.FC<{ floor: FloorState; base: string | null }> = ({ floor, base }) => {
  const slots = useLoader(() => posApi.qrSlots(), []);
  const [spare, setSpare] = useState('4');
  const { busy, error, setError, run } = useAction();
  const list = slots.data ?? [];
  const print = (items: QrSlot[]) =>
    run(async () => {
      if (!base) return;
      await printQrSheet(items, base);
      await Promise.all(items.filter((s) => !s.printedAt).map((s) => posApi.updateQrSlot(s.code, { printed: true })));
      await slots.reload();
    });
  const notPrinted = list.filter((s) => s.status === 'active' && !s.printedAt);
  return (
    <Card
      title="QR codes des tables"
      actions={
        <div className="flex flex-wrap gap-2">
          <Btn size="sm" disabled={!base || notPrinted.length === 0} busy={busy} onClick={() => print(notPrinted)}><Printer size={14} /> Imprimer les nouveaux ({notPrinted.length})</Btn>
          <Btn size="sm" variant="ghost" disabled={!base || list.length === 0} busy={busy} onClick={() => print(list.filter((s) => s.status === 'active'))}>Tout réimprimer</Btn>
        </div>
      }
    >
      <ErrorNote message={error ?? slots.error} onClose={() => setError(null)} />
      {!base && (
        <p className="text-sm text-amber-800 bg-amber-50 border border-amber-200 rounded-xl p-3">
          Renseignez l’adresse du site vitrine dans Paramètres caisse avant d’imprimer : les QR codes ouvrent le site public, jamais l’adresse du système.
        </p>
      )}
      <p className="text-xs text-gray-500">
        Un QR code imprimé ne change jamais. Pour une table renommée, déplacée ou fusionnée, changez simplement la table attribuée. Un QR abîmé ou copié se désactive ; un QR de réserve le remplace.
      </p>
      {slots.loading ? <Loading /> : list.length === 0 ? <Empty>Aucun QR code.</Empty> : (
        <ul className="divide-y divide-gray-100">
          {list.map((s) => (
            <li key={s.code} className={cx('py-2 flex flex-wrap items-center gap-2 text-sm', s.status === 'disabled' && 'opacity-60')}>
              <span className="w-20 font-mono font-semibold tracking-widest">{s.code}</span>
              <select
                aria-label={`Table du QR ${s.code}`}
                className={cx(inputCls, 'w-48 min-h-[38px] py-1')}
                value={s.tableId ?? ''}
                disabled={busy || s.status === 'disabled'}
                onChange={(e) => run(async () => { await posApi.updateQrSlot(s.code, { tableId: e.target.value || null }); await slots.reload(); })}
              >
                <option value="">Réserve (aucune table)</option>
                {floor.tables.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
              </select>
              <span className="flex-1 text-xs text-gray-500">{s.status === 'disabled' ? 'Désactivé' : s.printedAt ? `Imprimé le ${dateTime(s.printedAt)}` : 'Pas encore imprimé'}</span>
              {base && s.status === 'active' && <Btn size="sm" variant="ghost" busy={busy} onClick={() => print([s])}><Printer size={13} /> Imprimer</Btn>}
              <Btn
                size="sm"
                variant="ghost"
                busy={busy}
                onClick={() => run(async () => {
                  if (s.status === 'active' && !window.confirm(`Désactiver le QR ${s.code} ? Il n’ouvrira plus aucune table.`)) return;
                  await posApi.updateQrSlot(s.code, { status: s.status === 'active' ? 'disabled' : 'active' });
                  await slots.reload();
                })}
              >
                {s.status === 'active' ? 'Désactiver' : 'Réactiver'}
              </Btn>
            </li>
          ))}
        </ul>
      )}
      <form className="flex flex-wrap items-end gap-2 pt-2 border-t border-gray-100" onSubmit={(e) => { e.preventDefault(); void run(async () => { await posApi.createQrSlots(Math.max(1, Math.min(50, Number(spare) || 1))); await slots.reload(); }); }}>
        <Field label="QR codes de réserve à créer"><input className={cx(inputCls, 'w-24')} inputMode="numeric" value={spare} onChange={(e) => setSpare(e.target.value.replace(/\D/g, ''))} /></Field>
        <Btn size="sm" type="submit" busy={busy}><Plus size={14} /> Créer</Btn>
      </form>
    </Card>
  );
};

// Name, places and shape of a table. Used by the designer (the only place that creates, moves and
// resizes tables); position and size are then set on the plan.
export const TableForm: React.FC<{ areaId: string; table?: FloorTable; at?: { x: number; y: number }; onClose: () => void; onSaved: () => void }> = ({ areaId, table, at, onClose, onSaved }) => {
  const [form, setForm] = useState<TableInput>(
    table ?? { areaId, name: '', shape: 'square', capacity: 2, x: at?.x ?? 20, y: at?.y ?? 20, width: 80, height: 80, rotation: 0 }
  );
  const { busy, error, run } = useAction();
  return (
    <Modal
      title={table ? `Table ${table.name}` : 'Nouvelle table'}
      onClose={onClose}
      footer={
        <>
          {table && (
            <Btn variant="danger" busy={busy} onClick={() => run(async () => { if (window.confirm('Retirer cette table du plan ? Son historique est conservé.')) { await posApi.archiveTable(table.id); onSaved(); } })}>
              <Trash2 size={14} /> Retirer
            </Btn>
          )}
          <Btn variant="primary" busy={busy} disabled={!form.name.trim()} onClick={() => run(async () => { if (table) await posApi.updateTable(table.id, form); else await posApi.createTable(form); onSaved(); })}>
            Enregistrer
          </Btn>
        </>
      }
    >
      <ErrorNote message={error} />
      <div className="grid grid-cols-2 gap-2">
        <Field label="Nom ou numéro">
          <input className={inputCls} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="T7" />
        </Field>
        <Field label="Capacité (places)">
          <input className={inputCls} inputMode="numeric" value={form.capacity} onChange={(e) => setForm({ ...form, capacity: Number(e.target.value.replace(/\D/g, '')) || 1 })} />
        </Field>
        <Field label="Forme">
          <select
            className={inputCls}
            value={form.shape}
            onChange={(e) => {
              const shape = e.target.value as TableInput['shape'];
              setForm({ ...form, shape, width: shape === 'rect' ? 160 : form.width, height: 80 });
            }}
          >
            <option value="square">Carrée</option>
            <option value="round">Ronde</option>
            <option value="rect">Rectangulaire</option>
          </select>
        </Field>
      </div>
      <p className="text-xs text-gray-500">Position, taille et rotation se règlent ensuite sur le plan, à la souris ou au doigt.</p>
    </Modal>
  );
};

const SectionsCard: React.FC<{ floor: FloorState; onChanged: () => void }> = ({ floor, onChanged }) => {
  const waiters = useLoader(() => posApi.waiters(), []);
  const [editing, setEditing] = useState<{ id?: string; name: string; color: string; tableIds: string[] } | null>(null);
  const [history, setHistory] = useState<{ name: string; rows: Awaited<ReturnType<typeof posApi.sectionHistory>> } | null>(null);
  const { busy, error, run } = useAction();
  return (
    <Card title="Carrés et affectations" actions={<Btn size="sm" onClick={() => setEditing({ name: '', color: '#10b981', tableIds: [] })}><Plus size={14} /> Carré</Btn>}>
      <ErrorNote message={error ?? waiters.error} />
      {floor.sections.length === 0 ? (
        <Empty>Aucun carré. Un carré regroupe des tables confiées à un serveur.</Empty>
      ) : (
        <ul className="space-y-2">
          {floor.sections.map((s) => (
            <li key={s.id} className="flex flex-wrap items-center gap-2 text-sm">
              <span className="w-3 h-3 rounded-full" style={{ background: s.color }} />
              <span className="font-semibold">{s.name}</span>
              <span className="text-gray-500">{s.tableIds.map((id) => floor.tables.find((t) => t.id === id)?.name).filter(Boolean).join(', ') || 'aucune table'}</span>
              <span className="flex-1" />
              <select
                className={cx(inputCls, 'w-48 min-h-[38px] py-1')}
                value={s.waiterId ?? ''}
                disabled={busy}
                onChange={(e) => run(async () => { await posApi.assignSection(s.id, e.target.value || null); onChanged(); })}
                aria-label={`Serveur du ${s.name}`}
              >
                <option value="">— Aucun serveur —</option>
                {(waiters.data ?? []).map((w) => (
                  <option key={w.id} value={w.id}>{w.name}</option>
                ))}
              </select>
              <Btn size="sm" variant="ghost" onClick={() => run(async () => setHistory({ name: s.name, rows: await posApi.sectionHistory(s.id) }))}>Historique</Btn>
              <Btn size="sm" onClick={() => setEditing({ id: s.id, name: s.name, color: s.color, tableIds: s.tableIds })}>Modifier</Btn>
            </li>
          ))}
        </ul>
      )}
      {editing && (
        <Modal
          title={editing.id ? 'Modifier le carré' : 'Nouveau carré'}
          onClose={() => setEditing(null)}
          footer={
            <>
              {editing.id && <Btn variant="danger" busy={busy} onClick={() => run(async () => { await posApi.archiveSection(editing.id!); setEditing(null); onChanged(); })}>Supprimer</Btn>}
              <Btn variant="primary" busy={busy} disabled={!editing.name.trim()} onClick={() => run(async () => { if (editing.id) await posApi.updateSection(editing.id, editing); else await posApi.createSection(editing); setEditing(null); onChanged(); })}>
                Enregistrer
              </Btn>
            </>
          }
        >
          <Field label="Nom">
            <input className={inputCls} value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} placeholder="Carré terrasse" />
          </Field>
          <Field label="Couleur">
            <input type="color" className="h-11 w-20 rounded-lg border border-gray-200" value={editing.color} onChange={(e) => setEditing({ ...editing, color: e.target.value })} />
          </Field>
          <p className="text-xs font-semibold text-gray-600">Tables</p>
          <div className="grid grid-cols-3 gap-2">
            {floor.tables.map((t) => {
              const other = floor.sections.find((s) => s.id !== editing.id && s.tableIds.includes(t.id));
              const on = editing.tableIds.includes(t.id);
              return (
                <button
                  key={t.id}
                  onClick={() => setEditing({ ...editing, tableIds: on ? editing.tableIds.filter((x) => x !== t.id) : [...editing.tableIds, t.id] })}
                  className={cx('min-h-[44px] rounded-xl border text-sm', on ? 'border-emerald-500 bg-emerald-50 font-semibold' : 'border-gray-200')}
                  title={other ? `Actuellement dans ${other.name}` : undefined}
                >
                  {t.name}
                  {other && !on && <span className="block text-[10px] text-gray-400">{other.name}</span>}
                </button>
              );
            })}
          </div>
        </Modal>
      )}
      {history && (
        <Modal title={`Affectations — ${history.name}`} onClose={() => setHistory(null)}>
          {history.rows.length === 0 ? <Empty>Aucune affectation.</Empty> : (
            <ul className="text-sm space-y-1">
              {history.rows.map((h, i) => (
                <li key={i}>
                  <strong>{h.waiter}</strong> depuis {dateTime(h.startsAt)}{h.endsAt ? ` jusqu'à ${dateTime(h.endsAt)}` : ' (en cours)'}
                  <span className="block text-xs text-gray-500">par {h.assignedBy}{h.previousWaiter ? `, remplace ${h.previousWaiter}` : ''}</span>
                </li>
              ))}
            </ul>
          )}
        </Modal>
      )}
    </Card>
  );
};

// Carrés & QR codes: waiters' sections, then printing and renewing the tables' QR codes. Tables are
// created, moved and resized in the designer only; the list below links to it.
export const FloorEditorPage: React.FC = () => {
  const { hasPermission } = useAuth();
  const floor = useLoader(() => posApi.floor(), []);
  const settings = useLoader(() => posApi.settings(), []);
  const { busy, error, setError, run } = useAction();

  if (floor.loading) return <Loading />;
  const data = floor.data!;
  const areaName = (id: string) => data.areas.find((a) => a.id === id)?.name ?? '';

  return (
    <div className="space-y-4">
      <PageHeader
        icon={LayoutDashboard}
        title="Carrés & QR codes"
        subtitle="Affecter les serveurs aux carrés, puis imprimer ou renouveler les QR codes. Les tables se créent et se placent dans le concepteur."
        actions={
          <>
            <Btn onClick={() => openPosScreen('pos_floor_designer')}><PenTool size={14} /> Ouvrir le concepteur</Btn>
          </>
        }
      />
      <ErrorNote message={error ?? floor.error} onClose={() => setError(null)} />

      {hasPermission('tables:assign') && <SectionsCard floor={data} onChanged={() => void floor.reload()} />}

      <Card title="Tables" actions={<Btn size="sm" variant="ghost" onClick={() => openPosScreen('pos_floor_designer')}><Plus size={14} /> Ajouter une table (concepteur)</Btn>}>
        {data.tables.length === 0 ? <Empty>Aucune table : créez-les dans le concepteur.</Empty> : (
          <ul className="flex flex-wrap gap-2">
            {data.tables.map((t) => (
              <li key={t.id} className="rounded-xl border border-gray-200 px-3 py-1.5 text-sm">
                <span className="font-semibold">{t.name}</span> <span className="text-xs text-gray-500">{areaName(t.areaId)} · {t.capacity} pl.</span>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <QrSlotsCard floor={data} base={settings.data?.publicAppUrl || null} />
    </div>
  );
};
