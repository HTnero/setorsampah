/**
 * Points and service areas (PRD AREA-1, AREA-2; DESIGN 5.6). The API speaks
 * { lat, lng } for points and GeoJSON for polygons; the database stores geography.
 */
import { z } from 'zod';

export const latField = z.number().finite().min(-90).max(90);
export const lngField = z.number().finite().min(-180).max(180);

export const pointSchema = z.object({ lat: latField, lng: lngField });
export type Point = z.infer<typeof pointSchema>;

const position = z.tuple([lngField, latField]);

/** A GeoJSON polygon with one outer ring (no holes), closed, 4 to 500 positions. */
export const polygonSchema = z
  .object({
    type: z.literal('Polygon'),
    coordinates: z.array(z.array(position).min(4).max(500)).length(1),
  })
  .refine((polygon) => {
    const ring = polygon.coordinates[0] ?? [];
    const first = ring[0];
    const last = ring[ring.length - 1];
    return Boolean(first && last && first[0] === last[0] && first[1] === last[1]);
  }, 'the ring must end where it starts');
export type Polygon = z.infer<typeof polygonSchema>;

/** SQL for a point from two parameters: `$n` is the longitude, `$n+1` the latitude. */
export function pointSql(n: number): string {
  return `ST_SetSRID(ST_MakePoint($${n}, $${n + 1}), 4326)::geography`;
}

/** SQL for a polygon from a GeoJSON text parameter. */
export function polygonSql(n: number): string {
  return `ST_SetSRID(ST_GeomFromGeoJSON($${n}), 4326)::geography`;
}

/** Select-list SQL that reads a geography point column back as lat and lng. */
export function latLngSql(column: string, prefix = ''): string {
  return `ST_Y(${column}::geometry) AS ${prefix}lat, ST_X(${column}::geometry) AS ${prefix}lng`;
}
