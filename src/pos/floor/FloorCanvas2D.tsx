import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Bell, CalendarClock, Check, Clock, Hand, Maximize2, Minus, Plus, ReceiptText } from 'lucide-react';
import { chairPositions, snap, type AreaGeometry, type FloorElement, type PlanTable } from '../../data/floorScene';
import type { FloorAsset } from '../api';
import { backgroundUrl, imageAssetUrl, resolveMaterial, useImageSize } from './materials';
import { accepts, readDrop, type DropData } from './drop';

// Top view of one area, to scale (1 SVG unit = 1 cm). Shared by the service plan and the designer.
// Service: tap a table. Edit: select and drag tables and decor (10 cm magnetic grid).

export interface TableLook {
  fill: string;
  stroke: string;
  halo?: string | null;
  pulse?: boolean;
  lines?: string[];
  dim?: boolean;
  // Live service view (see floor/tableLook.ts): an icon so the state never relies on colour alone,
  // the waiting time, the escalation level, the last event (animated) and the focus highlight.
  icon?: 'qr' | 'call' | 'bill' | 'ready' | 'reserved' | 'long';
  level?: 0 | 1 | 2;
  badge?: string;
  fx?: { signal: 'qr_order' | 'call' | 'bill' | 'ready' | 'seated'; at: number } | null;
  focus?: boolean;
}

const ICONS = { qr: Bell, call: Hand, bill: ReceiptText, ready: Check, reserved: CalendarClock, long: Clock } as const;
const FX_COLOR: Record<string, string> = { qr_order: '#f97316', call: '#ef4444', bill: '#eab308', ready: '#059669', seated: '#0ea5e9' };

export type Selection = { type: 'table' | 'element'; id: string } | null;

interface Props {
  geometry: AreaGeometry;
  tables: PlanTable[];
  elements: FloorElement[];
  assets: FloorAsset[];
  look?: (t: PlanTable) => TableLook;
  onTable?: (id: string) => void;
  editable?: boolean;
  selection?: Selection;
  onSelect?: (s: Selection) => void;
  onMove?: (s: NonNullable<Selection>, x: number, y: number) => void;
  showBackground?: boolean;
  grid?: number;
  className?: string;
  // Designer: something dragged from the catalogue or the computer is dropped at a point of the
  // plan, possibly onto a table or an element.
  onDropItem?: (data: DropData, at: { x: number; y: number }, target: Selection) => void;
  // Thumbnails of 3D models (by asset id), drawn inside their footprint.
  modelThumbs?: Record<string, string>;
  // Caisse: the plan always fits its box — no zoom, no pan, no zoom buttons.
  fixed?: boolean;
  // Long press on a table (table menu), as an alternative to a "⋯" button.
  onTableLongPress?: (id: string) => void;
  // Service view: plain colours instead of texture images (lighter on terminals and weak Wi-Fi).
  flat?: boolean;
  // Service view: an element that does something when touched (the comptoir opens the counter sale).
  onElement?: (element: FloorElement) => void;
  isElementActive?: (element: FloorElement) => boolean;
}

const DEFAULT_LOOK: TableLook = { fill: '#f5efe6', stroke: '#8b6b4a' };
const MARGIN = 60;

