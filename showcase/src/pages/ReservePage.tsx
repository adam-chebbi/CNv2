import { useMemo, useState } from 'react';
import { ApiError, qrApi, type BookingPlan, type PlanTable } from '../qr/api';
import { Button, Notice } from '../qr/ui';

// Booking a table: date, time and party size, then the floor plan to pick a free table. The request
// is always confirmed by the team (never automatically).

const pad = (n: number) => String(n).padStart(2, '0');
const tunisNow = () => new Date(new Date().toLocaleString('en-US', { timeZone: 'Africa/Tunis' }));
const isoDate = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const TIMES = Array.from({ length: 32 }, (_, i) => `${pad(7 + Math.floor(i / 2))}:${i % 2 ? '30' : '00'}`);

const inputCls = 'min-h-[50px] w-full rounded-2xl border border-line bg-card px-4 text-[15px] text-ink outline-none focus:border-brand';
const labelCls = 'mb-2 block text-[11px] font-semibold uppercase tracking-[0.2em] text-subtle';

function FloorPlan({ plan, areaId, selected, onSelect }: { plan: BookingPlan; areaId: string; selected: string | null; onSelect: (t: PlanTable) => void }) {
  const area = plan.areas.find((a) => a.id === areaId);
  if (!area) return null;
  const { widthCm: w, depthCm: h } = area.geometry;
  const tables = plan.tables.filter((t) => t.areaId === areaId);
  const elements = plan.elements.filter((e) => e.areaId === areaId && ['wall', 'counter', 'bar', 'column', 'bench', 'zone', 'stairs'].includes(e.kind));
  return (
    <svg viewBox={`-20 -20 ${w + 40} ${h + 40}`} className="h-auto w-full rounded-3xl border border-line bg-section" role="group" aria-label={`Plan : ${area.name}`}>
      <rect x={0} y={0} width={w} height={h} rx={24} className="fill-card" />
      {elements.map((e, i) => (
        <rect key={i} x={e.x} y={e.y} width={e.width} height={e.height} transform={`rotate(${e.rotation} ${e.x + e.width / 2} ${e.y + e.height / 2})`} className={e.kind === 'zone' ? 'fill-transparent stroke-line' : 'fill-line'} strokeDasharray={e.kind === 'zone' ? '12 10' : undefined} strokeWidth={4} />
      ))}
      {tables.map((t) => {
        const cx = t.x + t.width / 2;
        const cy = t.y + t.height / 2;
        const free = t.status === 'free';
        const isSel = selected === t.id;
        const fill = isSel ? 'fill-brand' : free ? 'fill-page' : 'fill-line';
        const stroke = isSel || free ? 'stroke-brand' : 'stroke-subtle';
        return (
          <g
            key={t.id}
            role="button"
            tabIndex={free ? 0 : -1}
            aria-label={`Table ${t.name}, ${t.capacity} places, ${free ? 'libre' : 'indisponible'}`}
            aria-pressed={isSel}
            aria-disabled={!free}
            onClick={() => free && onSelect(t)}
            onKeyDown={(e) => free && (e.key === 'Enter' || e.key === ' ') && onSelect(t)}
            className={free ? 'cursor-pointer' : 'cursor-not-allowed'}
            transform={`rotate(${t.rotation} ${cx} ${cy})`}
            opacity={t.status === 'size' ? 0.35 : 1}
          >
            {t.shape === 'round' ? (
              <ellipse cx={cx} cy={cy} rx={t.width / 2} ry={t.height / 2} className={`${fill} ${stroke}`} strokeWidth={5} strokeDasharray={t.status === 'uncertain' ? '10 8' : undefined} />
            ) : (
              <rect x={t.x} y={t.y} width={t.width} height={t.height} rx={14} className={`${fill} ${stroke}`} strokeWidth={5} strokeDasharray={t.status === 'uncertain' ? '10 8' : undefined} />
            )}
            <text x={cx} y={cy} textAnchor="middle" dominantBaseline="central" transform={`rotate(${-t.rotation} ${cx} ${cy})`} className={isSel ? 'fill-on-brand' : 'fill-ink'} style={{ font: '600 26px "DM Sans", sans-serif' }}>
              {t.name}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

export function ReservePage() {
  const now = tunisNow();
  const [date, setDate] = useState(isoDate(now));
  const [time, setTime] = useState('');
  const [people, setPeople] = useState(2);
  const [plan, setPlan] = useState<BookingPlan | null>(null);
  const [areaId, setAreaId] = useState('');
  const [table, setTable] = useState<PlanTable | null>(null);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [comment, setComment] = useState('');
  const [website, setWebsite] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  // Future only, at least one hour ahead.
  const times = useMemo(() => {
    if (date !== isoDate(now)) return TIMES;
    const min = now.getHours() * 60 + now.getMinutes() + 60;
    return TIMES.filter((t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3)) >= min);
  }, [date]); // eslint-disable-line react-hooks/exhaustive-deps

  const loadPlan = () => {
    setBusy(true);
    setError(null);
    setTable(null);
    qrApi
      .plan(date, time, people)
      .then((p) => {
        setPlan(p);
        setAreaId(p.areas.find((a) => p.tables.some((t) => t.areaId === a.id && t.status === 'free'))?.id ?? p.areas[0]?.id ?? '');
      })
      .catch((e: ApiError) => setError(e.message))
      .finally(() => setBusy(false));
  };

  const submit = () => {
    setBusy(true);
    setError(null);
    qrApi
      .reserve({ name: name.trim(), phone: phone.trim(), date, time, people, comment: comment.trim() || undefined, tableId: table?.id, website })
      .then(() => setDone('Votre demande est envoyée. Notre équipe vous appelle pour confirmer la réservation.'))
      .catch((e: ApiError) => setError(e.message))
      .finally(() => setBusy(false));
  };

  if (done) {
    return (
      <div className="mx-auto max-w-2xl px-5 py-24 text-center sm:px-8">
        <p className="font-serif text-4xl text-ink">Merci, {name.split(' ')[0]}.</p>
        <p className="mt-4 text-[16px] leading-relaxed text-muted">{done}</p>
      </div>
    );
  }

  const freeCount = plan?.tables.filter((t) => t.status === 'free').length ?? 0;

  return (
    <div className="mx-auto max-w-[1040px] px-5 py-14 sm:px-8 lg:py-20">
      <p className="text-[11px] font-semibold uppercase tracking-[0.25em] text-subtle">Réservation</p>
      <h1 className="mt-3 font-serif text-[2.6rem] leading-[1.05] text-ink sm:text-5xl">Réserver une table</h1>
      <p className="mt-4 max-w-xl text-[16px] leading-relaxed text-muted">Choisissez le moment, puis votre table sur le plan. Chaque demande est confirmée par notre équipe.</p>

      <div className="mt-10 grid gap-4 sm:grid-cols-[1fr_1fr_160px_auto] sm:items-end">
        <label>
          <span className={labelCls}>Date</span>
          <input type="date" className={inputCls} min={isoDate(now)} value={date} onChange={(e) => { setDate(e.target.value); setPlan(null); setTime(''); }} />
        </label>
        <label>
          <span className={labelCls}>Heure</span>
          <select className={inputCls} value={time} onChange={(e) => { setTime(e.target.value); setPlan(null); }}>
            <option value="">Choisir</option>
            {times.map((t) => <option key={t}>{t}</option>)}
          </select>
        </label>
        <label>
          <span className={labelCls}>Personnes</span>
          <select className={inputCls} value={people} onChange={(e) => { setPeople(Number(e.target.value)); setPlan(null); }}>
            {Array.from({ length: 12 }, (_, i) => i + 1).map((n) => <option key={n} value={n}>{n}</option>)}
          </select>
        </label>
        <Button busy={busy && !plan} disabled={!time} onClick={loadPlan}>Voir les tables</Button>
      </div>

      {error && <div className="mt-6"><Notice tone="error">{error}</Notice></div>}

      {plan && (
        <div className="mt-10">
          {plan.areas.length > 1 && (
            <nav className="mb-4 flex gap-6" aria-label="Espaces">
              {plan.areas.map((a) => (
                <button key={a.id} type="button" onClick={() => setAreaId(a.id)} className={`relative py-1 text-[14px] font-medium ${a.id === areaId ? 'text-ink' : 'text-muted hover:text-ink'}`}>
                  {a.name}
                  <span aria-hidden className={`absolute -bottom-0.5 left-1/2 h-0.5 -translate-x-1/2 rounded-full bg-brand transition-all ${a.id === areaId ? 'w-5 opacity-100' : 'w-0 opacity-0'}`} />
                </button>
              ))}
            </nav>
          )}
          <FloorPlan plan={plan} areaId={areaId} selected={table?.id ?? null} onSelect={setTable} />
          <div className="mt-4 flex flex-wrap gap-x-6 gap-y-2 text-[13px] text-muted">
            <span className="flex items-center gap-2"><span className="h-3.5 w-3.5 rounded border-2 border-brand bg-page" /> Libre</span>
            <span className="flex items-center gap-2"><span className="h-3.5 w-3.5 rounded bg-line" /> Indisponible</span>
            <span className="flex items-center gap-2"><span className="h-3.5 w-3.5 rounded border-2 border-dashed border-subtle" /> Probablement occupée</span>
          </div>
          {freeCount === 0 && <div className="mt-4"><Notice>Aucune table libre à cette heure pour {people} personne(s). Essayez un autre horaire, ou envoyez la demande sans table : nous vous rappelons.</Notice></div>}

          <div className="mt-10 grid gap-4 sm:grid-cols-2">
            <p className="sm:col-span-2 font-serif text-2xl text-ink">{table ? `Table ${table.name} · ${table.capacity} places` : 'Sans préférence de table'}</p>
            <label>
              <span className={labelCls}>Nom</span>
              <input className={inputCls} value={name} autoComplete="name" maxLength={80} onChange={(e) => setName(e.target.value)} />
            </label>
            <label>
              <span className={labelCls}>Téléphone</span>
              <input className={inputCls} value={phone} inputMode="tel" autoComplete="tel" onChange={(e) => setPhone(e.target.value)} />
            </label>
            <label className="sm:col-span-2">
              <span className={labelCls}>Message (facultatif)</span>
              <textarea className={`${inputCls} py-3`} rows={3} maxLength={500} value={comment} onChange={(e) => setComment(e.target.value)} />
            </label>
            <input tabIndex={-1} autoComplete="off" aria-hidden className="hidden" value={website} onChange={(e) => setWebsite(e.target.value)} />
            <Button className="sm:col-span-2" busy={busy} disabled={name.trim().length < 2 || phone.trim().length < 8} onClick={submit}>Envoyer la demande</Button>
          </div>
        </div>
      )}
    </div>
  );
}
