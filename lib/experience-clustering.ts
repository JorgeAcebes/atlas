export interface ClusterableExperience {
  id?: string;
  lat: number;
  lng: number;
  icon_name?: string;
}

export interface ExperienceCluster<T extends ClusterableExperience> {
  id: string;
  lat: number;
  lng: number;
  count: number;
  records: T[];
  bounds: [[number, number], [number, number]];
}

/**
 * Zoom threshold at which isolated experience dots expand into their full icon markers.
 */
export const EXPERIENCE_ICON_REVEAL_ZOOM = 7;

/**
 * Pixel radius matching the rendered ~10px cluster dot surface (with slight tolerance).
 * Two or more experiences only collapse into a cluster dot when all of them fall
 * inside the dot surface itself.
 */
export const EXPERIENCE_DOT_RADIUS_PX = 6;

interface ProjectedRecord<T extends ClusterableExperience> {
  record: T;
  x: number;
  y: number;
}

interface InternalCluster<T extends ClusterableExperience> {
  records: T[];
  points: ProjectedRecord<T>[];
  xSum: number;
  ySum: number;
  xMean: number;
  yMean: number;
  latSum: number;
  lngSum: number;
  minLat: number;
  maxLat: number;
  minLng: number;
  maxLng: number;
}

/**
 * Returns the pixel clustering radius matching the cluster dot surface.
 * Kept exported for backwards compatibility.
 */
export function getAdaptiveClusterRadiusPx(_zoom: number): number {
  return EXPERIENCE_DOT_RADIUS_PX;
}

/**
 * Surface-containment spatial clustering in screen pixel space for WorldMap experience markers.
 * A cluster is only formed when every member fits inside `radiusPx` of the resulting centroid,
 * dissolving unconditionally when zoomed in (>= maxClusterZoom).
 */
