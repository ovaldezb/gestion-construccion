export interface Coords {
    lat: number;
    lng: number;
}

export interface GpsFix extends Coords {
    /** Precisión reportada por el teléfono, en metros. */
    precision?: number;
}

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** Coordenadas válidas o null. */
export const parseCoords = (value: unknown): Coords | null => {
    if (!value || typeof value !== 'object') return null;
    const { lat, lng } = value as Record<string, unknown>;
    if (!isNum(lat) || !isNum(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
    return { lat, lng };
};

/** Lectura de GPS válida (con precisión opcional) o null. */
export const parseGps = (value: unknown): GpsFix | null => {
    const coords = parseCoords(value);
    if (!coords) return null;
    const precision = (value as Record<string, unknown>).precision;
    return isNum(precision) && precision >= 0 ? { ...coords, precision: Math.round(precision) } : coords;
};

/** Distancia en metros entre dos puntos (haversine). */
export const distanceMeters = (a: Coords, b: Coords): number => {
    const R = 6_371_000;
    const rad = (d: number) => (d * Math.PI) / 180;
    const dLat = rad(b.lat - a.lat);
    const dLng = rad(b.lng - a.lng);
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(h));
};

/** Radio por defecto de una obra si no se configuró (metros). */
export const DEFAULT_RADIUS_METERS = 300;
