import { Minus, Plus, Search } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { CartLineInput } from '../../../src/data/pricing';
import { normalize } from '../lib/format';
import { dt, type MenuArticle } from './api';
import { useT } from './i18n';
import { useQr } from './QrContext';
import { Button, Notice, ProductImage, Sheet } from './ui';

const fromPrice = (a: MenuArticle): number => a.unitPriceMil + (a.variants.length ? Math.min(...a.variants.map((v) => v.deltaMil)) : 0);
const sameLine = (a: CartLineInput, b: CartLineInput) =>
  a.articleId === b.articleId && (a.variantId ?? '') === (b.variantId ?? '') && (a.instruction ?? '') === (b.instruction ?? '') && [...(a.extraIds ?? [])].sort().join() === [...(b.extraIds ?? [])].sort().join();

export const addToBasket = (basket: CartLineInput[], line: CartLineInput): CartLineInput[] => {
  const i = basket.findIndex((l) => sameLine(l, line));
  if (i < 0) return [...basket, line];
  return basket.map((l, j) => (j === i ? { ...l, quantity: l.quantity + line.quantity } : l));
};

const slug = (s: string) => normalize(s).replace(/[^a-z0-9]+/g, '-');

function ProductSheet({ article, onClose }: { article: MenuArticle; onClose: () => void }) {
  const { t } = useT();
  const { menu, setBasket } = useQr();
  const [variantId, setVariantId] = useState(article.variants[0]?.id ?? '');
  const [extraIds, setExtraIds] = useState<string[]>([]);
  const [qty, setQty] = useState(1);
  const [note, setNote] = useState('');
  const extras = (menu?.extras ?? []).filter((e) => article.extraIds.includes(e.id));
  const incompatible = menu?.incompatibleExtras ?? [];
  const blocked = (id: string) => extraIds.some((x) => incompatible.some(([a, b]) => (a === x && b === id) || (b === x && a === id)));
  const unit = article.unitPriceMil + (article.variants.find((v) => v.id === variantId)?.deltaMil ?? 0) + extras.filter((e) => extraIds.includes(e.id)).reduce((s, e) => s + e.priceMil, 0);
  const contains = article.allergens.filter((a) => a.state === 'contains').map((a) => a.name);
  const unavailable = article.availability !== 'available';
  return (
    <Sheet
      open
      onClose={onClose}
      label={article.name}
      footer={
        <div className="flex items-center gap-3">
          <div className="flex items-center rounded-full border border-line">
            <button type="button" aria-label="Moins" onClick={() => setQty((q) => Math.max(1, q - 1))} className="flex h-12 w-12 items-center justify-center text-muted hover:text-ink"><Minus size={16} /></button>
            <span className="w-6 text-center font-semibold tabular-nums" aria-label={t('Quantité')}>{qty}</span>
            <button type="button" aria-label="Plus" onClick={() => setQty((q) => Math.min(20, q + 1))} className="flex h-12 w-12 items-center justify-center text-muted hover:text-ink"><Plus size={16} /></button>
          </div>
          <Button
            className="flex-1"
            disabled={unavailable}
            onClick={() => {
              setBasket((b) => addToBasket(b, { articleId: article.id, quantity: qty, variantId: variantId || undefined, extraIds, instruction: note.trim() || undefined }));
              onClose();
            }}
          >
            {unavailable ? t('Épuisé') : `${t('Ajouter')} · ${dt(unit * qty)}`}
          </Button>
        </div>
      }
    >
      <ProductImage src={article.imageUrl} alt={article.name} className="mb-5 aspect-[16/10] w-full rounded-2xl" />
      {article.description && <p className="mb-5 text-[15px] leading-relaxed text-muted">{article.description}</p>}
      {article.variants.length > 0 && (
        <fieldset className="mb-6">
          <legend className="mb-2 text-[11px] font-semibold uppercase tracking-[0.2em] text-subtle">{article.variantLabel ?? t('Taille')}</legend>
          <div className="space-y-2">
            {article.variants.map((v) => (
              <label key={v.id} className={`flex min-h-[52px] cursor-pointer items-center justify-between rounded-2xl border px-4 ${variantId === v.id ? 'border-brand' : 'border-line'}`}>
                <span className="flex items-center gap-3">
                  <input type="radio" name="variant" className="accent-[var(--brand)]" checked={variantId === v.id} onChange={() => setVariantId(v.id)} />
                  {v.label}
                </span>
                <span className="tabular-nums text-muted">{dt(article.unitPriceMil + v.deltaMil)}</span>
              </label>
            ))}
          </div>
        </fieldset>
      )}
      {extras.length > 0 && (
        <fieldset className="mb-6">
          <legend className="mb-2 text-[11px] font-semibold uppercase tracking-[0.2em] text-subtle">{t('Suppléments')}</legend>
          <div className="space-y-2">
            {extras.map((e) => {
              const on = extraIds.includes(e.id);
              const off = !on && blocked(e.id);
              return (
                <label key={e.id} className={`flex min-h-[52px] items-center justify-between rounded-2xl border px-4 ${on ? 'border-brand' : 'border-line'} ${off ? 'opacity-40' : 'cursor-pointer'}`}>
                  <span className="flex items-center gap-3">
                    <input type="checkbox" className="accent-[var(--brand)]" disabled={off} checked={on} onChange={() => setExtraIds((x) => (on ? x.filter((i) => i !== e.id) : [...x, e.id]))} />
                    {e.name}
                  </span>
                  <span className="tabular-nums text-muted">+{dt(e.priceMil)}</span>
                </label>
              );
            })}
          </div>
        </fieldset>
      )}
      <label className="mb-6 block">
        <span className="mb-2 block text-[11px] font-semibold uppercase tracking-[0.2em] text-subtle">{t('Note pour le bar')}</span>
        <input value={note} maxLength={120} onChange={(e) => setNote(e.target.value)} className="min-h-[48px] w-full rounded-2xl border border-line bg-card px-4 text-[15px] text-ink outline-none focus:border-brand" />
      </label>
      <div className="border-t border-line pt-4 text-[13px] leading-relaxed text-muted">
        <span className="font-semibold text-ink">{t('Allergènes')}. </span>
        {contains.length ? `${t('Contient :')} ${contains.join(', ')}.` : t('Non renseignés : demandez à notre équipe.')}
      </div>
    </Sheet>
  );
}

