// Operating rules the Direction changes without code ("Additional requirements & business rules",
// configuration engine). Each rule has a French label, a description, a default, the impact shown
// before saving, and who may change it. Only rules the application actually applies are listed:
// a setting that does nothing is not shipped.

export type RuleType = 'toggle' | 'number';

export interface RuleDef {
  key: string;
  module: string;
  label: string;
  description: string;
  type: RuleType;
  default: number | boolean;
  min?: number;
  max?: number;
  unit?: string;
  impact: string;
  // Changed with pos:settings (Direction); rules marked `service` may also be changed by people
  // holding rules:service (the Gérant's limited list).
  service?: boolean;
}

export const BUSINESS_RULES: RuleDef[] = [
  {
    key: 'qr_ordering',
    module: 'Commandes QR',
    label: 'Commande depuis le téléphone',
    description: 'Les clients peuvent envoyer une commande depuis le QR code de leur table. Le bouton « Appeler un serveur » reste toujours disponible.',
    type: 'toggle',
    default: true,
    impact: 'Désactivé : le menu reste consultable, mais aucune nouvelle commande ne peut être envoyée par téléphone.',
    service: true,
  },
  {
    key: 'qr_add_after_order',
    module: 'Commandes QR',
    label: 'Ajouter des articles après une commande',
    description: 'Une table peut envoyer une nouvelle commande après sa première commande.',
    type: 'toggle',
    default: true,
    impact: 'Désactivé : après une première commande, les ajouts passent par un serveur.',
    service: true,
  },
  {
    key: 'qr_geofence',
    module: 'Commandes QR',
    label: 'Commander seulement depuis le café',
    description: 'Le téléphone doit partager sa position et se trouver près du café pour commander. Le menu reste visible partout.',
    type: 'toggle',
    default: true,
    impact: 'Hors de la zone, ou sans autorisation de localisation, la commande est refusée.',
  },
  {
    key: 'qr_order_radius_m',
    module: 'Commandes QR',
    label: 'Rayon de la zone de commande',
    description: 'Distance maximale entre le téléphone et le café pour pouvoir commander.',
    type: 'number',
    default: 100,
    min: 30,
    max: 1000,
    unit: 'm',
    impact: 'Un téléphone plus loin que ce rayon ne peut pas commander.',
  },
  {
    key: 'qr_max_pending',
    module: 'Commandes QR',
    label: 'Demandes QR en attente par table',
    description: 'Nombre maximum de commandes QR en attente de validation pour une même table.',
    type: 'number',
    default: 3,
    min: 1,
    max: 20,
    unit: 'commandes',
    impact: 'Au-delà, le client voit « Veuillez patienter, l’équipe arrive ».',
    service: true,
  },
  {
    key: 'qr_bill',
    module: 'Commandes QR',
    label: 'Demander l’addition depuis le téléphone',
    description: 'Le client peut prévenir l’équipe qu’il souhaite régler.',
    type: 'toggle',
    default: true,
    impact: 'Désactivé : le client voit son addition mais demande le règlement à un serveur.',
    service: true,
  },
  {
    key: 'qr_feedback',
    module: 'Commandes QR',
    label: 'Avis client depuis le téléphone',
    description: 'Le client peut laisser une note et un commentaire privés à Café Noir.',
    type: 'toggle',
    default: true,
    impact: 'Désactivé : seul le lien vers les avis Google reste proposé.',
    service: true,
  },
  {
    key: 'prep_late_bar',
    module: 'Préparation',
    label: 'Temps de préparation par défaut au bar',
    description: 'Pour les articles sans temps de préparation prévu : délai après lequel une commande du bar passe en rouge (orange à mi-délai) et l’alarme sonne si elle est encore « En préparation ».',
    type: 'number',
    default: 10,
    min: 2,
    max: 120,
    unit: 'min',
    impact: 'Change la couleur des cartes et le moment de l’alarme sur l’écran bar.',
  },
  {
    key: 'prep_late_kitchen',
    module: 'Préparation',
    label: 'Temps de préparation par défaut en cuisine',
    description: 'Pour les articles sans temps de préparation prévu : délai après lequel une commande de la cuisine passe en rouge (orange à mi-délai) et l’alarme sonne si elle est encore « En préparation ».',
    type: 'number',
    default: 20,
    min: 2,
    max: 180,
    unit: 'min',
    impact: 'Change la couleur des cartes et le moment de l’alarme sur l’écran cuisine.',
  },
  {
    key: 'prep_wait_alert_minutes',
    module: 'Préparation',
    label: 'Alarme article « À préparer » depuis plus de',
    description: 'Un article envoyé au bar ou en cuisine et pas encore commencé fait sonner l’alarme du poste, en boucle, jusqu’à ce qu’il soit commencé.',
    type: 'number',
    default: 5,
    min: 1,
    max: 60,
    unit: 'min',
    impact: 'Moment où l’alarme sonne sur les écrans cuisine et bar.',
    service: true,
  },
  {
    key: 'prep_ready_alert_minutes',
    module: 'Préparation',
    label: 'Alarme article « Prête » non servie depuis plus de',
    description: 'Un article prêt qui n’est pas encore servi fait sonner l’alarme du poste, en boucle, jusqu’à ce qu’il soit servi.',
    type: 'number',
    default: 5,
    min: 1,
    max: 60,
    unit: 'min',
    impact: 'Moment où l’alarme sonne sur les écrans cuisine et bar ; le serveur est rappelé toutes les 60 s.',
    service: true,
  },
  {
    key: 'table_open_alert_hours',
    module: 'Salle',
    label: 'Alerte table sans nouvelle commande depuis',
    description: 'Une table occupée qui n’a rien commandé depuis ce délai (ou depuis son ouverture) est signalée : oubli de libération, client parti sans régler. Une table qui commande encore n’est pas signalée, même ouverte depuis longtemps.',
    type: 'number',
    default: 4,
    min: 1,
    max: 24,
    unit: 'h',
    impact: 'La table passe en alerte sur le plan et dans « Actions à traiter » ; la caisse entend un rappel toutes les 15 min.',
    service: true,
  },
  {
    key: 'receipt_points_claim_days',
    module: 'Caisse',
    label: 'Délai pour récupérer ses points depuis le ticket',
    description: 'Un client non identifié à la caisse peut scanner le QR code de son ticket et donner son numéro pour gagner les points de cet achat, pendant ce délai.',
    type: 'number',
    default: 7,
    min: 0,
    max: 60,
    unit: 'j',
    impact: '0 désactive la récupération depuis le ticket. Les points d’un ticket ne sont crédités qu’une seule fois.',
  },
  {
    key: 'cash_session_alert_hours',
    module: 'Caisse',
    label: 'Alerte session de caisse ouverte depuis plus de',
    description: 'Une session de caisse ouverte plus longtemps est signalée (clôture oubliée).',
    type: 'number',
    default: 12,
    min: 2,
    max: 48,
    unit: 'h',
    impact: 'La session apparaît dans « Actions à traiter » de la direction et de la caisse.',
  },
  {
    key: 'manual_discount_max_percent',
    module: 'Caisse',
    label: 'Plafond d’une remise manuelle',
    description: 'Remise maximale qu’un caissier peut accorder sur un ticket, en % du ticket (la direction n’est pas limitée). Un ticket entièrement gratuit passe par « Tout offrir ».',
    type: 'number',
    default: 20,
    min: 0,
    max: 99,
    unit: '%',
    impact: 'Au-delà, la remise est refusée à la caisse.',
  },
  {
    key: 'offer_daily_limit',
    module: 'Caisse',
    label: 'Plafond « offert » par personne et par jour',
    description: 'Valeur maximale des articles qu’une même personne peut offrir dans la journée (la direction n’a pas de plafond).',
    type: 'number',
    default: 20,
    min: 0,
    max: 1000,
    unit: 'DT',
    impact: 'Au-delà, l’article ne peut plus être offert ce jour-là par cette personne.',
  },
  {
    key: 'credit_default_limit',
    module: 'Caisse',
    label: 'Plafond d’ardoise par défaut',
    description: 'Montant maximum qu’un client peut devoir quand son ardoise est ouverte à la caisse (modifiable ensuite client par client).',
    type: 'number',
    default: 50,
    min: 0,
    max: 5000,
    unit: 'DT',
    impact: 'S’applique aux nouvelles ardoises ; les plafonds déjà fixés ne changent pas.',
  },
  {
    key: 'timeclock_geofence',
    module: 'Pointage',
    label: 'Pointer seulement depuis le café',
    description: 'Depuis la page de connexion, le pointage demande la position du téléphone ou de l’ordinateur, qui doit se trouver près du café.',
    type: 'toggle',
    default: true,
    impact: 'Hors de la zone, ou sans autorisation de localisation, le pointage est refusé. Le gérant peut toujours ajouter un pointage oublié, avec un motif.',
  },
  {
    key: 'timeclock_radius_m',
    module: 'Pointage',
    label: 'Rayon de la zone de pointage',
    description: 'Distance maximale entre l’appareil et le café pour pointer depuis la page de connexion.',
    type: 'number',
    default: 100,
    min: 30,
    max: 1000,
    unit: 'm',
    impact: 'Un appareil plus loin que ce rayon ne peut pas pointer.',
  },
  {
    key: 'timeclock_late_alert_min',
    module: 'Pointage',
    label: 'Alerte de retard à l’arrivée',
    description: 'Une arrivée pointée plus tard que le début du service prévu au planning, au-delà de ce délai, est signalée à la direction.',
    type: 'number',
    default: 30,
    min: 5,
    max: 240,
    unit: 'min',
    impact: 'Chaque arrivée au-delà de ce délai apparaît dans « Actions à traiter » jusqu’à ce qu’elle soit vue.',
    service: true,
  },
];

export type RuleValues = Record<string, number | boolean>;

export const RULE_DEFAULTS: RuleValues = Object.fromEntries(BUSINESS_RULES.map((r) => [r.key, r.default]));

export const parseRuleValue = (def: RuleDef, raw: string | null | undefined): number | boolean => {
  if (raw === null || raw === undefined) return def.default;
  if (def.type === 'toggle') return raw === '1';
  const n = Number(raw);
  return Number.isFinite(n) ? n : def.default;
};

export const serializeRuleValue = (def: RuleDef, value: number | boolean): string => (def.type === 'toggle' ? (value ? '1' : '0') : String(value));

export const validateRuleValue = (def: RuleDef, value: unknown): string | null => {
  if (def.type === 'toggle') return typeof value === 'boolean' ? null : 'Valeur attendue : oui ou non.';
  if (typeof value !== 'number' || !Number.isInteger(value)) return 'Valeur attendue : un nombre entier.';
  if (def.min !== undefined && value < def.min) return `Minimum : ${def.min}.`;
  if (def.max !== undefined && value > def.max) return `Maximum : ${def.max}.`;
  return null;
};
