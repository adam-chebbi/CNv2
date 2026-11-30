import React, { useMemo, useState } from 'react';
import { Ban, BookOpen, FileText } from 'lucide-react';
import type { PricedArticle } from '../data/pricing';
import { posApi } from './api';
import { openProductSheet } from './productService';
import { Btn, Card, cx, ErrorNote, inputCls, Loading, Money, PageHeader, useAction, useLoader } from './ui';

// Carte & disponibilités: the quick list for switching items on or off during service. Price,
// sizes, add-ons, preparation and allergens live in the one product sheet (Gestion des produits).

const STATES: { value: PricedArticle['availability']; label: string; tone: string }[] = [
  { value: 'available', label: 'Disponible', tone: 'bg-emerald-600 text-white border-emerald-600' },
  { value: 'unavailable', label: 'Épuisé', tone: 'bg-amber-500 text-white border-amber-500' },
  { value: 'hidden', label: 'Masqué', tone: 'bg-gray-700 text-white border-gray-700' },
];

export const MenuSettingsPage: React.FC = () => {
  const catalog = useLoader(() => posApi.catalog(true), []);
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('');
  const { busy, error, setError, run } = useAction();
  const articles = catalog.data?.articles ?? [];
  const categories = useMemo(() => [...new Set(articles.map((a) => a.category))].sort(), [articles]);
  const filtered = useMemo(
    () => articles.filter((a) => (!category || a.category === category) && a.name.toLowerCase().includes(query.trim().toLowerCase())),
    [articles, query, category]
  );
  if (catalog.loading) return <Loading />;
  const set = (a: PricedArticle, availability: PricedArticle['availability']) =>
    run(async () => {
      await posApi.setArticle(a.id, { availability });
      await catalog.reload();
    });
  const off = articles.filter((a) => a.availability !== 'available').length;

  return (
    <div className="space-y-4">
      <PageHeader
        icon={BookOpen}
        title="Carte & disponibilités"
        subtitle="Allumer ou éteindre un produit pendant le service : caisse, menu QR et site suivent aussitôt."
      />
      <ErrorNote message={error ?? catalog.error} onClose={() => setError(null)} />
      <Card>
        <div className="grid sm:grid-cols-[1fr_220px] gap-2">
          <input className={inputCls} placeholder="Rechercher un produit…" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Rechercher un produit" />
          <select className={inputCls} value={category} onChange={(e) => setCategory(e.target.value)} aria-label="Catégorie">
            <option value="">Toutes les catégories</option>
            {categories.map((c) => <option key={c}>{c}</option>)}
          </select>
        </div>
        {off > 0 && <p className="text-xs text-amber-800 flex items-center gap-1.5"><Ban size={13} /> {off} produit(s) épuisé(s) ou masqué(s).</p>}
        <ul className="divide-y divide-gray-100">
          {filtered.map((a) => (
            <li key={a.id} className="py-2 flex flex-wrap items-center gap-2">
              <span className="flex-1 min-w-[160px] text-sm">
                {a.name}
                <span className="block text-xs text-gray-400">{a.category} · <Money mil={a.unitPriceMil} /></span>
              </span>
              <div className="flex gap-1" role="group" aria-label={`Disponibilité de ${a.name}`}>
                {STATES.map((s) => (
                  <button
                    key={s.value}
                    type="button"
                    disabled={busy}
                    aria-pressed={a.availability === s.value}
                    onClick={() => a.availability !== s.value && void set(a, s.value)}
                    className={cx('min-h-[40px] px-3 rounded-xl border text-xs font-semibold', a.availability === s.value ? s.tone : 'border-gray-200 text-gray-600 bg-white')}
                  >
                    {s.label}
                  </button>
                ))}
              </div>
              <Btn size="sm" variant="ghost" onClick={() => openProductSheet(a.id)} aria-label={`Fiche produit de ${a.name}`}>
                <FileText size={14} /> Fiche
              </Btn>
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
};
