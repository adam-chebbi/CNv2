import React from 'react';
import { Info } from 'lucide-react';

// Shown on the V1 manual-sale and import screens: they stay, for history and days without a till.
export const ManualSalesNote: React.FC<{ kind: 'manual' | 'import' }> = ({ kind }) => (
  <div className="p-3.5 rounded-2xl bg-sky-50 border border-sky-200 flex items-start gap-2.5 text-xs text-sky-900">
    <Info size={15} className="shrink-0 mt-0.5" />
    <p>
      {kind === 'import' ? 'Import réservé à l’historique (les journées d’avant la caisse). ' : 'Saisie à la main pour les journées sans caisse. '}
      Le chiffre d’affaires ne compte ces ventes que les jours où la caisse n’a pas été utilisée : un jour couvert par la caisse, ses tickets font foi et la saisie n’est pas ajoutée.
    </p>
  </div>
);