export const FloorCanvas2D: React.FC<Props> = ({ geometry, tables, elements, assets, look, onTable, editable, selection, onSelect, onMove, showBackground = editable, grid = 10, className, onDropItem, modelThumbs, fixed, onTableLongPress, flat = false, onElement, isElementActive }) => {
  const press = useRef<{ timer: number; fired: boolean } | null>(null);
  const [dropping, setDropping] = useState(false);
  const svgRef = useRef<SVGSVGElement>(null);
  // Service view (fixed, not the designer): the plan turns a quarter when its shape fights the
  // screen's (a long room on a portrait tablet or phone), so the tables stay big enough to touch.
  const service = Boolean(fixed) && !editable;
  const boxRef = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState<{ w: number; h: number }>({ w: 0, h: 0 });
  useEffect(() => {
    const el = boxRef.current;
    if (!el || !service) return;
    const ro = new ResizeObserver(([e]) => setBox({ w: e.contentRect.width, h: e.contentRect.height }));
    ro.observe(el);
    return () => ro.disconnect();
  }, [service]);
  const W = geometry.widthCm;
  const Dp = geometry.depthCm;
  const turn = service && box.w > 0 && ((W / Dp > 1.15 && box.h / box.w > 1.15) || (Dp / W > 1.15 && box.w / box.h > 1.15)) ? 90 : 0;
  const fit = useMemo(
    () => (turn ? { x: -(Dp + MARGIN), y: -MARGIN, w: Dp + MARGIN * 2, h: W + MARGIN * 2 } : { x: -MARGIN, y: -MARGIN, w: W + MARGIN * 2, h: Dp + MARGIN * 2 }),
    [W, Dp, turn]
  );
  const [view, setView] = useState(fit);
  useEffect(() => setView(fit), [fit]);
  const drag = useRef<{ kind: 'pan' | 'item'; sel?: NonNullable<Selection>; start: { x: number; y: number }; origin: { x: number; y: number }; moved: boolean } | null>(null);

  const toPlan = (e: { clientX: number; clientY: number }) => {
    const svg = svgRef.current!;
    const pt = svg.createSVGPoint();
    pt.x = e.clientX;
    pt.y = e.clientY;
    const p = pt.matrixTransform(svg.getScreenCTM()!.inverse());
    return { x: p.x, y: p.y };
  };

  const zoom = (factor: number, center?: { x: number; y: number }) =>
    setView((v) => {
      const w = Math.min(Math.max(v.w * factor, 150), fit.w * 4);
      const h = (w / v.w) * v.h;
      const c = center ?? { x: v.x + v.w / 2, y: v.y + v.h / 2 };
      return { x: c.x - ((c.x - v.x) * w) / v.w, y: c.y - ((c.y - v.y) * h) / v.h, w, h };
    });

  useEffect(() => {
    const svg = svgRef.current;
    if (!svg || fixed) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      zoom(e.deltaY > 0 ? 1.12 : 1 / 1.12, toPlan(e));
    };
    svg.addEventListener('wheel', onWheel, { passive: false });
    return () => svg.removeEventListener('wheel', onWheel);
  }); // eslint-disable-line react-hooks/exhaustive-deps

  const startItem = (e: React.PointerEvent, sel: NonNullable<Selection>, origin: { x: number; y: number }) => {
    e.stopPropagation();
    if (!editable) return;
    onSelect?.(sel);
    (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
    drag.current = { kind: 'item', sel, start: toPlan(e), origin, moved: false };
  };
  const onPointerDown = (e: React.PointerEvent) => {
    if (editable) onSelect?.(null);
    if (fixed) return;
    drag.current = { kind: 'pan', start: { x: e.clientX, y: e.clientY }, origin: { x: view.x, y: view.y }, moved: false };
    (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    if (d.kind === 'pan') {
      const rect = svgRef.current!.getBoundingClientRect();
      const k = view.w / rect.width;
      if (Math.abs(e.clientX - d.start.x) + Math.abs(e.clientY - d.start.y) > 4) d.moved = true;
      setView((v) => ({ ...v, x: d.origin.x - (e.clientX - d.start.x) * k, y: d.origin.y - (e.clientY - d.start.y) * k }));
      return;
    }
    const p = toPlan(e);
    const x = Math.max(0, snap(d.origin.x + p.x - d.start.x, grid));
    const y = Math.max(0, snap(d.origin.y + p.y - d.start.y, grid));
    d.moved = true;
    onMove?.(d.sel!, x, y);
  };
  const onPointerUp = () => {
    drag.current = null;
  };

  const materials = new Map<string, ReturnType<typeof resolveMaterial>>();
  const fillOf = (key: string | null | undefined, fallback: string) => {
    if (!key) return fallback;
    const m = resolveMaterial(key, assets);
    materials.set(m.key, m);
    return `url(#mat-${cssId(m.key)})`;
  };
  const floorFill = service ? '#F2F3F0' : fillOf(geometry.floorMaterial, '#efe7dc');
  // Plan units per screen pixel: text and touch zones keep a real size whatever the room's size.
  const k = service && box.w > 0 ? Math.max(view.w / box.w, view.h / box.h) : 1;
  const px = (n: number) => n * k;
  // In service, decor is background: only what helps to find one's way keeps its colour and name.
  const LANDMARKS = new Set(['bar', 'counter', 'door', 'window', 'wall', 'zone']);
  // A label reads upright when it fits across; otherwise it runs along the element's long side.
  const labelFit = (el: FloorElement): { size: number; transform?: string } => {
    const len = (el.label?.length ?? 4) * 0.62;
    const across = (turn + el.rotation) % 180 === 0 ? el.width : el.height;
    const upright = Math.min(px(15), across / len, Math.min(el.width, el.height) * 0.6);
    if (upright >= px(11)) return { size: upright, transform: `rotate(${-(turn + el.rotation)} ${el.width / 2} ${el.height / 2})` };
    const along = Math.min(px(15), Math.max(el.width, el.height) / len, Math.min(el.width, el.height) * 0.6);
    return { size: along, transform: el.height > el.width ? `rotate(-90 ${el.width / 2} ${el.height / 2})` : undefined };
  };
  const bgUrl = showBackground ? backgroundUrl(geometry.backgroundAssetId, assets) : null;
  const bgSize = useImageSize(bgUrl);
  const selected = (type: 'table' | 'element', id: string) => selection?.type === type && selection.id === id;

  const elementShapes = elements.map((el) => {
    const isSel = selected('element', el.id);
    const color = el.color ?? '#bbb';
    const fill = el.material ? fillOf(el.material, color) : color;
    const active = !editable && Boolean(onElement) && (isElementActive?.(el) ?? false);
    const common = {
      onPointerDown: (e: React.PointerEvent) => startItem(e, { type: 'element', id: el.id }, { x: el.x, y: el.y }),
      onClick: active ? () => onElement?.(el) : undefined,
      role: active ? 'button' : undefined,
      'aria-label': active ? el.label ?? el.kind : undefined,
      style: { cursor: editable ? 'move' : active ? 'pointer' : 'default' },
    };
    const w = el.width;
    const h = el.height;
    let body: React.ReactNode;
    switch (el.kind) {
      case 'zone':
        body = <rect width={w} height={h} rx={12} fill={color} fillOpacity={0.35} stroke={color} strokeDasharray="12 8" strokeWidth={3} />;
        break;
      case 'door':
        body = (
          <>
            <rect width={w} height={h} fill="#fff" stroke={color} strokeWidth={2} />
            <path d={`M ${w} 0 A ${w} ${w} 0 0 0 0 ${-w} L 0 0`} fill="none" stroke={color} strokeWidth={2} strokeDasharray="6 5" />
          </>
        );
        break;
      case 'window':
        body = (
          <>
            <rect width={w} height={h} fill={color} fillOpacity={0.6} stroke="#5b8fa3" strokeWidth={2} />
            <line x1={0} y1={h / 2} x2={w} y2={h / 2} stroke="#5b8fa3" strokeWidth={2} />
          </>
        );
        break;
      case 'column':
        body = w === h ? <circle cx={w / 2} cy={h / 2} r={w / 2} fill={fill} stroke="#7d756c" strokeWidth={2} /> : <rect width={w} height={h} fill={fill} stroke="#7d756c" strokeWidth={2} />;
        break;
      case 'plant':
        body = (
          <>
            <circle cx={w / 2} cy={h / 2} r={Math.min(w, h) / 2} fill={color} />
            {[0, 72, 144, 216, 288].map((a) => (
              <ellipse key={a} cx={w / 2} cy={h / 2 - Math.min(w, h) / 4} rx={Math.min(w, h) / 8} ry={Math.min(w, h) / 4} fill="#5fa36f" transform={`rotate(${a} ${w / 2} ${h / 2})`} />
            ))}
          </>
        );
        break;
      case 'model': {
        const thumb = el.assetId ? modelThumbs?.[el.assetId] : undefined;
        body = (
          <>
            <rect width={w} height={h} rx={8} fill={color} fillOpacity={0.18} stroke={color} strokeWidth={2} strokeDasharray="6 4" />
            {thumb && <image href={thumb} width={w} height={h} preserveAspectRatio="xMidYMid meet" />}
          </>
        );
        break;
      }
      case 'decor': {
        // A picture from the library (rug, sign, logo…) is drawn stretched over the footprint.
        const img = imageAssetUrl(el.assetId, assets);
        body = img ? <image href={img} width={w} height={h} preserveAspectRatio="none" /> : <rect width={w} height={h} rx={6} fill={fill} stroke="#00000033" strokeWidth={2} />;
        break;
      }
      case 'stairs':
        body = (
          <>
            <rect width={w} height={h} fill={fill} stroke="#6f675e" strokeWidth={2} />
            {Array.from({ length: Math.max(2, Math.floor(h / 28)) }, (_, i) => (
              <line key={i} x1={0} x2={w} y1={(i + 1) * (h / (Math.floor(h / 28) + 1))} y2={(i + 1) * (h / (Math.floor(h / 28) + 1))} stroke="#6f675e" strokeWidth={1.5} />
            ))}
          </>
        );
        break;
      default:
        body = <rect width={w} height={h} rx={el.kind === 'wall' ? 0 : 6} fill={fill} stroke={el.kind === 'wall' ? 'none' : '#00000033'} strokeWidth={2} />;
    }
    return (
      <g key={el.id} data-sel={`element:${el.id}`} transform={`translate(${el.x} ${el.y}) rotate(${el.rotation} ${w / 2} ${h / 2})`} opacity={service && !LANDMARKS.has(el.kind) && !active ? 0.3 : 1} {...common}>
        {body}
        {el.label && el.kind !== 'wall' && Math.min(w, h) >= 40 && (!service || active || el.kind === 'bar' || el.kind === 'counter' || el.kind === 'zone') && (
          <text
            x={w / 2}
            y={h / 2}
            textAnchor="middle"
            dominantBaseline="central"
            fontSize={service ? labelFit(el).size : Math.min(18, h / 2.5)}
            fontWeight={service ? 700 : 400}
            fill={active ? '#173f29' : '#3b2f26'}
            transform={service ? labelFit(el).transform : undefined}
            style={{ pointerEvents: 'none' }}
          >
            {el.label}
          </text>
        )}
        {isSel && <rect x={-6} y={-6} width={w + 12} height={h + 12} fill="none" stroke="#059669" strokeWidth={3} strokeDasharray="8 6" />}
        {active && <rect x={-4} y={-4} width={w + 8} height={h + 8} rx={10} fill="#A4DEC2" fillOpacity={0.35} stroke="#58B982" strokeWidth={service ? px(4) : 4} />}
      </g>
    );
  });

  const tableShapes = tables.map((t) => {
    const l = look?.(t) ?? DEFAULT_LOOK;
    const top = t.material ? fillOf(t.material, l.fill) : l.fill;
    const cx = t.x + t.width / 2;
    const cy = t.y + t.height / 2;
    const isSel = selected('table', t.id);
    return (
      <g
        key={t.id}
        data-sel={`table:${t.id}`}
        transform={`translate(${cx} ${cy})`}
        opacity={l.dim ? 0.45 : 1}
        onPointerDown={(e) => {
          startItem(e, { type: 'table', id: t.id }, { x: t.x, y: t.y });
          if (!editable && onTableLongPress) {
            const p = { timer: 0, fired: false };
            p.timer = window.setTimeout(() => {
              p.fired = true;
              onTableLongPress(t.id);
            }, 550);
            press.current = p;
          }
        }}
        onPointerUp={() => press.current && window.clearTimeout(press.current.timer)}
        onPointerLeave={() => press.current && window.clearTimeout(press.current.timer)}
        onClick={(e) => {
          e.stopPropagation();
          if (press.current?.fired) {
            press.current = null;
            return;
          }
          if (!editable) onTable?.(t.id);
        }}
        style={{ cursor: editable ? 'move' : 'pointer' }}
        role={editable ? undefined : 'button'}
        aria-label={`Table ${t.name}`}
      >
        {/* A finger-sized touch zone around small tables (about 64 px on screen at least). */}
        {service && <circle r={Math.max(Math.max(t.width, t.height) / 2 + 24, px(32))} fill="transparent" />}
        <g transform={`rotate(${t.rotation})`}>
          {l.halo && (
            <rect x={-t.width / 2 - 34} y={-t.height / 2 - 34} width={t.width + 68} height={t.height + 68} rx={t.shape === 'round' ? (t.width + 68) / 2 : 24} fill={l.halo} fillOpacity={0.28} className={l.pulse ? (l.level === 2 ? 'fx-pulse-fast' : 'animate-pulse') : undefined} />
          )}
          {chairPositions(t).map((c, i) => (
            <rect key={i} x={c.x - 18} y={c.y - 16} width={36} height={32} rx={8} fill={service ? '#929A95' : '#6b4f3a'} fillOpacity={service ? 0.45 : 0.85} transform={`rotate(${c.angle} ${c.x} ${c.y})`} />
          ))}
          {t.shape === 'round' ? (
            <ellipse rx={t.width / 2} ry={t.height / 2} fill={top} stroke={l.stroke} strokeWidth={service ? Math.max(4, px(3)) : 4} />
          ) : (
            <rect x={-t.width / 2} y={-t.height / 2} width={t.width} height={t.height} rx={8} fill={top} stroke={l.stroke} strokeWidth={service ? Math.max(4, px(3)) : 4} />
          )}
        </g>
        {l.focus && <circle r={Math.max(t.width, t.height) / 2 + 60} fill="none" stroke="#059669" strokeWidth={10} className="fx-focus" style={{ pointerEvents: 'none' }} />}
        {l.fx && l.fx.signal !== 'ready' &&
          [0, 1, 2].map((i) => (
            <circle
              key={`${l.fx!.at}-${i}`}
              r={Math.max(t.width, t.height) / 2 + 24}
              fill="none"
              stroke={FX_COLOR[l.fx!.signal]}
              strokeWidth={8}
              className="fx-ripple"
              style={{ animationDelay: `${i * 0.55}s`, pointerEvents: 'none' }}
            />
          ))}
        <g transform={turn ? `rotate(${-turn})` : undefined}>
        <text textAnchor="middle" dominantBaseline="central" fontSize={service ? Math.max(px(22), Math.min(t.width, t.height) / 2.6) : Math.min(26, Math.max(15, Math.min(t.width, t.height) / 2.8))} fontWeight={800} fill="#252A27" stroke="#ffffff" strokeWidth={service ? px(4) : 4} paintOrder="stroke" style={{ pointerEvents: 'none' }}>
          {t.name}
        </text>
        {/* One information line under the chairs, outlined so it reads on any floor. */}
        {l.lines?.[0] && (
          <text textAnchor="middle" y={Math.max(t.width, t.height) / 2 + (service ? Math.max(40, px(22)) : 56)} fontSize={service ? px(13) : 15} fontWeight={700} fill="#252A27" stroke="#ffffff" strokeWidth={service ? px(4) : 5} paintOrder="stroke" style={{ pointerEvents: 'none' }}>
            {l.lines[0]}
          </text>
        )}
        {l.icon && (() => {
          const Icon = ICONS[l.icon];
          const color = l.level === 2 ? '#dc2626' : l.level === 1 ? '#ea580c' : l.stroke;
          // Outside the table's corner, so the table name always stays readable.
          const bx = Math.max(t.width, t.height) / 2 + (service ? px(6) : 16);
          const by = -Math.max(t.width, t.height) / 2 - (service ? px(6) : 16);
          const z = service ? Math.max(1, px(16) / 19) : 1;
          return (
            // The CSS pop animation sets `transform`: it lives on an inner group so the position stays.
            <g key={`${l.icon}-${l.level ?? 0}`} transform={`translate(${bx} ${by}) scale(${z})`} style={{ pointerEvents: 'none' }}>
              <g className="fx-pop">
              <circle r={19} fill={color} stroke="#fff" strokeWidth={4} className={l.level === 2 ? 'fx-pulse-fast' : undefined} />
              <Icon x={-10.5} y={-10.5} width={21} height={21} color="#fff" strokeWidth={2.4} />
              {l.badge && (
                <g transform="translate(23 0)">
                  <rect x={0} y={-13} width={l.badge.length * 9 + 14} height={26} rx={13} fill="#111827" fillOpacity={0.86} />
                  <text x={7} y={1} dominantBaseline="central" fontSize={15} fontWeight={700} fill="#fff">{l.badge}</text>
                </g>
              )}
              </g>
            </g>
          );
        })()}
        </g>
        {isSel && <rect x={-t.width / 2 - 8} y={-t.height / 2 - 8} width={t.width + 16} height={t.height + 16} fill="none" stroke="#059669" strokeWidth={3} strokeDasharray="8 6" transform={`rotate(${t.rotation})`} />}
      </g>
    );
  });

  // A dish just became ready: the way from the bar (or the counter) to the table, for a few seconds.
  const source = elements.find((e) => e.kind === 'bar') ?? elements.find((e) => e.kind === 'counter');
  const routes = source
    ? tables
        .map((t) => ({ t, l: look?.(t) }))
        .filter(({ l }) => l?.fx?.signal === 'ready')
        .map(({ t, l }) => {
          const sx = source.x + source.width / 2;
          const sy = source.y + source.height / 2;
          const tx = t.x + t.width / 2;
          const ty = t.y + t.height / 2;
          const mx = (sx + tx) / 2;
          const my = Math.min(sy, ty) - 80;
          return (
            <g key={`route-${t.id}-${l!.fx!.at}`} style={{ pointerEvents: 'none' }}>
              <path d={`M ${sx} ${sy} Q ${mx} ${my} ${tx} ${ty}`} fill="none" stroke="#059669" strokeOpacity={0.25} strokeWidth={14} strokeLinecap="round" />
              <path d={`M ${sx} ${sy} Q ${mx} ${my} ${tx} ${ty}`} fill="none" stroke="#059669" strokeWidth={6} strokeLinecap="round" strokeDasharray="2 22" className="fx-dash" />
              <circle cx={tx} cy={ty} r={14} fill="#059669" className="fx-pop" />
            </g>
          );
        })
    : [];

  return (
    <div
      ref={boxRef}
      className={`relative ${className ?? ''}`}
      onDragOver={(e) => {
        if (!onDropItem || !accepts(e)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'copy';
        setDropping(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropping(false);
      }}
      onDrop={(e) => {
        setDropping(false);
        if (!onDropItem) return;
        e.preventDefault();
        const data = readDrop(e);
        if (!data) return;
        const hit = (document.elementFromPoint(e.clientX, e.clientY) as Element | null)?.closest('[data-sel]')?.getAttribute('data-sel');
        const target: Selection = hit ? { type: hit.split(':')[0] as 'table' | 'element', id: hit.slice(hit.indexOf(':') + 1) } : null;
        onDropItem(data, toPlan(e), target);
      }}
    >
      {dropping && (
        <div className="absolute inset-0 z-10 rounded-xl border-2 border-dashed border-emerald-500 bg-emerald-500/10 pointer-events-none flex items-start justify-center pt-3">
          <span className="rounded-full bg-emerald-600 text-white text-xs font-semibold px-3 py-1">Déposez pour placer ici</span>
        </div>
      )}
      <svg
        ref={svgRef}
        viewBox={`${view.x} ${view.y} ${view.w} ${view.h}`}
        className={`w-full h-full touch-none select-none rounded-xl ${service ? 'bg-[#F7F7F5] absolute inset-0' : 'bg-stone-100'}`}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
      >
        <defs>
          {[...materials.values()].map((m) => (
            <pattern key={m.key} id={`mat-${cssId(m.key)}`} patternUnits="userSpaceOnUse" width={m.tileCm} height={m.tileCm}>
              <rect width={m.tileCm} height={m.tileCm} fill={m.color} />
              {m.url && !flat && <image href={m.url} width={m.tileCm} height={m.tileCm} preserveAspectRatio="none" />}
            </pattern>
          ))}
          {editable && (
            <pattern id="grid-50" patternUnits="userSpaceOnUse" width={50} height={50}>
              <path d="M50 0H0V50" fill="none" stroke="#00000014" strokeWidth={1} />
            </pattern>
          )}
        </defs>
        <g transform={turn ? `rotate(${turn})` : undefined}>
        <rect x={0} y={0} width={geometry.widthCm} height={geometry.depthCm} fill={floorFill} />
        {bgUrl && bgSize && <image href={bgUrl} x={geometry.backgroundX} y={geometry.backgroundY} width={bgSize.width * geometry.backgroundScale} height={bgSize.height * geometry.backgroundScale} opacity={geometry.backgroundOpacity} style={{ pointerEvents: 'none' }} />}
        {editable && <rect x={0} y={0} width={geometry.widthCm} height={geometry.depthCm} fill="url(#grid-50)" style={{ pointerEvents: 'none' }} />}
        <rect x={-8} y={-8} width={geometry.widthCm + 16} height={geometry.depthCm + 16} fill="none" stroke={service ? '#C9CDC6' : shade(geometry.wallColor)} strokeWidth={16} />
        {elementShapes.filter((_, i) => elements[i].kind === 'zone')}
        {elementShapes.filter((_, i) => elements[i].kind !== 'zone')}
        {routes}
        {tableShapes}
        </g>
      </svg>
      <div className={`absolute right-2 bottom-2 flex flex-col gap-1 ${fixed ? 'hidden' : ''}`}>
        <button type="button" onClick={() => zoom(1 / 1.25)} className="w-9 h-9 rounded-lg bg-white/90 shadow border border-gray-200 flex items-center justify-center" aria-label="Zoomer">
          <Plus size={16} />
        </button>
        <button type="button" onClick={() => zoom(1.25)} className="w-9 h-9 rounded-lg bg-white/90 shadow border border-gray-200 flex items-center justify-center" aria-label="Dézoomer">
          <Minus size={16} />
        </button>
        <button type="button" onClick={() => setView(fit)} className="w-9 h-9 rounded-lg bg-white/90 shadow border border-gray-200 flex items-center justify-center" aria-label="Recentrer">
          <Maximize2 size={15} />
        </button>
      </div>
    </div>
  );
};

const cssId = (key: string) => key.replace(/[^a-zA-Z0-9_-]/g, '_');

/** Darker tone of a #rrggbb colour, for the outline of the walls. */
const shade = (hex: string, k = 0.7): string => {
  const n = Number.parseInt(hex.slice(1), 16);
  if (Number.isNaN(n)) return '#9c8f80';
  const c = (s: number) => Math.round(((n >> s) & 255) * k).toString(16).padStart(2, '0');
  return `#${c(16)}${c(8)}${c(0)}`;
};
