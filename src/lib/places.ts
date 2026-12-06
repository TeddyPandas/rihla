import { Building2, Flower2, Landmark, MapPin, type LucideIcon } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';

export interface Place {
  id: string; name_fr: string; name_ar: string | null; city: string | null;
  kind: 'mosque' | 'zawiya' | 'cemetery' | 'other'; lat: number; lng: number; note: string | null; sort_order: number;
}

const key = (zid: string) => `ziyara_places_${zid}`;

export function cachedPlaces(zid: string): Place[] {
  try { return JSON.parse(localStorage.getItem(key(zid)) ?? '[]') as Place[]; } catch { return []; }
}

/** Charge les lieux (réseau si possible, sinon la dernière version connue sur l'appareil). */
export async function loadPlaces(zid: string): Promise<Place[]> {
  if (typeof navigator !== 'undefined' && navigator.onLine) {
    const { data, error } = await createClient().from('ziyara_places').select('*').eq('ziyara_id', zid).order('sort_order').order('created_at');
    if (!error && data) {
      const list = data as Place[];
      try { localStorage.setItem(key(zid), JSON.stringify(list)); } catch {}
      return list;
    }
  }
  return cachedPlaces(zid);
}

export const KIND_LABEL: Record<Place['kind'], { fr: string; ar: string; Icon: LucideIcon }> = {
  mosque: { fr: 'Mosquée', ar: 'مسجد', Icon: Landmark },
  zawiya: { fr: 'Zawiya', ar: 'زاوية', Icon: Building2 },
  cemetery: { fr: 'Cimetière', ar: 'مقبرة', Icon: Flower2 },
  other: { fr: 'Lieu', ar: 'مكان', Icon: MapPin },
};

export const directionsUrl = (p: Pick<Place, 'lat' | 'lng'>) => `https://www.google.com/maps/dir/?api=1&destination=${p.lat},${p.lng}`;

/** Lit des coordonnées dans un lien Google Maps complet (pas les liens courts goo.gl / maps.app.goo.gl). */
export function parseMapsUrl(url: string): { lat: number; lng: number } | null {
  const u = decodeURIComponent(url);
  const m = u.match(/!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/) || u.match(/@(-?\d+\.\d+),(-?\d+\.\d+)/) || u.match(/maps\/place\/(-?\d+\.\d+),(-?\d+\.\d+)/) || u.match(/[?&]q=(-?\d+\.\d+),(-?\d+\.\d+)/);
  if (!m) return null;
  const lat = Number(m[1]); const lng = Number(m[2]);
  return Number.isFinite(lat) && Number.isFinite(lng) ? { lat, lng } : null;
}

export interface Bio {
  id: string; name_fr: string; name_ar: string | null; subtitle_fr: string | null; body_fr: string; body_ar: string | null;
  photo_path: string | null; location: string | null; place_id: string | null; sort_order: number;
}
const bioKey = (zid: string) => `ziyara_bios_${zid}`;
export function cachedBios(zid: string): Bio[] {
  try { return JSON.parse(localStorage.getItem(bioKey(zid)) ?? '[]') as Bio[]; } catch { return []; }
}
export async function loadBios(zid: string): Promise<Bio[]> {
  if (typeof navigator !== 'undefined' && navigator.onLine) {
    const { data, error } = await createClient().from('ziyara_bios').select('*').eq('ziyara_id', zid).order('sort_order').order('created_at');
    if (!error && data) { try { localStorage.setItem(bioKey(zid), JSON.stringify(data)); } catch {} return data as Bio[]; }
  }
  return cachedBios(zid);
}
export const bioPhotoUrl = (path: string | null) => path ? createClient().storage.from('bios').getPublicUrl(path).data.publicUrl : null;
