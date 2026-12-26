import 'server-only';

/** Area name for a point, or null. A slow or missing answer must never block a clock-in. */
export async function reverseGeocode(lat: number, lng: number): Promise<string | null> {
  // Three decimals is about 100 m: enough to name the area without sending
  // OpenStreetMap the exact spot, and nearby punches share a cached answer.
  const query = new URLSearchParams({
    format: 'jsonv2',
    addressdetails: '1',
    lat: lat.toFixed(3),
    lon: lng.toFixed(3),
  });
  try {
    const res = await fetch(`https://nominatim.openstreetmap.org/reverse?${query}`, {
      headers: { 'User-Agent': 'ShiftDesk/1.0' },
      next: { revalidate: 86400 },
      signal: AbortSignal.timeout(3000),
    });
    if (!res.ok) return null;
    const a = (await res.json()).address ?? {};
    // A barangay is usually filed as a suburb, neighbourhood, quarter or village.
    const area = a.suburb || a.neighbourhood || a.quarter || a.village || a.barangay;
    const city = a.city || a.town || a.municipality || a.county;
    return [area, city, a.state, a.country].filter(Boolean).join(', ') || null;
  } catch {
    return null;
  }
}
