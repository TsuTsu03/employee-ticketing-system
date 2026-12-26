import { z } from 'zod';

/** A position as the browser reports it. Accuracy is in metres and older clients do not send it. */
export const GeoSchema = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  accuracy: z.number().nonnegative().optional(),
});
export type Geo = z.infer<typeof GeoSchema>;

/** The value stored in start_geo and end_geo. Those columns are JSON, so accuracy needs no new column. */
export const toGeo = ({ lat, lng, accuracy }: Geo): Geo => ({ lat, lng, accuracy });
