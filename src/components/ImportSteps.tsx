import React from 'react';

// « Import de données »: every import follows the same three steps.
export const ImportSteps: React.FC = () => (
  <ol className="flex flex-wrap gap-2 text-xs font-semibold" aria-label="Étapes de l'import">
    {['1. Choisir le fichier', '2. Vérifier l’aperçu et les erreurs', '3. Confirmer l’import'].map((s) => (
      <li key={s} className="px-3 py-1.5 rounded-full bg-gray-100 text-gray-700">{s}</li>
    ))}
    <li className="px-3 py-1.5 text-gray-500 font-normal">Pour l’historique et la mise en route : la caisse enregistre ensuite chaque journée.</li>
  </ol>
);
