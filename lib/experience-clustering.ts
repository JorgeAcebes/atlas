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

interface InternalCluster<T extends ClusterableExperience> {
  records: T[];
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
 * Spatial grid clustering in screen pixel space for WorldMap experience markers.
 * Keeps clustering O(n) while dissolving clusters smoothly when zoomed in (>= maxClusterZoom).
 */
export function clusterExperienceRecords<T extends ClusterableExperience>(
  records: T[],
  project: (lat: number, lng: number) => { x: number; y: number },
  options: { zoom: number; radiusPx?: number; maxClusterZoom?: number }
): ExperienceCluster<T>[] {
  if (!records || records.length === 0) return [];

  const maxClusterZoom = options.maxClusterZoom ?? 13;
  const radiusPx = Math.max(12, options.radiusPx ?? 44);

  if (records.length === 1 || options.zoom >= maxClusterZoom) {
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
  const grid = new Map<string, InternalCluster<T>[]>();
  const clusters: InternalCluster<T>[] = [];

  for (const record of records) {
    const pt = project(record.lat, record.lng);
    const cellX = Math.floor(pt.x / radiusPx);
    const cellY = Math.floor(pt.y / radiusPx);

    let bestCluster: InternalCluster<T> | null = null;
    let bestDistSq = radiusSq;

    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        const bucket = grid.get(`${cellX + dx}:${cellY + dy}`);
        if (!bucket) continue;
        for (const candidate of bucket) {
          const distX = pt.x - candidate.xMean;
          const distY = pt.y - candidate.yMean;
          const dSq = distX * distX + distY * distY;
          if (dSq <= bestDistSq) {
            bestDistSq = dSq;
            bestCluster = candidate;
          }
        }
      }
    }

    if (bestCluster) {
      bestCluster.records.push(record);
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
