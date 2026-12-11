import React, { useState } from 'react';
import { apiGet, apiPut } from '../api/client';
import type { PricedArticle } from '../data/pricing';
import { posApi } from './api';
import { Btn, cx, ErrorNote, Field, inputCls, Loading, Modal, useAction, useLoader } from './ui';

// The product sheet's service tabs (one product sheet): "Disponibilité & préparation" and
// "Allergènes". Carte & disponibilités keeps only the quick on/off list used during service.

export const COMMON_ALLERGENS = ['Gluten', 'Lait', 'Œufs', 'Fruits à coque', 'Arachides', 'Soja', 'Sésame', 'Poisson', 'Crustacés', 'Céleri', 'Moutarde', 'Sulfites', 'Lupin', 'Mollusques'];

export const openProductSheet = (articleId: string): void => {
  window.dispatchEvent(new CustomEvent('cn:edit-product', { detail: articleId }));
};

const usePricedArticle = (articleId: string) => {
  const catalog = useLoader(() => posApi.catalog(true), [articleId]);
  return { article: catalog.data?.articles.find((a) => a.id === articleId) ?? null, catalog };
};

interface VariantRecipes {
  variants: { id: string; label: string; recipe: { ingredientId?: string; quantity: number; unit: string }[] }[];
  ingredients: { id: string; name: string; unit: string }[];
  units: string[];
}

