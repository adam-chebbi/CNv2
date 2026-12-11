// When a line on the kitchen or bar screen starts its looping alarm, and why. Shared by the server
// (prep board) and the screens, and covered by the server tests.
//
// - « À préparer » for longer than the waiting rule (prep_wait_alert_minutes, 5 min by default);
// - « En préparation » for longer than the product's expected time, or the station's default
//   (prep_late_kitchen / prep_late_bar) when the product has none;
// - « Prête » and not served for longer than the ready rule (prep_ready_alert_minutes, 5 min).
// The alarm stops by itself as soon as the line changes state.

export type PrepAlertStatus = 'to_prepare' | 'in_progress' | 'ready';

export interface PrepAlertRules {
  waitMinutes: number;
  readyMinutes: number;
  stationDefaultMinutes: number;
}

export interface PrepAlertLine {
  status: PrepAlertStatus;
  // Since when the line is in its current state.
  since: string;
  targetMinutes: number | null;
}

export interface PrepAlert {
  // The moment the alarm starts (it loops from then on, until the state changes).
  alertAt: string;
  // The expected preparation time used for the countdown (product, or station default).
  expectedMinutes: number;
  reason: 'waiting' | 'slow' | 'not_served';
}

export const REASON_LABELS: Record<PrepAlert['reason'], string> = {
  waiting: 'attend d’être commencé',
  slow: 'dépasse son temps prévu',
  not_served: 'prêt, pas encore servi',
};

export const prepAlertOf = (line: PrepAlertLine, rules: PrepAlertRules): PrepAlert => {
  const expected = line.targetMinutes && line.targetMinutes > 0 ? line.targetMinutes : rules.stationDefaultMinutes;
  const minutes = line.status === 'to_prepare' ? rules.waitMinutes : line.status === 'in_progress' ? expected : rules.readyMinutes;
  return {
    alertAt: new Date(Date.parse(line.since) + minutes * 60_000).toISOString(),
    expectedMinutes: expected,
    reason: line.status === 'to_prepare' ? 'waiting' : line.status === 'in_progress' ? 'slow' : 'not_served',
  };
};

export const isAlarming = (alert: Pick<PrepAlert, 'alertAt'>, now: number): boolean => now >= Date.parse(alert.alertAt);
