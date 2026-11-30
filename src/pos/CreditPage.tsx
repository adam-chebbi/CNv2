import React, { useState } from 'react';
import { PhoneCustomerHint } from './PhoneCustomerHint';
import { Banknote, CreditCard, NotebookPen, Plus } from 'lucide-react';
import { useAuth } from '../auth/AuthContext';
import { formatDt, parseDtInput } from '../data/money';
import { newIdempotencyKey, usePosEvents } from '../hooks/usePosEvents';
import { posApi, type CreditAccount } from './api';
import { useCashSession } from './CashSessionControls';
import { Badge, Btn, Card, cx, Empty, ErrorNote, Field, inputCls, Loading, Modal, Money, PageHeader, useAction, useLoader } from './ui';

// Ardoises (crédit client): qui doit quoi, depuis quand, le plafond de chacun, et l'encaissement de
// ce que le client rapporte (espèces dans la caisse ouverte, ou carte).

const day = (iso: string) => new Date(iso).toLocaleDateString('fr-FR', { timeZone: 'Africa/Tunis', day: '2-digit', month: '2-digit', year: '2-digit' });
const daysSince = (iso: string) => Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000);

const SettleModal: React.FC<{ account: CreditAccount; onDone: () => void; onClose: () => void }> = ({ account, onDone, onClose }) => {
  const cash = useCashSession();
  const [method, setMethod] = useState<'cash' | 'card'>('cash');
  const [amount, setAmount] = useState('');
  const [key] = useState(newIdempotencyKey);
  const { busy, error, run } = useAction();
  const value = parseDtInput(amount) ?? account.balanceMil;
  return (
    <Modal
      title={`Règlement — ${account.name}`}
      onClose={onClose}
      footer={
        <>
          <Btn onClick={onClose}>Annuler</Btn>
          <Btn
            variant="primary"
            busy={busy}
            disabled={!cash.session || value <= 0 || value > account.balanceMil}
            onClick={() => run(async () => { await posApi.settleCredit(account.id, { sessionId: cash.session!.id, method, amountMil: value }, key); onDone(); })}
          >
            Encaisser <Money mil={value} />
          </Btn>
        </>
      }
    >
      <ErrorNote message={error ?? (!cash.loading && !cash.session ? "Aucune session de caisse ouverte : ouvrez la caisse pour encaisser." : null)} />
      <p className="text-sm">Doit : <strong><Money mil={account.balanceMil} /></strong></p>
      <div className="grid grid-cols-2 gap-2">
        {(['cash', 'card'] as const).map((m) => (
          <button key={m} onClick={() => setMethod(m)} className={cx('min-h-[56px] rounded-xl border flex items-center justify-center gap-2 text-sm font-semibold', method === m ? 'border-emerald-500 bg-emerald-50 text-emerald-800' : 'border-gray-200')}>
            {m === 'cash' ? <Banknote size={18} /> : <CreditCard size={18} />} {m === 'cash' ? 'Espèces' : 'Carte'}
          </button>
        ))}
      </div>
      <Field label="Montant rendu (DT)" hint="Vide = tout ce qu’il doit. Un règlement partiel est possible.">
        <input className={cx(inputCls, 'text-lg font-semibold')} inputMode="decimal" placeholder={formatDt(account.balanceMil, false)} value={amount} onChange={(e) => setAmount(e.target.value)} />
      </Field>
      {method === 'cash' && <p className="text-xs text-gray-500">Les espèces entrent dans la caisse ouverte : elles seront attendues à la clôture.</p>}
    </Modal>
  );
};