// Extra ingredients consumed by each variant (e.g. "Grand": +50 ml de lait), on top of the recipe.
export const VariantRecipeModal: React.FC<{ article: PricedArticle; onClose: () => void }> = ({ article, onClose }) => {
  const data = useLoader(() => apiGet<VariantRecipes>(`/pos/catalog/articles/${article.id}/variant-recipes`), [article.id]);
  const [edits, setEdits] = useState<VariantRecipes['variants'] | null>(null);
  const { busy, error, run } = useAction();
  const variants = edits ?? data.data?.variants ?? [];
  const update = (vi: number, lines: VariantRecipes['variants'][number]['recipe']) => setEdits(variants.map((v, i) => (i === vi ? { ...v, recipe: lines } : v)));
  return (
    <Modal
      title={`Consommation des variantes — ${article.name}`}
      wide
      onClose={onClose}
      footer={
        <Btn
          variant="primary"
          busy={busy}
          disabled={!edits}
          onClick={() => run(async () => { await apiPut(`/pos/catalog/articles/${article.id}/variant-recipes`, { variants: variants.map((v) => ({ id: v.id, recipe: v.recipe.filter((l) => l.ingredientId && l.quantity > 0) })) }); onClose(); })}
        >
          Enregistrer
        </Btn>
      }
    >
      <ErrorNote message={error ?? data.error} />
      <p className="text-xs text-gray-500">Ingrédients consommés EN PLUS de la fiche technique quand cette variante est vendue.</p>
      {!data.data ? <Loading /> : variants.map((v, vi) => (
        <div key={v.id} className="rounded-xl border border-gray-100 p-3 space-y-2">
          <p className="font-semibold text-sm">{v.label}</p>
          {v.recipe.map((l, li) => (
            <div key={li} className="grid grid-cols-[1fr_90px_90px_auto] gap-2">
              <select aria-label="Ingrédient" className={cx(inputCls, 'min-h-[36px] py-1')} value={l.ingredientId ?? ''} onChange={(e) => update(vi, v.recipe.map((x, j) => (j === li ? { ...x, ingredientId: e.target.value, unit: data.data!.ingredients.find((i) => i.id === e.target.value)?.unit ?? x.unit } : x)))}>
                <option value="">Ingrédient…</option>
                {data.data!.ingredients.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
              </select>
              <input aria-label="Quantité" className={cx(inputCls, 'min-h-[36px] py-1')} inputMode="decimal" value={l.quantity || ''} onChange={(e) => update(vi, v.recipe.map((x, j) => (j === li ? { ...x, quantity: Number(e.target.value.replace(',', '.')) || 0 } : x)))} />
              <select aria-label="Unité" className={cx(inputCls, 'min-h-[36px] py-1')} value={l.unit} onChange={(e) => update(vi, v.recipe.map((x, j) => (j === li ? { ...x, unit: e.target.value } : x)))}>
                {data.data!.units.map((u) => <option key={u}>{u}</option>)}
              </select>
              <Btn size="sm" variant="ghost" onClick={() => update(vi, v.recipe.filter((_, j) => j !== li))}>Retirer</Btn>
            </div>
          ))}
          <Btn size="sm" onClick={() => update(vi, [...v.recipe, { ingredientId: '', quantity: 0, unit: data.data!.units[0] ?? 'g' }])}>Ajouter un ingrédient</Btn>
        </div>
      ))}
    </Modal>
  );
};

export const ProductServicePanel: React.FC<{ articleId: string }> = ({ articleId }) => {
  const { article, catalog } = usePricedArticle(articleId);
  const [variants, setVariants] = useState(false);
  const { busy, error, setError, run } = useAction();
  if (catalog.loading) return <Loading />;
  if (!article) return <p className="text-sm text-gray-500">Produit introuvable dans la carte de la caisse.</p>;
  const patch = (body: Parameters<typeof posApi.setArticle>[1]) =>
    run(async () => {
      await posApi.setArticle(article.id, body);
      await catalog.reload();
    });
  return (
    <div className="space-y-3">
      <ErrorNote message={error ?? catalog.error} onClose={() => setError(null)} />
      <p className="text-xs text-gray-500">Disponibilité partagée par la caisse, le menu QR et le site. Une alerte de stock ne rend pas un produit indisponible.</p>
      <div className="grid sm:grid-cols-3 gap-3">
        <Field label="Disponibilité">
          <select className={inputCls} value={article.availability} disabled={busy} onChange={(e) => patch({ availability: e.target.value as PricedArticle['availability'] })}>
            <option value="available">Disponible</option>
            <option value="unavailable">Indisponible (affiché)</option>
            <option value="hidden">Masqué</option>
          </select>
        </Field>
        <Field label="Poste de préparation">
          <select className={inputCls} value={article.prepDestination} disabled={busy} onChange={(e) => patch({ prepDestination: e.target.value as PricedArticle['prepDestination'] })}>
            <option value="bar">Bar</option>
            <option value="kitchen">Cuisine</option>
            <option value="none">Servi direct</option>
          </select>
        </Field>
        <Field label="Temps de préparation prévu (min)">
          <input
            className={inputCls}
            inputMode="numeric"
            placeholder="Vide : délai du poste"
            title="Compte à rebours et alarme sur l’écran cuisine ou bar. Vide : le délai par défaut du poste (Règles)."
            defaultValue={article.prepTargetMinutes ?? ''}
            onBlur={(e) => {
              const v = e.target.value.trim() ? Number(e.target.value.replace(/\D/g, '')) : null;
              if (v !== (article.prepTargetMinutes ?? null)) void patch({ prepTargetMinutes: v && v > 0 ? v : null });
            }}
          />
        </Field>
      </div>
      {article.variants.length > 0 && <Btn size="sm" onClick={() => setVariants(true)}>Consommation des variantes</Btn>}
      {variants && <VariantRecipeModal article={article} onClose={() => setVariants(false)} />}
    </div>
  );
};

export const ProductAllergensPanel: React.FC<{ articleId: string }> = ({ articleId }) => {
  const all = useLoader(() => posApi.allergens(), [articleId]);
  const current = (all.data ?? []).filter((x) => x.articleId === articleId);
  const [states, setStates] = useState<Record<string, 'contains' | 'free' | ''> | null>(null);
  const { busy, error, run } = useAction();
  if (all.loading) return <Loading />;
  const values = states ?? Object.fromEntries(current.map((c) => [c.allergen, c.state]));
  const names = [...new Set([...COMMON_ALLERGENS, ...current.map((c) => c.allergen)])];
  return (
    <div className="space-y-2">
      <ErrorNote message={error ?? all.error} />
      <p className="text-xs text-gray-500">« Non renseigné » n'est jamais présenté au client comme une absence : il lui est conseillé de demander à l'équipe.</p>
      <div className="grid sm:grid-cols-2 gap-x-6 gap-y-1">
        {names.map((n) => (
          <div key={n} className="flex items-center gap-2 text-sm">
            <span className="flex-1">{n}</span>
            <select aria-label={`Allergène ${n}`} className={cx(inputCls, 'w-44 min-h-[36px] py-1')} value={values[n] ?? ''} onChange={(e) => setStates({ ...values, [n]: e.target.value as 'contains' | 'free' | '' })}>
              <option value="">Non renseigné</option>
              <option value="contains">Contient</option>
              <option value="free">Ne contient pas (vérifié)</option>
            </select>
          </div>
        ))}
      </div>
      <Btn
        variant="primary"
        busy={busy}
        disabled={!states}
        onClick={() => run(async () => {
          await posApi.setAllergens(articleId, Object.entries(values).filter(([, s]) => s).map(([name, state]) => ({ name, state: state as 'contains' | 'free' })));
          setStates(null);
          await all.reload();
        })}
      >
        Enregistrer les allergènes
      </Btn>
    </div>
  );
};

// Add-ons that cannot go together (e.g. two kinds of milk): shown in the sheet's "Vente" tab.
export const ExtraIncompatibilitiesPanel: React.FC = () => {
  const catalog = useLoader(() => posApi.catalog(true), []);
  const [pairs, setPairs] = useState<[string, string][] | null>(null);
  const [pair, setPair] = useState<[string, string]>(['', '']);
  const { busy, error, run } = useAction();
  if (catalog.loading) return <Loading />;
  const current = pairs ?? catalog.data?.incompatibleExtras ?? [];
  const extras = catalog.data?.extras ?? [];
  const name = (id: string) => extras.find((e) => e.id === id)?.name ?? id;
  return (
    <div className="space-y-2">
      <ErrorNote message={error ?? catalog.error} />
      <p className="text-xs text-gray-500">Deux suppléments d'une même paire ne peuvent pas être choisis ensemble (ex. deux sortes de lait). Valable pour toute la carte.</p>
      <ul className="space-y-1 text-sm">
        {current.map(([a, b]) => (
          <li key={`${a}|${b}`} className="flex items-center gap-2">
            <span className="flex-1">{name(a)} ✕ {name(b)}</span>
            <Btn size="sm" variant="ghost" onClick={() => setPairs(current.filter(([x, y]) => !(x === a && y === b)))}>Retirer</Btn>
          </li>
        ))}
      </ul>
      <div className="grid sm:grid-cols-[1fr_1fr_auto_auto] gap-2 items-end">
        {[0, 1].map((i) => (
          <Field key={i} label={`Supplément ${i + 1}`}>
            <select className={inputCls} value={pair[i]} onChange={(e) => setPair(i === 0 ? [e.target.value, pair[1]] : [pair[0], e.target.value])}>
              <option value="">—</option>
              {extras.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
            </select>
          </Field>
        ))}
        <Btn disabled={!pair[0] || !pair[1] || pair[0] === pair[1]} onClick={() => { setPairs([...current, pair]); setPair(['', '']); }}>Ajouter</Btn>
        <Btn variant="primary" busy={busy} disabled={!pairs} onClick={() => run(async () => { await posApi.setIncompatibilities(current); setPairs(null); await catalog.reload(); })}>Enregistrer</Btn>
      </div>
    </div>
  );
};