export function clusterExperienceRecords<T extends ClusterableExperience>(
  records: T[],
  project: (lat: number, lng: number) => { x: number; y: number },
  options: {
    zoom: number;
    radiusPx?: number;
    maxClusterZoom?: number;
    keepCoLocatedAtMaxZoom?: boolean;
  }
): ExperienceCluster<T>[] {
  if (!records || records.length === 0) return [];

  const maxClusterZoom = options.maxClusterZoom ?? 13;
  const radiusPx = Math.max(1, options.radiusPx ?? getAdaptiveClusterRadiusPx(options.zoom));

  if (records.length === 1 || options.zoom >= maxClusterZoom) {
    if (records.length > 1 && options.keepCoLocatedAtMaxZoom) {
      const CO_LOCATED_DEG = 0.002;
      const groups: Array<{
        records: T[];
        latSum: number;
        lngSum: number;
        minLat: number;
        maxLat: number;
        minLng: number;
        maxLng: number;
      }> = [];

      for (const record of records) {
        const target = groups.find(
          (g) =>
            Math.abs(g.latSum / g.records.length - record.lat) <= CO_LOCATED_DEG &&
            Math.abs(g.lngSum / g.records.length - record.lng) <= CO_LOCATED_DEG
        );
        if (target) {
          target.records.push(record);
          target.latSum += record.lat;
          target.lngSum += record.lng;
          if (record.lat < target.minLat) target.minLat = record.lat;
          if (record.lat > target.maxLat) target.maxLat = record.lat;
          if (record.lng < target.minLng) target.minLng = record.lng;
          if (record.lng > target.maxLng) target.maxLng = record.lng;
        } else {
          groups.push({
            records: [record],
            latSum: record.lat,
            lngSum: record.lng,
            minLat: record.lat,
            maxLat: record.lat,
            minLng: record.lng,
            maxLng: record.lng,
          });
        }
      }

      return groups.map((g, idx) => {
        const count = g.records.length;
        if (count === 1) {
          const r = g.records[0];
          return {
            id: `exp-${r.id || idx}`,
            lat: r.lat,
            lng: r.lng,
            count: 1,
            records: g.records,
            bounds: [
              [r.lat, r.lng],
              [r.lat, r.lng],
            ],
          };
        }
        const idsSlice = g.records
          .slice(0, 3)
          .map((r, rIdx) => String(r.id || `${r.lat.toFixed(2)}_${r.lng.toFixed(2)}_${rIdx}`))
          .sort()
          .join("_");
        return {
          id: `cluster-${idsSlice}-${count}`,
          lat: g.latSum / count,
          lng: g.lngSum / count,
          count,
          records: g.records,
          bounds: [
            [g.minLat, g.minLng],
            [g.maxLat, g.maxLng],
          ],
        };
      });
    }

    return records.map((r, idx) => ({
      id: `exp-${r.id || idx}`,
      lat: r.lat,
      lng: r.lng,
      count: 1,
      records: [r],
      bounds: [
        [r.lat, r.lng],
        [r.lat, r.lng],
      ],
    }));
  }

  const radiusSq = radiusPx * radiusPx;
  const cellSize = Math.max(1, radiusPx);
  const grid = new Map<string, InternalCluster<T>[]>();
  const clusters: InternalCluster<T>[] = [];

  for (const record of records) {
    const pt = project(record.lat, record.lng);
    const cellX = Math.floor(pt.x / cellSize);
    const cellY = Math.floor(pt.y / cellSize);

    let bestCluster: InternalCluster<T> | null = null;
    let bestDistSq = radiusSq;

    for (let dx = -2; dx <= 2; dx++) {
      for (let dy = -2; dy <= 2; dy++) {
        const bucket = grid.get(`${cellX + dx}:${cellY + dy}`);
        if (!bucket) continue;
        for (const candidate of bucket) {
          const n = candidate.records.length + 1;
          const nextXMean = (candidate.xSum + pt.x) / n;
          const nextYMean = (candidate.ySum + pt.y) / n;
          const newDx = pt.x - nextXMean;
          const newDy = pt.y - nextYMean;
          const newDistSq = newDx * newDx + newDy * newDy;
          if (newDistSq > radiusSq || newDistSq > bestDistSq) continue;

          // Require every existing member to stay inside the dot surface around the new centroid
          let allContained = true;
          for (const member of candidate.points) {
            const mdx = member.x - nextXMean;
            const mdy = member.y - nextYMean;
            if (mdx * mdx + mdy * mdy > radiusSq) {
              allContained = false;
              break;
            }
          }
          if (allContained) {
            bestDistSq = newDistSq;
            bestCluster = candidate;
          }
        }
      }
    }

    if (bestCluster) {
      bestCluster.records.push(record);
      bestCluster.points.push({ record, x: pt.x, y: pt.y });
      const n = bestCluster.records.length;
      bestCluster.xSum += pt.x;
      bestCluster.ySum += pt.y;
      bestCluster.xMean = bestCluster.xSum / n;
      bestCluster.yMean = bestCluster.ySum / n;
      bestCluster.latSum += record.lat;
      bestCluster.lngSum += record.lng;
      if (record.lat < bestCluster.minLat) bestCluster.minLat = record.lat;
      if (record.lat > bestCluster.maxLat) bestCluster.maxLat = record.lat;
      if (record.lng < bestCluster.minLng) bestCluster.minLng = record.lng;
      if (record.lng > bestCluster.maxLng) bestCluster.maxLng = record.lng;
    } else {
      const created: InternalCluster<T> = {
        records: [record],
        points: [{ record, x: pt.x, y: pt.y }],
        xSum: pt.x,
        ySum: pt.y,
        xMean: pt.x,
        yMean: pt.y,
        latSum: record.lat,
        lngSum: record.lng,
        minLat: record.lat,
        maxLat: record.lat,
        minLng: record.lng,
        maxLng: record.lng,
      };
      clusters.push(created);
      const cellKey = `${cellX}:${cellY}`;
      const bucket = grid.get(cellKey);
      if (bucket) {
        bucket.push(created);
      } else {
        grid.set(cellKey, [created]);
      }
    }
  }

  return clusters.map((cluster, idx) => {
    const count = cluster.records.length;
    if (count === 1) {
      const r = cluster.records[0];
      return {
        id: `exp-${r.id || idx}`,
        lat: r.lat,
        lng: r.lng,
        count: 1,
        records: cluster.records,
        bounds: [
          [r.lat, r.lng],
          [r.lat, r.lng],
        ],
      };
    }

    const idsSlice = cluster.records
      .slice(0, 3)
      .map((r, rIdx) => String(r.id || `${r.lat.toFixed(2)}_${r.lng.toFixed(2)}_${rIdx}`))
      .sort()
      .join("_");

    return {
      id: `cluster-${idsSlice}-${count}`,
      lat: cluster.latSum / count,
      lng: cluster.lngSum / count,
      count,
      records: cluster.records,
      bounds: [
        [cluster.minLat, cluster.minLng],
        [cluster.maxLat, cluster.maxLng],
      ],
    };
  });
}