const AccountModal: React.FC<{ account: CreditAccount | null; canManage: boolean; onDone: () => void; onClose: () => void }> = ({ account, canManage, onDone, onClose }) => {
  const [name, setName] = useState(account?.name ?? '');
  const [phone, setPhone] = useState(account?.phone ?? '');
  const [limit, setLimit] = useState(account?.limitMil != null ? formatDt(account.limitMil, false) : '');
  const [note, setNote] = useState(account?.note ?? '');
  const detail = useLoader(() => (account ? posApi.creditAccount(account.id) : Promise.resolve(null)), [account?.id]);
  const { busy, error, run } = useAction();
  const body = () => ({ name: name.trim(), phone: phone.trim() || null, limitMil: limit.trim() ? parseDtInput(limit) : null, note: note.trim() || null });
  return (
    <Modal
      title={account ? account.name : 'Nouvelle ardoise'}
      onClose={onClose}
      wide
      footer={
        <>
          {account && canManage && account.balanceMil === 0 && !account.archived && (
            <Btn variant="ghost" busy={busy} onClick={() => run(async () => { await posApi.updateCreditAccount(account.id, { ...body(), archived: true }); onDone(); })}>Fermer l’ardoise</Btn>
          )}
          <Btn onClick={onClose}>Fermer</Btn>
          {(canManage || !account) && (
            <Btn variant="primary" busy={busy} disabled={name.trim().length < 2} onClick={() => run(async () => { if (account) await posApi.updateCreditAccount(account.id, body()); else await posApi.createCreditAccount(body()); onDone(); })}>
              Enregistrer
            </Btn>
          )}
        </>
      }
    >
      <ErrorNote message={error} />
      <div className="grid sm:grid-cols-2 gap-3">
        <Field label="Nom"><input className={inputCls} value={name} disabled={Boolean(account) && !canManage} onChange={(e) => setName(e.target.value)} /></Field>
        <Field label="Téléphone"><input className={inputCls} inputMode="tel" value={phone} disabled={Boolean(account) && !canManage} onChange={(e) => setPhone(e.target.value)} /></Field>
        {!account && <div className="sm:col-span-2"><PhoneCustomerHint phone={phone} onName={setName} /></div>}
        {canManage && (
          <Field label="Plafond (DT)" hint="Vide = sans plafond.">
            <input className={inputCls} inputMode="decimal" value={limit} onChange={(e) => setLimit(e.target.value)} />
          </Field>
        )}
        <Field label="Note"><input className={inputCls} value={note} disabled={Boolean(account) && !canManage} onChange={(e) => setNote(e.target.value)} placeholder="ex. paie en fin de mois" /></Field>
      </div>
      {detail.data && (
        <div className="space-y-1">
          <p className="text-sm font-semibold">Historique</p>
          {detail.data.entries.length === 0 ? <p className="text-sm text-gray-500">Aucun mouvement.</p> : (
            <ul className="text-sm divide-y divide-gray-100 max-h-64 overflow-y-auto">
              {detail.data.entries.map((e) => (
                <li key={e.id} className="py-1.5 flex justify-between gap-2">
                  <span>
                    {day(e.createdAt)} · {e.kind === 'charge' ? `Ticket ${e.ticketNumber ?? ''}` : `Règlement ${e.method === 'cash' ? 'espèces' : 'carte'}`}
                    <span className="block text-xs text-gray-500">{e.createdBy}</span>
                  </span>
                  <span className={cx('tabular-nums font-semibold', e.kind === 'charge' ? 'text-amber-700' : 'text-emerald-700')}>{e.kind === 'charge' ? '+' : '−'}<Money mil={e.amountMil} /></span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </Modal>
  );
};

export const CreditPage: React.FC = () => {
  const { hasPermission } = useAuth();
  const canManage = hasPermission('credit:manage');
  const [query, setQuery] = useState('');
  const [showClosed, setShowClosed] = useState(false);
  const list = useLoader(() => posApi.creditAccounts(query.trim(), showClosed), [query, showClosed]);
  const [editing, setEditing] = useState<CreditAccount | 'new' | null>(null);
  const [settling, setSettling] = useState<CreditAccount | null>(null);
  usePosEvents(['cash.changed'], () => void list.reload(), 60_000);

  const accounts = list.data ?? [];
  const owing = accounts.filter((a) => a.balanceMil > 0);
  const total = owing.reduce((s, a) => s + a.balanceMil, 0);
  return (
    <div className="space-y-4">
      <PageHeader
        icon={NotebookPen}
        title="Ardoises"
        subtitle={`${owing.length} client(s) doivent ${formatDt(total)}`}
        actions={<Btn variant="primary" onClick={() => setEditing('new')}><Plus size={16} /> Nouvelle ardoise</Btn>}
      />
      <ErrorNote message={list.error} />
      <div className="flex flex-wrap gap-2 items-center">
        <input className={cx(inputCls, 'max-w-xs')} placeholder="Nom ou téléphone…" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Rechercher une ardoise" />
        <label className="text-sm flex items-center gap-2 min-h-[44px]"><input type="checkbox" checked={showClosed} onChange={(e) => setShowClosed(e.target.checked)} /> Voir aussi les ardoises fermées</label>
      </div>
      <Card>
        {list.loading ? <Loading /> : accounts.length === 0 ? <Empty>Aucune ardoise. À la caisse, choisissez « Ardoise » comme mode de paiement pour en ouvrir une.</Empty> : (
          <ul className="divide-y divide-gray-100">
            {accounts.map((a) => {
              const late = a.owingSince ? daysSince(a.owingSince) : 0;
              return (
                <li key={a.id} className="py-2.5 flex flex-wrap items-center gap-3">
                  <button onClick={() => setEditing(a)} className="flex-1 min-w-[180px] text-left min-h-[44px]">
                    <span className="font-semibold">{a.name}</span>
                    {a.archived && <Badge>Fermée</Badge>}
                    <span className="block text-xs text-gray-500">
                      {a.phone ?? 'sans téléphone'} · plafond {a.limitMil === null ? 'aucun' : formatDt(a.limitMil)}
                      {a.owingSince && ` · doit depuis ${late === 0 ? 'aujourd’hui' : `${late} jour(s)`}`}
                    </span>
                  </button>
                  <span className={cx('tabular-nums font-bold', a.balanceMil > 0 ? (late > 30 ? 'text-red-700' : 'text-amber-700') : 'text-emerald-700')}>
                    {a.balanceMil > 0 ? <Money mil={a.balanceMil} /> : 'À jour'}
                  </span>
                  {a.balanceMil > 0 && hasPermission('pos:collect') && <Btn size="sm" variant="primary" onClick={() => setSettling(a)}>Encaisser</Btn>}
                </li>
              );
            })}
          </ul>
        )}
      </Card>
      {editing && <AccountModal account={editing === 'new' ? null : editing} canManage={canManage} onClose={() => setEditing(null)} onDone={() => { setEditing(null); void list.reload(); }} />}
      {settling && <SettleModal account={settling} onClose={() => setSettling(null)} onDone={() => { setSettling(null); void list.reload(); }} />}
    </div>
  );
};
