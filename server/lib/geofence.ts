import { z } from 'zod';
import { ApiError } from '../middleware/errors.js';
import { rule } from './rules.js';
import { readPosSettings } from '../routes/posCatalog.js';

// Ordering from the QR code only near the café: the phone shares its position (browser
// geolocation, asked with an explanation first) and must be within the rule's radius.

export const locationSchema = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  accuracy: z.number().min(0).max(100_000).optional(),
});
export type GeoLocation = z.infer<typeof locationSchema>;

export const distanceMeters = (a: { lat: number; lng: number }, b: { lat: number; lng: number }): number => {
  const R = 6_371_000;
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
};

export const geofenceInfo = () => ({ required: rule<boolean>('qr_geofence'), radiusM: rule<number>('qr_order_radius_m') });

// A poor fix (indoors) is accepted up to 50 m of its own imprecision, never more.
export const assertInsideCafe = (location: GeoLocation | undefined): void => {
  if (!rule<boolean>('qr_geofence')) return;
  if (!location) throw new ApiError(428, 'Autorisez la localisation pour commander depuis votre table.', 'LOCATION_REQUIRED');
  const s = readPosSettings();
  const d = distanceMeters(location, { lat: s.cafeLatitude, lng: s.cafeLongitude });
  const tolerance = Math.min(location.accuracy ?? 0, 50);
  if (d - tolerance > rule<number>('qr_order_radius_m')) {
    throw new ApiError(403, 'La commande se fait uniquement depuis le café. Le menu reste consultable.', 'OUTSIDE_CAFE');
  }
};

export const distanceToCafe = (location: GeoLocation): number => {
  const s = readPosSettings();
  return distanceMeters(location, { lat: s.cafeLatitude, lng: s.cafeLongitude });
};

// Clocking in from the login page: same check as QR ordering, with its own rule and radius. Returns
// the distance kept on the event (null when the rule is off and no position was shared).
export const assertClockInsideCafe = (location: GeoLocation | undefined): number | null => {
  const required = rule<boolean>('timeclock_geofence');
  if (!location) {
    if (!required) return null;
    throw new ApiError(428, 'Autorisez la localisation : le pointage se fait uniquement depuis le café.', 'LOCATION_REQUIRED');
  }
  const d = distanceToCafe(location);
  const tolerance = Math.min(location.accuracy ?? 0, 50);
  if (required && d - tolerance > rule<number>('timeclock_radius_m')) {
    throw new ApiError(403, `Vous êtes à environ ${Math.round(d)} m du café : le pointage se fait uniquement sur place.`, 'OUTSIDE_CAFE');
  }
  return Math.round(d);
};
