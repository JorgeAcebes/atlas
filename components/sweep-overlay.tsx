import { useEffect } from "react";
import * as L from "leaflet";
import { useMap } from "react-leaflet";

type Props = {
  searchedId: string | null;
  layerRefs: React.MutableRefObject<Map<string, L.Layer>>;
};

export function SweepOverlay({ searchedId, layerRefs }: Props) {
  const map = useMap();

  useEffect(() => {
    if (!searchedId) return;

    const layer = layerRefs.current.get(searchedId);
    if (!layer) return;

    const feature = (layer as L.GeoJSON & { feature?: GeoJSON.Feature }).feature;
    if (!feature) return;

    let cancelled = false;
    let cleanupTimer: ReturnType<typeof setTimeout> | null = null;
    let svgRenderer: L.SVG | null = L.svg();
    let overlayLayer: L.GeoJSON | null = L.geoJSON(feature, {
      renderer: svgRenderer,
      interactive: false,
      style: {
        fillOpacity: 0,
        opacity: 0,
        stroke: false,
        color: "transparent",
        weight: 0,
      },
    } as L.GeoJSONOptions);
    let gradEl: SVGLinearGradientElement | null = null;

    overlayLayer.addTo(map);

    const cleanupLayers = () => {
      if (gradEl?.parentNode) {
        gradEl.parentNode.removeChild(gradEl);
        gradEl = null;
      }
      if (overlayLayer) {
        overlayLayer.remove();
        overlayLayer = null;
      }
      if (svgRenderer) {
        svgRenderer.remove();
        svgRenderer = null;
      }
    };

    const frameId = requestAnimationFrame(() => {
      if (cancelled || !svgRenderer || !overlayLayer) return;

      const svg = (svgRenderer as unknown as { _container?: SVGElement })._container;
      if (!svg) return;

      const ns = "http://www.w3.org/2000/svg";
      let defs = svg.querySelector("defs");
      if (!defs) {
        defs = document.createElementNS(ns, "defs");
        svg.prepend(defs);
      }

      const grad = document.createElementNS(ns, "linearGradient");
      grad.setAttribute("id", `sweep-${searchedId}-${Date.now()}`);
      grad.setAttribute("x1", "-32%");
      grad.setAttribute("y1", "0%");
      grad.setAttribute("x2", "18%");
      grad.setAttribute("y2", "0%");
      grad.setAttribute("gradientUnits", "objectBoundingBox");

      const stops: Array<[string, string]> = [
        ["0%", "0"],
        ["50%", "1"],
        ["100%", "0"],
      ];

      for (const [offset, opacity] of stops) {
        const stop = document.createElementNS(ns, "stop");
        stop.setAttribute("offset", offset);
        stop.setAttribute("stop-color", "#fff");
        stop.setAttribute("stop-opacity", opacity);
        grad.appendChild(stop);
      }

      const anim1 = document.createElementNS(ns, "animate");
      anim1.setAttribute("attributeName", "x1");
      anim1.setAttribute("from", "-32%");
      anim1.setAttribute("to", "100%");
      anim1.setAttribute("dur", "0.85s");
      anim1.setAttribute("begin", "indefinite");
      anim1.setAttribute("fill", "freeze");

      const anim2 = document.createElementNS(ns, "animate");
      anim2.setAttribute("attributeName", "x2");
      anim2.setAttribute("from", "18%");
      anim2.setAttribute("to", "150%");
      anim2.setAttribute("dur", "0.85s");
      anim2.setAttribute("begin", "indefinite");
      anim2.setAttribute("fill", "freeze");

      grad.appendChild(anim1);
      grad.appendChild(anim2);
      defs.appendChild(grad);
      gradEl = grad;

      overlayLayer.eachLayer((l) => {
        const path = (l as unknown as { _path?: SVGPathElement })._path;
        if (path) {
          path.setAttribute("fill", `url(#${grad.id})`);
          path.setAttribute("fill-opacity", "1");
          path.setAttribute("stroke", "#fff");
          path.setAttribute("stroke-width", "0");
          path.setAttribute("stroke-opacity", "0");
          path.setAttribute("vector-effect", "non-scaling-stroke");
          path.classList.add("map-search-scan-overlay");
        }
      });

      svg.getBoundingClientRect();
      (anim1 as unknown as SVGAnimationElement).beginElement?.();
      (anim2 as unknown as SVGAnimationElement).beginElement?.();

      cleanupTimer = setTimeout(() => {
        if (!cancelled) cleanupLayers();
      }, 920);
    });

    return () => {
      cancelled = true;
      cancelAnimationFrame(frameId);
      if (cleanupTimer) clearTimeout(cleanupTimer);
      cleanupLayers();
    };
  }, [searchedId, layerRefs, map]);

  return null;
}
