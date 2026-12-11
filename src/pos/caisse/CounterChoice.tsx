import React from 'react';
import { ShoppingBag, Utensils } from 'lucide-react';
import type { FloorElement } from '../../data/floorScene';
import { Modal } from '../ui';

// The counter sale from the plan: touching the comptoir drawn on the plan (2D or 3D) asks whether
// the order is served at the counter or taken away, then opens the counter sale of the Caisse.

/** Another screen (the floor page) asks the Caisse to open the counter sale. */
export const COUNTER_REQUEST_KEY = 'cn_open_counter';

/** The elements of the plan that open the counter sale: the comptoir, or the bar when there is no comptoir. */
export const counterElementsOf = (elements: FloorElement[]): FloorElement[] => {
  const counters = elements.filter((e) => e.kind === 'counter');
  return counters.length > 0 ? counters : elements.filter((e) => e.kind === 'bar');
};

/** Counter sale: served at the counter, or takeaway. */
export const CounterChoice: React.FC<{ onClose: () => void; onPick: (t: 'dine_in' | 'takeaway') => void }> = ({ onClose, onPick }) => (
  <Modal title="Vente au comptoir" onClose={onClose}>
    <div className="grid grid-cols-2 gap-3">
      <button onClick={() => onPick('dine_in')} className="min-h-[112px] rounded-2xl border-2 border-gray-200 bg-white p-3 flex flex-col items-center justify-center gap-2 text-center hover:border-emerald-500 active:bg-emerald-50 cursor-pointer">
        <Utensils size={28} className="text-gray-700" />
        <span className="text-base font-bold">Sur place</span>
        <span className="text-xs text-gray-500">Servi au comptoir</span>
      </button>
      <button onClick={() => onPick('takeaway')} className="min-h-[112px] rounded-2xl border-2 border-gray-200 bg-white p-3 flex flex-col items-center justify-center gap-2 text-center hover:border-emerald-500 active:bg-emerald-50 cursor-pointer">
        <ShoppingBag size={28} className="text-gray-700" />
        <span className="text-base font-bold">À emporter</span>
        <span className="text-xs text-gray-500">Emballé pour partir</span>
      </button>
    </div>
  </Modal>
);