export function MenuView() {
  const { t } = useT();
  const { menu, menuError } = useQr();
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState<MenuArticle | null>(null);
  const [active, setActive] = useState('');
  const tabs = useRef<HTMLDivElement>(null);

  const groups = useMemo(() => {
    if (!menu) return [];
    const q = normalize(query);
    const list = menu.articles.filter((a) => !q || normalize(a.name).includes(q) || normalize(a.description ?? '').includes(q));
    const names = [...menu.categories, ...new Set(list.map((a) => a.category).filter((c) => !menu.categories.includes(c)))];
    return names.map((c) => ({ name: c, id: `cat-${slug(c)}`, items: list.filter((a) => a.category === c) })).filter((g) => g.items.length > 0);
  }, [menu, query]);

  // Deep links: ?cat=<category> scrolls to it, ?p=<product id> opens it.
  useEffect(() => {
    if (!menu) return;
    const params = new URLSearchParams(window.location.search);
    const p = params.get('p');
    const article = p ? menu.articles.find((a) => a.id === p) : undefined;
    if (article) setOpen(article);
    const cat = params.get('cat');
    if (cat) window.setTimeout(() => document.getElementById(`cat-${slug(cat)}`)?.scrollIntoView({ behavior: 'smooth' }), 120);
  }, [menu]);

  // The category bar follows the scroll.
  useEffect(() => {
    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries.filter((e) => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0];
        if (visible) setActive(visible.target.id);
      },
      { rootMargin: '-140px 0px -60% 0px' }
    );
    groups.forEach((g) => {
      const el = document.getElementById(g.id);
      if (el) observer.observe(el);
    });
    return () => observer.disconnect();
  }, [groups]);
  useEffect(() => {
    tabs.current?.querySelector(`[data-cat="${active}"]`)?.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'smooth' });
  }, [active]);

  if (menuError) return <Notice tone="error">{t('Le menu est indisponible pour le moment.')}</Notice>;

  return (
    <div>
      <div className="sticky top-[64px] z-20 -mx-5 border-b border-line bg-page/95 px-5 pb-3 pt-3 backdrop-blur-md">
        <label className="relative block">
          <Search size={17} className="pointer-events-none absolute start-4 top-1/2 -translate-y-1/2 text-subtle" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t('Rechercher un produit')}
            aria-label={t('Rechercher un produit')}
            className="min-h-[46px] w-full rounded-full border border-line bg-card ps-11 pe-4 text-[15px] text-ink outline-none placeholder:text-subtle focus:border-brand"
          />
        </label>
        <nav ref={tabs} aria-label="Catégories" className="no-scrollbar -mx-5 mt-3 flex gap-6 overflow-x-auto px-5">
          {groups.map((g) => (
            <a
              key={g.id}
              href={`#${g.id}`}
              data-cat={g.id}
              onClick={(e) => {
                e.preventDefault();
                document.getElementById(g.id)?.scrollIntoView({ behavior: 'smooth' });
              }}
              className={`relative shrink-0 py-1.5 text-[13.5px] font-medium transition-colors ${active === g.id ? 'text-ink' : 'text-muted hover:text-ink'}`}
            >
              {g.name}
              <span aria-hidden className={`absolute -bottom-0.5 left-1/2 h-0.5 -translate-x-1/2 rounded-full bg-brand transition-all ${active === g.id ? 'w-5 opacity-100' : 'w-0 opacity-0'}`} />
            </a>
          ))}
        </nav>
      </div>

      {!menu ? (
        <div className="mt-6 space-y-4" aria-busy>
          {Array.from({ length: 6 }, (_, i) => (
            <div key={i} className="flex gap-4">
              <div className="skeleton h-24 w-24 shrink-0 rounded-2xl" />
              <div className="flex-1 space-y-2 py-2">
                <div className="skeleton h-4 w-2/3 rounded" />
                <div className="skeleton h-3 w-full rounded" />
                <div className="skeleton h-3 w-1/3 rounded" />
              </div>
            </div>
          ))}
        </div>
      ) : (
        groups.map((g) => (
          <section key={g.id} id={g.id} className="scroll-mt-[170px] pt-8">
            <h2 className="mb-4 font-serif text-[1.75rem] leading-tight text-ink">{g.name}</h2>
            <div className="grid gap-3 sm:grid-cols-2">
              {g.items.map((a) => {
                const unavailable = a.availability !== 'available';
                return (
                  <button
                    key={a.id}
                    type="button"
                    onClick={() => setOpen(a)}
                    className={`group flex w-full items-stretch gap-4 rounded-2xl bg-card p-2.5 text-start shadow-[0_1px_0_0] shadow-line/60 transition-[box-shadow,transform] duration-300 hover:-translate-y-0.5 hover:shadow-lg hover:shadow-black/5 ${unavailable ? 'opacity-60' : ''}`}
                  >
                    <ProductImage src={a.imageUrl} alt={a.name} className="h-24 w-24 shrink-0 rounded-xl" />
                    <span className="flex min-w-0 flex-1 flex-col justify-between py-1">
                      <span>
                        <span className="block font-serif text-[1.2rem] leading-tight text-ink">{a.name}</span>
                        {a.description && <span className="mt-1 line-clamp-2 block text-[13px] leading-snug text-muted">{a.description}</span>}
                      </span>
                      <span className="mt-2 flex items-center justify-between gap-2">
                        <span className="text-[14px] font-semibold tabular-nums text-ink">{unavailable ? t('Épuisé') : dt(fromPrice(a))}</span>
                        {!unavailable && (
                          <span aria-hidden className="flex h-9 w-9 items-center justify-center rounded-full border border-line text-ink transition-colors group-hover:border-brand group-hover:bg-brand group-hover:text-on-brand">
                            <Plus size={16} />
                          </span>
                        )}
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
          </section>
        ))
      )}
      {open && <ProductSheet article={open} onClose={() => setOpen(null)} />}
    </div>
  );
}
