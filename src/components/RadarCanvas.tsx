import React, { useEffect, useRef, useState } from 'react';
import {
  Aircraft,
  AirportData,
  BaseMapStyle,
  LayerVisibility,
  RoutingGraph,
  XYPoint,
} from '../types/atc';
import { CrossCountryPlan, PatternWaypoint, PilotAircraft } from '../types/pilot';
import { getFaaAirportDiagramUrl, getRunwayEndPosition } from '../data/faaAirports';
import { distXY, geoToXY, headingToUnitXY, nmToMeters, xyToGeo } from '../utils/geo';
import { Compass, Crosshair, ExternalLink, FileText, Map as MapIcon, Minus, Plus, X } from 'lucide-react';

// Official FAA AIS ArcGIS MapServer Tile URLs + Esri Satellite
const TILE_URLS: Record<Exclude<BaseMapStyle, 'DARK_RADAR'>, (z: number, y: number, x: number) => string> = {
  FAA_TAC: (z, y, x) =>
    `https://tiles.arcgis.com/tiles/ssFJjBXIUyZDrSYZ/arcgis/rest/services/VFR_Terminal/MapServer/tile/${z}/${y}/${x}`,
  FAA_SECTIONAL: (z, y, x) =>
    `https://tiles.arcgis.com/tiles/ssFJjBXIUyZDrSYZ/arcgis/rest/services/VFR_Sectional/MapServer/tile/${z}/${y}/${x}`,
  SATELLITE: (z, y, x) =>
    `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${y}/${x}`,
};

function lonToTileX(lon: number, z: number): number {
  return Math.floor(((lon + 180) / 360) * Math.pow(2, z));
}

function latToTileY(lat: number, z: number): number {
  const rad = (lat * Math.PI) / 180;
  return Math.floor(
    ((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * Math.pow(2, z)
  );
}

function tileXToLon(tx: number, z: number): number {
  return (tx / Math.pow(2, z)) * 360 - 180;
}

function tileYToLat(ty: number, z: number): number {
  const n = Math.PI - (2 * Math.PI * ty) / Math.pow(2, z);
  return (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
}

// Shared tile cache across renders
const tileCache = new Map<string, HTMLImageElement>();

interface RadarCanvasProps {
  airport: AirportData;
  graph: RoutingGraph;
  aircraft: Aircraft[];
  selectedCallsign: string | null;
  onSelectAircraft: (callsign: string | null) => void;
  layers: LayerVisibility;
  pilot?: PilotAircraft | null;
  patternWaypoints?: PatternWaypoint[];
  showPatternGuide?: boolean;
  flightPlan?: CrossCountryPlan | null;
}

export const RadarCanvas: React.FC<RadarCanvasProps> = ({
  airport,
  graph,
  aircraft,
  selectedCallsign,
  onSelectAircraft,
  layers,
  pilot,
  patternWaypoints,
  showPatternGuide = true,
  flightPlan,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  // Camera state: pan in world meters, zoom in pixels per meter
  const [camera, setCamera] = useState({ panX: 0, panY: 0, scale: 0.22 });
  const [baseMap, setBaseMap] = useState<BaseMapStyle>('FAA_TAC');
  const [mapOpacity, setMapOpacity] = useState(0.75);
  const [showFaaDiagram, setShowFaaDiagram] = useState(false);
  const [diagramOpacity, setDiagramOpacity] = useState(0.92);
  const [, setTileTick] = useState(0);

  const faaDiagramInfo = getFaaAirportDiagramUrl(airport.icao, airport.faaDiagramFile);
  const dragRef = useRef<{ active: boolean; startX: number; startY: number; panX: number; panY: number; moved: boolean }>({
    active: false,
    startX: 0,
    startY: 0,
    panX: 0,
    panY: 0,
    moved: false,
  });

  // Auto-follow pilot plane smoothly during cross-country enroute flight
  const [followPilot, setFollowPilot] = useState(false);
  useEffect(() => {
    if (
      pilot &&
      (followPilot ||
        pilot.stage === 'DEPARTURE_HANDOFF' ||
        pilot.stage === 'ENROUTE_CRUISE' ||
        pilot.stage === 'DEST_APPROACH_HANDOFF')
    ) {
      setCamera((prev) => ({
        ...prev,
        panX: pilot.x,
        panY: pilot.y,
        scale:
          pilot.stage === 'ENROUTE_CRUISE'
            ? Math.min(prev.scale, 0.085)
            : prev.scale,
      }));
    }
  }, [followPilot, pilot?.x, pilot?.y, pilot?.stage]);

  // Reset camera when airport changes
  useEffect(() => {
    const primaryLen = airport.runways[0]?.lengthMeters ?? 2865;
    const containerW = containerRef.current?.clientWidth ?? 1000;
    const fitScale = Math.max(0.14, Math.min(0.28, (containerW * 0.56) / primaryLen));
    setCamera({ panX: 0, panY: -220, scale: fitScale });
  }, [airport.icao]);

  const worldToScreen = (pt: XYPoint, w: number, h: number) => ({
    sx: w / 2 + (pt.x - camera.panX) * camera.scale,
    sy: h / 2 - (pt.y - camera.panY) * camera.scale,
  });

  const screenToWorld = (sx: number, sy: number, w: number, h: number): XYPoint => ({
    x: (sx - w / 2) / camera.scale + camera.panX,
    y: -(sy - h / 2) / camera.scale + camera.panY,
  });

  // Render loop
  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    const dpr = window.devicePixelRatio || 1;
    const w = container.clientWidth;
    const h = container.clientHeight;
    if (canvas.width !== Math.floor(w * dpr) || canvas.height !== Math.floor(h * dpr)) {
      canvas.width = Math.floor(w * dpr);
      canvas.height = Math.floor(h * dpr);
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.save();
    ctx.scale(dpr, dpr);

    // 1. Tactical Dark Radar Background
    ctx.fillStyle = '#060a10';
    ctx.fillRect(0, 0, w, h);

    // 1B. Official FAA VFR Chart / Satellite Map Tile Overlay (Web Mercator)
    if (baseMap !== 'DARK_RADAR') {
      const topLeftWorld = screenToWorld(0, 0, w, h);
      const botRightWorld = screenToWorld(w, h, w, h);
      const nwGeo = xyToGeo(topLeftWorld, airport.center);
      const seGeo = xyToGeo(botRightWorld, airport.center);

      const cosLat = Math.cos((airport.center.lat * Math.PI) / 180);
      const idealZ = Math.round(Math.log2(156543.03392 * cosLat * camera.scale));
      const maxZ = baseMap === 'SATELLITE' ? 17 : baseMap === 'FAA_TAC' ? 12 : 11;
      const minZ = baseMap === 'FAA_SECTIONAL' ? 7 : 8;
      const z = Math.max(minZ, Math.min(maxZ, idealZ));

      const minTx = lonToTileX(nwGeo.lon, z);
      const maxTx = lonToTileX(seGeo.lon, z);
      const minTy = latToTileY(nwGeo.lat, z);
      const maxTy = latToTileY(seGeo.lat, z);

      ctx.save();
      ctx.globalAlpha = mapOpacity;

      // Guard against huge tile counts when zoomed way out
      if ((maxTx - minTx + 1) * (maxTy - minTy + 1) <= 64) {
        for (let tx = minTx; tx <= maxTx; tx++) {
          for (let ty = minTy; ty <= maxTy; ty++) {
            const key = `${baseMap}_${z}_${ty}_${tx}`;
            let img = tileCache.get(key);
            if (!img) {
              img = new Image();
              img.crossOrigin = 'anonymous';
              img.onload = () => setTileTick((t) => t + 1);
              img.onerror = () => {
                // If FAA TAC tile isn't available outside Class B, fall back to FAA Sectional!
                if (baseMap === 'FAA_TAC' && img && !img.dataset.fallback) {
                  img.dataset.fallback = '1';
                  img.src = TILE_URLS.FAA_SECTIONAL(Math.min(11, z), ty, tx);
                }
              };
              img.src = TILE_URLS[baseMap](z, ty, tx);
              tileCache.set(key, img);
            }

            if (img.complete && img.naturalWidth > 0) {
              const tileNW = geoToXY(
                { lat: tileYToLat(ty, z), lon: tileXToLon(tx, z) },
                airport.center
              );
              const tileSE = geoToXY(
                { lat: tileYToLat(ty + 1, z), lon: tileXToLon(tx + 1, z) },
                airport.center
              );
              const s1 = worldToScreen(tileNW, w, h);
              const s2 = worldToScreen(tileSE, w, h);
              ctx.drawImage(img, s1.sx, s1.sy, s2.sx - s1.sx + 0.75, s2.sy - s1.sy + 0.75);
            }
          }
        }
      }
      ctx.restore();

      // Slight dark vignette over bright VFR charts so aircraft & taxiways stay super crisp
      ctx.fillStyle = 'rgba(6, 10, 16, 0.24)';
      ctx.fillRect(0, 0, w, h);
    }

    // Subtle coordinate grid
    const gridSpacingM = 500;
    const gridPx = gridSpacingM * camera.scale;
    if (gridPx > 28) {
      ctx.strokeStyle = 'rgba(30, 58, 95, 0.22)';
      ctx.lineWidth = 1;
      const topLeft = screenToWorld(0, 0, w, h);
      const botRight = screenToWorld(w, h, w, h);
      const startX = Math.floor(topLeft.x / gridSpacingM) * gridSpacingM;
      const endX = Math.ceil(botRight.x / gridSpacingM) * gridSpacingM;
      const startY = Math.floor(botRight.y / gridSpacingM) * gridSpacingM;
      const endY = Math.ceil(topLeft.y / gridSpacingM) * gridSpacingM;

      ctx.beginPath();
      for (let gx = startX; gx <= endX; gx += gridSpacingM) {
        const { sx } = worldToScreen({ x: gx, y: 0 }, w, h);
        ctx.moveTo(sx, 0);
        ctx.lineTo(sx, h);
      }
      for (let gy = startY; gy <= endY; gy += gridSpacingM) {
        const { sy } = worldToScreen({ x: 0, y: gy }, w, h);
        ctx.moveTo(0, sy);
        ctx.lineTo(w, sy);
      }
      ctx.stroke();
    }

    // 2. Radar Range Rings (0.5, 1, 2, 3 NM)
    if (layers.radarRings) {
      const originScreen = worldToScreen({ x: 0, y: 0 }, w, h);
      for (const nm of [0.5, 1, 2, 3]) {
        const rPx = nmToMeters(nm) * camera.scale;
        ctx.beginPath();
        ctx.arc(originScreen.sx, originScreen.sy, rPx, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(16, 185, 129, 0.14)';
        ctx.lineWidth = 1;
        ctx.setLineDash([4, 6]);
        ctx.stroke();
        ctx.setLineDash([]);

        ctx.fillStyle = 'rgba(16, 185, 129, 0.42)';
        ctx.font = '10px "JetBrains Mono", monospace';
        ctx.fillText(`${nm} NM`, originScreen.sx + 4, originScreen.sy - rPx + 12);
      }
    }

    // 3. Extended Final Approach Centerline for Active Runway
    const activeRwy = getRunwayEndPosition(airport, airport.activeRunway);
    const backVec = headingToUnitXY((activeRwy.end.headingDeg + 180) % 360);
    const extStart = worldToScreen(activeRwy.startXY, w, h);
    const extEnd = worldToScreen(
      {
        x: activeRwy.startXY.x + backVec.x * nmToMeters(3.5),
        y: activeRwy.startXY.y + backVec.y * nmToMeters(3.5),
      },
      w,
      h
    );
    ctx.beginPath();
    ctx.moveTo(extStart.sx, extStart.sy);
    ctx.lineTo(extEnd.sx, extEnd.sy);
    ctx.strokeStyle = 'rgba(16, 185, 129, 0.28)';
    ctx.lineWidth = 1.25;
    ctx.setLineDash([8, 8]);
    ctx.stroke();
    ctx.setLineDash([]);

    // 4. Aprons
    if (layers.aprons) {
      for (const apron of airport.aprons) {
        if (apron.polygon.length < 3) continue;
        ctx.beginPath();
        apron.polygon.forEach((pt, idx) => {
          const s = worldToScreen(geoToXY(pt, airport.center), w, h);
          if (idx === 0) ctx.moveTo(s.sx, s.sy);
          else ctx.lineTo(s.sx, s.sy);
        });
        ctx.closePath();
        ctx.fillStyle = 'rgba(30, 41, 59, 0.58)';
        ctx.fill();
        ctx.strokeStyle = 'rgba(100, 116, 139, 0.45)';
        ctx.lineWidth = 1;
        ctx.setLineDash([4, 4]);
        ctx.stroke();
        ctx.setLineDash([]);

        if (layers.labels && camera.scale > 0.16) {
          let cx = 0;
          let cy = 0;
          for (const pt of apron.polygon) {
            const xy = geoToXY(pt, airport.center);
            cx += xy.x;
            cy += xy.y;
          }
          const cScreen = worldToScreen(
            { x: cx / apron.polygon.length, y: cy / apron.polygon.length },
            w,
            h
          );
          ctx.fillStyle = 'rgba(148, 163, 184, 0.55)';
          ctx.font = '600 10px "Inter", sans-serif';
          ctx.textAlign = 'center';
          ctx.fillText(apron.name.toUpperCase(), cScreen.sx, cScreen.sy);
        }
      }
    }

    // 5. Taxiways (Pavement + Yellow Centerlines + Non-overlapping Badges)
    if (layers.taxiways) {
      // First draw any FAA polygon overlays
      for (const twy of airport.taxiways) {
        if (twy.polygon && twy.polygon.length >= 3) {
          ctx.beginPath();
          twy.polygon.forEach((pt, idx) => {
            const s = worldToScreen(geoToXY(pt, airport.center), w, h);
            if (idx === 0) ctx.moveTo(s.sx, s.sy);
            else ctx.lineTo(s.sx, s.sy);
          });
          ctx.closePath();
          ctx.fillStyle = 'rgba(30, 41, 59, 0.72)';
          ctx.fill();
          ctx.strokeStyle = 'rgba(51, 65, 85, 0.6)';
          ctx.lineWidth = 1;
          ctx.stroke();
        }
      }

      // Draw centerline pavement strokes
      for (const twy of airport.taxiways) {
        if (!twy.centerline || twy.centerline.length < 2) continue;
        ctx.beginPath();
        twy.centerline.forEach((pt, idx) => {
          const s = worldToScreen(geoToXY(pt, airport.center), w, h);
          if (idx === 0) ctx.moveTo(s.sx, s.sy);
          else ctx.lineTo(s.sx, s.sy);
        });
        ctx.strokeStyle = '#182232';
        ctx.lineWidth = Math.max(5, twy.widthMeters * camera.scale);
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.stroke();

        // Crisp FAA yellow taxiway centerline
        ctx.beginPath();
        twy.centerline.forEach((pt, idx) => {
          const s = worldToScreen(geoToXY(pt, airport.center), w, h);
          if (idx === 0) ctx.moveTo(s.sx, s.sy);
          else ctx.lineTo(s.sx, s.sy);
        });
        ctx.strokeStyle = twy.id.startsWith('LEAD_')
          ? 'rgba(250, 204, 21, 0.35)'
          : 'rgba(250, 204, 21, 0.78)';
        ctx.lineWidth = Math.max(1.2, 1.8 * Math.min(1.4, camera.scale * 3));
        ctx.stroke();
      }
    }

    // 6. Live FAA AM_Runway Polygons (exact FAA GIS footprint when available)
    if (airport.liveRunwayPolygons && airport.liveRunwayPolygons.length > 0) {
      for (const poly of airport.liveRunwayPolygons) {
        ctx.beginPath();
        poly.forEach((pt, idx) => {
          const s = worldToScreen(geoToXY(pt, airport.center), w, h);
          if (idx === 0) ctx.moveTo(s.sx, s.sy);
          else ctx.lineTo(s.sx, s.sy);
        });
        ctx.closePath();
        ctx.fillStyle = 'rgba(15, 23, 42, 0.78)';
        ctx.fill();
        ctx.strokeStyle = 'rgba(226, 232, 240, 0.55)';
        ctx.lineWidth = 1;
        ctx.stroke();
      }
    }

    // 6B. Runways (Asphalt + Threshold Piano Keys + Aiming Bars + Centerline + Numbers)
    for (const rwy of airport.runways) {
      const p1 = geoToXY(rwy.centerline[0], airport.center);
      const p2 = geoToXY(rwy.centerline[1], airport.center);
      const s1 = worldToScreen(p1, w, h);
      const s2 = worldToScreen(p2, w, h);
      const dx = s2.sx - s1.sx;
      const dy = s2.sy - s1.sy;
      const lenPx = Math.hypot(dx, dy);
      const angle = Math.atan2(dy, dx);
      const widthPx = Math.max(14, rwy.widthMeters * camera.scale);

      ctx.save();
      ctx.translate(s1.sx, s1.sy);
      ctx.rotate(angle);

      // Runway asphalt slab
      ctx.fillStyle = '#0f172a';
      ctx.fillRect(0, -widthPx / 2, lenPx, widthPx);

      // Runway edge lines
      ctx.strokeStyle = 'rgba(241, 245, 249, 0.82)';
      ctx.lineWidth = 1.4;
      ctx.strokeRect(0, -widthPx / 2, lenPx, widthPx);

      // Dashed white runway centerline
      ctx.beginPath();
      ctx.moveTo(widthPx * 1.4, 0);
      ctx.lineTo(lenPx - widthPx * 1.4, 0);
      ctx.strokeStyle = 'rgba(248, 250, 252, 0.72)';
      ctx.lineWidth = Math.max(1, widthPx * 0.06);
      ctx.setLineDash([Math.max(8, widthPx * 0.55), Math.max(6, widthPx * 0.45)]);
      ctx.stroke();
      ctx.setLineDash([]);

      // Threshold piano-key markings at both ends
      const keyLen = Math.max(6, widthPx * 0.48);
      const numKeys = 6;
      const keyStep = (widthPx * 0.76) / numKeys;
      ctx.fillStyle = 'rgba(248, 250, 252, 0.88)';
      for (let i = 0; i < numKeys; i++) {
        const ky = -widthPx * 0.38 + i * keyStep + keyStep * 0.2;
        const kh = keyStep * 0.55;
        ctx.fillRect(4, ky, keyLen, kh);
        ctx.fillRect(lenPx - keyLen - 4, ky, keyLen, kh);
      }

      // Aiming point bars
      if (lenPx > 140) {
        const aimOffset = Math.min(lenPx * 0.16, widthPx * 2.6);
        const aimLen = Math.max(8, widthPx * 0.6);
        const aimW = Math.max(2, widthPx * 0.12);
        ctx.fillStyle = 'rgba(248, 250, 252, 0.75)';
        ctx.fillRect(aimOffset, -widthPx * 0.28, aimLen, aimW);
        ctx.fillRect(aimOffset, widthPx * 0.28 - aimW, aimLen, aimW);
        ctx.fillRect(lenPx - aimOffset - aimLen, -widthPx * 0.28, aimLen, aimW);
        ctx.fillRect(lenPx - aimOffset - aimLen, widthPx * 0.28 - aimW, aimLen, aimW);
      }

      // Runway designator numbers at both ends
      const fontSize = Math.max(10, Math.min(16, widthPx * 0.58));
      ctx.font = `700 ${fontSize}px "JetBrains Mono", monospace`;
      ctx.fillStyle = '#f8fafc';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';

      // End 1 label
      ctx.save();
      ctx.translate(keyLen + fontSize * 0.95, 0);
      ctx.rotate(Math.PI / 2);
      ctx.fillText(rwy.end1.designator, 0, 0);
      ctx.restore();

      // End 2 label
      ctx.save();
      ctx.translate(lenPx - keyLen - fontSize * 0.95, 0);
      ctx.rotate(-Math.PI / 2);
      ctx.fillText(rwy.end2.designator, 0, 0);
      ctx.restore();

      ctx.restore();
    }

    // 7. FAA Hold-Short Bars (Double-solid + double-dashed yellow markings)
    if (layers.holdShort) {
      for (const hs of airport.holdShortLines) {
        const s = worldToScreen(geoToXY(hs.position, airport.center), w, h);
        const barLen = Math.max(10, 26 * camera.scale);
        const rad = ((hs.headingDeg - 90) * Math.PI) / 180;
        ctx.save();
        ctx.translate(s.sx, s.sy);
        ctx.rotate(rad);

        ctx.strokeStyle = '#facc15';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(-barLen / 2, -1.5);
        ctx.lineTo(barLen / 2, -1.5);
        ctx.stroke();

        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ctx.moveTo(-barLen / 2, 2);
        ctx.lineTo(barLen / 2, 2);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.restore();
      }
    }

    // 8. FAA Runway Safety Hot Spots (HS 1, HS 2)
    if (layers.hotspots) {
      for (const hs of airport.hotspots) {
        if (hs.polygon.length < 3) continue;
        ctx.beginPath();
        hs.polygon.forEach((pt, idx) => {
          const s = worldToScreen(geoToXY(pt, airport.center), w, h);
          if (idx === 0) ctx.moveTo(s.sx, s.sy);
          else ctx.lineTo(s.sx, s.sy);
        });
        ctx.closePath();
        ctx.fillStyle = 'rgba(239, 68, 68, 0.16)';
        ctx.fill();
        ctx.strokeStyle = 'rgba(248, 113, 113, 0.85)';
        ctx.lineWidth = 1.6;
        ctx.setLineDash([5, 4]);
        ctx.stroke();
        ctx.setLineDash([]);

        const c = worldToScreen(geoToXY(hs.center, airport.center), w, h);
        ctx.fillStyle = 'rgba(127, 29, 29, 0.92)';
        ctx.strokeStyle = '#f87171';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.roundRect(c.sx - 18, c.sy - 9, 36, 18, 4);
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = '#fecaca';
        ctx.font = '700 10px "JetBrains Mono", monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(hs.id, c.sx, c.sy);
      }
    }

    // 9. Taxiway Labels (Positioned cleanly along segments without overlap)
    if (layers.labels && layers.taxiways && camera.scale > 0.15) {
      const placedLabels: { x: number; y: number }[] = [];
      for (const twy of airport.taxiways) {
        if (!twy.name || twy.id.startsWith('LEAD_') || twy.centerline.length < 2) continue;
        const midIdx = Math.floor(twy.centerline.length / 2);
        const a = geoToXY(twy.centerline[Math.max(0, midIdx - 1)], airport.center);
        const b = geoToXY(twy.centerline[midIdx], airport.center);
        const midXY = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
        const s = worldToScreen(midXY, w, h);

        // Skip if too close to an already placed label
        if (placedLabels.some((p) => Math.hypot(p.x - s.sx, p.y - s.sy) < 24)) continue;
        placedLabels.push({ x: s.sx, y: s.sy });

        const labelW = Math.max(16, twy.name.length * 7 + 8);
        ctx.fillStyle = 'rgba(15, 23, 42, 0.92)';
        ctx.strokeStyle = '#eab308';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.roundRect(s.sx - labelW / 2, s.sy - 8, labelW, 16, 3);
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = '#fde047';
        ctx.font = '700 10px "JetBrains Mono", monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(twy.name, s.sx, s.sy);
      }
    }

    // 10. Gates
    if (layers.labels && camera.scale > 0.18) {
      for (const gate of airport.gates) {
        const s = worldToScreen(geoToXY(gate.position, airport.center), w, h);
        ctx.fillStyle = 'rgba(56, 189, 248, 0.35)';
        ctx.beginPath();
        ctx.arc(s.sx, s.sy, 3.5, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = 'rgba(148, 163, 184, 0.85)';
        ctx.font = '600 9px "JetBrains Mono", monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        ctx.fillText(gate.name, s.sx, s.sy + 5);
      }
    }

    // 11. Optional Routing Graph Debug Overlay
    if (layers.routingGraph) {
      // Draw edges
      for (const [fromId, edgeList] of graph.edges.entries()) {
        const fromNode = graph.nodes.get(fromId);
        if (!fromNode) continue;
        const sA = worldToScreen(fromNode, w, h);
        for (const edge of edgeList) {
          const toNode = graph.nodes.get(edge.to);
          if (!toNode) continue;
          const sB = worldToScreen(toNode, w, h);
          ctx.beginPath();
          ctx.moveTo(sA.sx, sA.sy);
          ctx.lineTo(sB.sx, sB.sy);
          ctx.strokeStyle = edge.isRunway
            ? 'rgba(244, 63, 94, 0.55)'
            : 'rgba(34, 211, 238, 0.45)';
          ctx.lineWidth = 1.5;
          ctx.stroke();
        }
      }
      // Draw nodes
      for (const node of graph.nodes.values()) {
        const s = worldToScreen(node, w, h);
        ctx.beginPath();
        ctx.arc(s.sx, s.sy, 4, 0, Math.PI * 2);
        ctx.fillStyle =
          node.type === 'hold_short'
            ? '#facc15'
            : node.type === 'gate'
            ? '#34d399'
            : node.type === 'runway_entry'
            ? '#fb7185'
            : '#38bdf8';
        ctx.fill();
      }
    }

    // 12. Aircraft Active Route Previews, Trails, Icons, and ATC Datablocks
    const placedDatablocks: { x: number; y: number; w: number; h: number }[] = [];
    for (const ac of aircraft) {
      const isSelected = ac.callsign === selectedCallsign;
      const sAc = worldToScreen(ac, w, h);

      // Active route path preview
      if (ac.routeNodeIds.length > 0 && ac.routeIndex < ac.routeNodeIds.length) {
        ctx.beginPath();
        ctx.moveTo(sAc.sx, sAc.sy);
        for (let i = ac.routeIndex; i < ac.routeNodeIds.length; i++) {
          const n = graph.nodes.get(ac.routeNodeIds[i]);
          if (!n) continue;
          const sn = worldToScreen(n, w, h);
          ctx.lineTo(sn.sx, sn.sy);
        }
        ctx.strokeStyle = isSelected
          ? 'rgba(34, 211, 238, 0.9)'
          : ac.role === 'ARRIVAL'
          ? 'rgba(52, 211, 153, 0.45)'
          : 'rgba(56, 189, 248, 0.45)';
        ctx.lineWidth = isSelected ? 2.5 : 1.5;
        ctx.setLineDash([6, 4]);
        ctx.stroke();
        ctx.setLineDash([]);
      }

      // Radar history trail dots
      for (let i = 0; i < ac.trail.length; i++) {
        const pt = ac.trail[i];
        const st = worldToScreen(pt, w, h);
        const alpha = ((i + 1) / ac.trail.length) * 0.45;
        ctx.fillStyle =
          ac.role === 'ARRIVAL'
            ? `rgba(52, 211, 153, ${alpha})`
            : `rgba(56, 189, 248, ${alpha})`;
        ctx.beginPath();
        ctx.arc(st.sx, st.sy, 1.8, 0, Math.PI * 2);
        ctx.fill();
      }

      // Conflict or Selection Halo
      if (ac.hasConflict) {
        ctx.beginPath();
        ctx.arc(sAc.sx, sAc.sy, 18, 0, Math.PI * 2);
        ctx.strokeStyle = '#ef4444';
        ctx.lineWidth = 2.5;
        ctx.stroke();
      } else if (isSelected) {
        ctx.beginPath();
        ctx.arc(sAc.sx, sAc.sy, 15, 0, Math.PI * 2);
        ctx.strokeStyle = '#22d3ee';
        ctx.lineWidth = 1.8;
        ctx.setLineDash([4, 3]);
        ctx.stroke();
        ctx.setLineDash([]);
      }

      // Aircraft Silhouette
      const acColor = ac.hasConflict
        ? '#f87171'
        : ac.phase === 'HOLDING_SHORT' || ac.phase === 'LINE_UP_WAIT'
        ? '#fbbf24'
        : ac.role === 'ARRIVAL'
        ? '#34d399'
        : '#38bdf8';

      ctx.save();
      ctx.translate(sAc.sx, sAc.sy);
      ctx.rotate((ac.headingDeg * Math.PI) / 180);

      const sz = ac.wakeCategory === 'HEAVY' ? 11 : ac.wakeCategory === 'LIGHT' ? 7.5 : 9.5;
      ctx.fillStyle = acColor;
      ctx.strokeStyle = '#020617';
      ctx.lineWidth = 1;
      ctx.beginPath();
      // Fuselage + swept wings + tailplane
      ctx.moveTo(0, -sz); // nose
      ctx.lineTo(sz * 0.16, -sz * 0.2);
      ctx.lineTo(sz * 0.95, sz * 0.18); // right wingtip
      ctx.lineTo(sz * 0.95, sz * 0.34);
      ctx.lineTo(sz * 0.16, sz * 0.15);
      ctx.lineTo(sz * 0.14, sz * 0.72);
      ctx.lineTo(sz * 0.45, sz * 0.92); // right tail
      ctx.lineTo(sz * 0.45, sz * 1.02);
      ctx.lineTo(0, sz * 0.88);
      ctx.lineTo(-sz * 0.45, sz * 1.02); // left tail
      ctx.lineTo(-sz * 0.45, sz * 0.92);
      ctx.lineTo(-sz * 0.14, sz * 0.72);
      ctx.lineTo(-sz * 0.16, sz * 0.15);
      ctx.lineTo(-sz * 0.95, sz * 0.34); // left wingtip
      ctx.lineTo(-sz * 0.95, sz * 0.18);
      ctx.lineTo(-sz * 0.16, -sz * 0.2);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.restore();

      // ATC Radar Datablock (with vertical collision avoidance so tags never overlap)
      const boxW = 92;
      const boxH = 30;
      let dbX = sAc.sx + 16;
      let dbY = sAc.sy - 26;
      for (let attempt = 0; attempt < 5; attempt++) {
        const collides = placedDatablocks.some(
          (b) =>
            dbX < b.x + b.w + 4 &&
            dbX + boxW + 4 > b.x &&
            dbY < b.y + b.h + 4 &&
            dbY + boxH + 4 > b.y
        );
        if (!collides) break;
        dbY += attempt % 2 === 0 ? 34 : -68;
      }
      placedDatablocks.push({ x: dbX, y: dbY, w: boxW, h: boxH });

      ctx.beginPath();
      ctx.moveTo(sAc.sx + 6, sAc.sy - 6);
      ctx.lineTo(dbX, dbY + 12);
      ctx.strokeStyle = isSelected ? 'rgba(34, 211, 238, 0.85)' : 'rgba(148, 163, 184, 0.45)';
      ctx.lineWidth = 1;
      ctx.stroke();

      ctx.fillStyle = isSelected ? 'rgba(8, 47, 73, 0.92)' : 'rgba(10, 16, 26, 0.86)';
      ctx.strokeStyle = ac.hasConflict
        ? '#ef4444'
        : isSelected
        ? '#22d3ee'
        : 'rgba(51, 65, 85, 0.85)';
      ctx.lineWidth = isSelected ? 1.5 : 1;
      ctx.beginPath();
      ctx.roundRect(dbX, dbY, boxW, boxH, 4);
      ctx.fill();
      ctx.stroke();

      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillStyle = acColor;
      ctx.font = '700 10.5px "JetBrains Mono", monospace';
      ctx.fillText(ac.callsign, dbX + 5, dbY + 3);

      ctx.fillStyle = '#cbd5e1';
      ctx.font = '500 9px "JetBrains Mono", monospace';
      const altHundreds = String(Math.round(ac.altitudeFt / 100)).padStart(3, '0');
      const line2 =
        ac.altitudeFt > airport.elevationFt + 40
          ? `${ac.aircraftType} ${altHundreds} ${Math.round(ac.speedKts)}KT`
          : `${ac.aircraftType} GND ${Math.round(ac.speedKts)}KT`;
      ctx.fillText(line2, dbX + 5, dbY + 16);
    }

    // 13. Traffic Pattern Guide Overlay (Left Traffic Pattern Legs)
    if (showPatternGuide && patternWaypoints && patternWaypoints.length > 1) {
      ctx.beginPath();
      patternWaypoints.forEach((wp, idx) => {
        const s = worldToScreen(wp, w, h);
        if (idx === 0) ctx.moveTo(s.sx, s.sy);
        else ctx.lineTo(s.sx, s.sy);
      });
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.42)';
      ctx.lineWidth = 2;
      ctx.setLineDash([8, 6]);
      ctx.stroke();
      ctx.setLineDash([]);

      for (const wp of patternWaypoints) {
        const s = worldToScreen(wp, w, h);
        ctx.beginPath();
        ctx.arc(s.sx, s.sy, 4, 0, Math.PI * 2);
        ctx.fillStyle = '#38bdf8';
        ctx.fill();

        if (wp.id !== 'THRESHOLD') {
          ctx.fillStyle = 'rgba(186, 230, 253, 0.85)';
          ctx.font = '700 9.5px "JetBrains Mono", monospace';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'bottom';
          ctx.fillText(wp.label, s.sx, s.sy - 7);
        }
      }
    }

    // 13B. Cross-Country Magenta GPS Route Line (Origin -> Destination)
    if (flightPlan) {
      const origXY = geoToXY(flightPlan.originCenter, airport.center);
      const destXY = geoToXY(flightPlan.destAirport.center, airport.center);
      const sOrig = worldToScreen(origXY, w, h);
      const sDest = worldToScreen(destXY, w, h);

      ctx.beginPath();
      ctx.moveTo(sOrig.sx, sOrig.sy);
      ctx.lineTo(sDest.sx, sDest.sy);
      ctx.strokeStyle = 'rgba(232, 121, 249, 0.85)';
      ctx.lineWidth = 3;
      ctx.setLineDash([12, 6]);
      ctx.stroke();
      ctx.setLineDash([]);

      // Destination Airport Marker Pin
      ctx.beginPath();
      ctx.arc(sDest.sx, sDest.sy, 8, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(217, 70, 239, 0.25)';
      ctx.fill();
      ctx.strokeStyle = '#e879f9';
      ctx.lineWidth = 2;
      ctx.stroke();

      ctx.fillStyle = '#f5d0fe';
      ctx.font = '700 11px "JetBrains Mono", monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'bottom';
      ctx.fillText(`DEST: ${flightPlan.destAirport.icao}`, sDest.sx, sDest.sy - 12);
    }

    // 14. Player's Pilot Aircraft (Highlighted Gold/Cyan Cessna + Flight Trail)
    if (pilot) {
      const sP = worldToScreen(pilot, w, h);

      // Active taxi route preview
      if (pilot.routeNodeIds.length > 0 && pilot.routeIndex < pilot.routeNodeIds.length) {
        ctx.beginPath();
        ctx.moveTo(sP.sx, sP.sy);
        for (let i = pilot.routeIndex; i < pilot.routeNodeIds.length; i++) {
          const n = graph.nodes.get(pilot.routeNodeIds[i]);
          if (!n) continue;
          const sn = worldToScreen(n, w, h);
          ctx.lineTo(sn.sx, sn.sy);
        }
        ctx.strokeStyle = 'rgba(250, 204, 21, 0.9)';
        ctx.lineWidth = 2.6;
        ctx.setLineDash([6, 4]);
        ctx.stroke();
        ctx.setLineDash([]);
      }

      // Flight trail
      if (pilot.trail.length > 1) {
        ctx.beginPath();
        pilot.trail.forEach((pt, idx) => {
          const st = worldToScreen(pt, w, h);
          if (idx === 0) ctx.moveTo(st.sx, st.sy);
          else ctx.lineTo(st.sx, st.sy);
        });
        ctx.strokeStyle = 'rgba(34, 211, 238, 0.65)';
        ctx.lineWidth = 2;
        ctx.stroke();
      }

      // Pulsing YOU ring
      ctx.beginPath();
      ctx.arc(sP.sx, sP.sy, 17, 0, Math.PI * 2);
      ctx.strokeStyle = '#facc15';
      ctx.lineWidth = 2.2;
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(sP.sx, sP.sy, 24, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(250, 204, 21, 0.32)';
      ctx.lineWidth = 1.5;
      ctx.setLineDash([4, 4]);
      ctx.stroke();
      ctx.setLineDash([]);

      // Cessna 172 high-wing silhouette
      ctx.save();
      ctx.translate(sP.sx, sP.sy);
      ctx.rotate((pilot.headingDeg * Math.PI) / 180);
      const sz = 11;
      ctx.fillStyle = '#fde047';
      ctx.strokeStyle = '#020617';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(0, -sz);
      ctx.lineTo(sz * 0.16, -sz * 0.35);
      ctx.lineTo(sz * 1.05, -sz * 0.25);
      ctx.lineTo(sz * 1.05, sz * 0.08);
      ctx.lineTo(sz * 0.16, sz * 0.08);
      ctx.lineTo(sz * 0.12, sz * 0.72);
      ctx.lineTo(sz * 0.45, sz * 0.88);
      ctx.lineTo(sz * 0.45, sz * 1.0);
      ctx.lineTo(0, sz * 0.9);
      ctx.lineTo(-sz * 0.45, sz * 1.0);
      ctx.lineTo(-sz * 0.45, sz * 0.88);
      ctx.lineTo(-sz * 0.12, sz * 0.72);
      ctx.lineTo(-sz * 0.16, sz * 0.08);
      ctx.lineTo(-sz * 1.05, sz * 0.08);
      ctx.lineTo(-sz * 1.05, -sz * 0.25);
      ctx.lineTo(-sz * 0.16, -sz * 0.35);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.restore();

      // Player Datablock
      const pBoxW = 118;
      const pBoxH = 34;
      const pDbX = sP.sx + 20;
      const pDbY = sP.sy - 34;
      ctx.beginPath();
      ctx.moveTo(sP.sx + 9, sP.sy - 9);
      ctx.lineTo(pDbX, pDbY + 14);
      ctx.strokeStyle = '#facc15';
      ctx.lineWidth = 1.4;
      ctx.stroke();

      ctx.fillStyle = 'rgba(15, 23, 42, 0.95)';
      ctx.strokeStyle = '#facc15';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.roundRect(pDbX, pDbY, pBoxW, pBoxH, 5);
      ctx.fill();
      ctx.stroke();

      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillStyle = '#fde047';
      ctx.font = '700 10.5px "JetBrains Mono", monospace';
      ctx.fillText(`YOU • ${pilot.callsign}`, pDbX + 6, pDbY + 4);

      ctx.fillStyle = '#e2e8f0';
      ctx.font = '600 9px "JetBrains Mono", monospace';
      ctx.fillText(
        `${Math.round(pilot.altitudeFt)}FT • ${Math.round(pilot.speedKts)}KT • ${pilot.stage.replace(/_/g, ' ').slice(0, 9)}`,
        pDbX + 6,
        pDbY + 18
      );
    }

    ctx.restore();
  }, [airport, graph, aircraft, selectedCallsign, layers, camera, pilot, patternWaypoints, showPatternGuide, baseMap, mapOpacity, flightPlan]);

  // Mouse handlers for pan, zoom, and click-to-select aircraft
  const handleWheel = (e: React.WheelEvent) => {
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.14 : 0.88;
    setCamera((prev) => ({
      ...prev,
      scale: Math.max(0.08, Math.min(1.6, prev.scale * factor)),
    }));
  };

  const handleMouseDown = (e: React.MouseEvent) => {
    dragRef.current = {
      active: true,
      startX: e.clientX,
      startY: e.clientY,
      panX: camera.panX,
      panY: camera.panY,
      moved: false,
    };
  };

  const handleMouseMove = (e: React.MouseEvent) => {
    if (!dragRef.current.active) return;
    const dx = e.clientX - dragRef.current.startX;
    const dy = e.clientY - dragRef.current.startY;
    if (Math.hypot(dx, dy) > 4) dragRef.current.moved = true;
    setCamera((prev) => ({
      ...prev,
      panX: dragRef.current.panX - dx / prev.scale,
      panY: dragRef.current.panY + dy / prev.scale,
    }));
  };

  const handleMouseUp = (e: React.MouseEvent) => {
    const wasClick = !dragRef.current.moved;
    dragRef.current.active = false;
    if (!wasClick || !containerRef.current) return;

    const rect = containerRef.current.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    const worldPt = screenToWorld(sx, sy, rect.width, rect.height);

    // Hit-test aircraft within 24px
    const hitRadiusM = 28 / camera.scale;
    let bestAc: Aircraft | null = null;
    let bestDist = hitRadiusM;
    for (const ac of aircraft) {
      const d = distXY(worldPt, ac);
      if (d < bestDist) {
        bestDist = d;
        bestAc = ac;
      }
    }
    onSelectAircraft(bestAc ? bestAc.callsign : null);
  };

  const recenter = () => {
    const primaryLen = airport.runways[0]?.lengthMeters ?? 2865;
    const containerW = containerRef.current?.clientWidth ?? 1000;
    const fitScale = Math.max(0.18, Math.min(0.45, (containerW * 0.72) / primaryLen));
    setCamera({ panX: 0, panY: 0, scale: fitScale });
  };

  return (
    <div
      ref={containerRef}
      className="relative flex-1 h-full overflow-hidden bg-[#060a10] cursor-grab active:cursor-grabbing"
      onWheel={handleWheel}
      onMouseDown={handleMouseDown}
      onMouseMove={handleMouseMove}
      onMouseUp={handleMouseUp}
      onMouseLeave={() => {
        dragRef.current.active = false;
      }}
    >
      <canvas ref={canvasRef} className="block w-full h-full" />

      {/* Top-left Compass & Map Legend Overlay */}
      <div className="pointer-events-none absolute top-3 left-3 flex items-center gap-2 bg-slate-950/80 border border-slate-800/80 backdrop-blur-sm rounded-lg px-3 py-1.5 text-[11px] font-mono-atc text-slate-300">
        <Compass className="w-3.5 h-3.5 text-emerald-400" />
        <span>NORTH UP</span>
        <span className="text-slate-600">|</span>
        <span className="text-emerald-400">● ARR</span>
        <span className="text-sky-400">● DEP</span>
        <span className="text-amber-400">● HOLD</span>
        <span className="text-rose-400">■ HOT SPOT</span>
      </div>

      {/* Bottom-left Real FAA Map Overlay Switcher + Opacity */}
      <div className="absolute bottom-3 left-3 flex items-center gap-2 bg-slate-950/90 border border-slate-700/80 backdrop-blur-sm rounded-lg px-2.5 py-1.5 shadow-xl">
        <MapIcon className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
        <div className="flex items-center gap-1">
          {(
            [
              ['FAA_TAC', 'FAA VFR TAC'],
              ['FAA_SECTIONAL', 'FAA Sectional'],
              ['SATELLITE', 'Satellite'],
              ['DARK_RADAR', 'Dark Radar'],
            ] as [BaseMapStyle, string][]
          ).map(([id, label]) => (
            <button
              key={id}
              onClick={() => setBaseMap(id)}
              className={`px-2 py-0.5 rounded text-[10px] font-mono-atc font-semibold transition ${
                baseMap === id
                  ? 'bg-cyan-500/25 text-cyan-200 border border-cyan-400/50'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {label}
            </button>
          ))}
          <button
            onClick={() => setShowFaaDiagram((v) => !v)}
            className={`ml-1 flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-mono-atc font-bold border transition ${
              showFaaDiagram
                ? 'bg-amber-500/25 text-amber-200 border-amber-400/60'
                : 'bg-slate-900 text-amber-300 border-amber-500/35 hover:bg-amber-500/15'
            }`}
            title="Toggle Official FAA Runway Safety Airport Diagram PDF"
          >
            <FileText className="w-3 h-3" />
            FAA Diagram
          </button>
        </div>
        {baseMap !== 'DARK_RADAR' && (
          <div className="flex items-center gap-1.5 pl-1.5 border-l border-slate-800">
            <span className="text-[9px] font-mono-atc text-slate-400">OPACITY</span>
            <input
              type="range"
              min={0.2}
              max={1}
              step={0.05}
              value={mapOpacity}
              onChange={(e) => setMapOpacity(Number(e.target.value))}
              className="w-16 accent-cyan-400 cursor-pointer"
            />
          </div>
        )}
      </div>

      {/* Official FAA Runway Safety Airport Diagram Overlay Plate */}
      {showFaaDiagram && (
        <div
          className="absolute top-12 right-14 w-[420px] max-w-[85%] h-[78%] bg-slate-950 border border-amber-400/50 rounded-xl shadow-2xl flex flex-col overflow-hidden z-30"
          style={{ opacity: diagramOpacity }}
          onMouseDown={(e) => e.stopPropagation()}
          onWheel={(e) => e.stopPropagation()}
        >
          <div className="px-3 py-2 bg-slate-900 border-b border-slate-800 flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 min-w-0">
              <FileText className="w-3.5 h-3.5 text-amber-400 shrink-0" />
              <span className="text-[11px] font-mono-atc font-bold text-amber-200 truncate">
                FAA AIRPORT DIAGRAM — {airport.icao} (AIRAC {faaDiagramInfo.cycle})
              </span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <input
                type="range"
                min={0.35}
                max={1}
                step={0.05}
                value={diagramOpacity}
                onChange={(e) => setDiagramOpacity(Number(e.target.value))}
                className="w-14 accent-amber-400 cursor-pointer"
                title="Diagram Plate Opacity"
              />
              <a
                href={faaDiagramInfo.pdfUrl ?? faaDiagramInfo.searchUrl}
                target="_blank"
                rel="noreferrer"
                className="text-slate-400 hover:text-amber-300 transition"
                title="Open Official FAA Diagram PDF in New Tab"
              >
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
              <button
                onClick={() => setShowFaaDiagram(false)}
                className="text-slate-400 hover:text-slate-100 transition"
                title="Close FAA Diagram"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {faaDiagramInfo.pdfUrl ? (
            <iframe
              key={faaDiagramInfo.pdfUrl}
              src={`${faaDiagramInfo.pdfUrl}#toolbar=1&navpanes=0&view=FitH`}
              title={`FAA Airport Diagram ${airport.icao}`}
              className="flex-1 w-full bg-white"
            />
          ) : (
            <div className="flex-1 p-4 flex flex-col items-center justify-center text-center space-y-3">
              <FileText className="w-8 h-8 text-amber-400/70" />
              <div className="text-xs text-slate-300">
                Direct PDF plate code for <span className="font-mono-atc font-bold text-amber-300">{airport.icao}</span> can be looked up directly on the FAA Runway Safety portal.
              </div>
              <a
                href={faaDiagramInfo.searchUrl}
                target="_blank"
                rel="noreferrer"
                className="px-3 py-1.5 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/50 text-amber-200 text-xs font-mono-atc font-semibold transition"
              >
                Open {airport.icao} on FAA d-TPP
              </a>
            </div>
          )}

          <div className="px-3 py-1.5 bg-slate-900/90 border-t border-slate-800 flex items-center justify-between text-[10px] font-mono-atc text-slate-400">
            <span>Source: FAA Runway Safety / AeroNav d-TPP</span>
            <a
              href={faaDiagramInfo.runwaySafetyPortalUrl}
              target="_blank"
              rel="noreferrer"
              className="text-cyan-400 hover:underline"
            >
              faa.gov/airports/runway_safety/diagrams
            </a>
          </div>
        </div>
      )}

      {/* Bottom-right Zoom Controls */}
      <div className="absolute bottom-3 right-3 flex flex-col gap-1.5">
        <button
          onClick={() => setCamera((c) => ({ ...c, scale: Math.min(1.6, c.scale * 1.25) }))}
          className="p-2 rounded-lg bg-slate-900/90 hover:bg-slate-800 border border-slate-700/80 text-slate-200 transition"
          title="Zoom In"
        >
          <Plus className="w-4 h-4" />
        </button>
        <button
          onClick={() => setCamera((c) => ({ ...c, scale: Math.max(0.08, c.scale * 0.8) }))}
          className="p-2 rounded-lg bg-slate-900/90 hover:bg-slate-800 border border-slate-700/80 text-slate-200 transition"
          title="Zoom Out"
        >
          <Minus className="w-4 h-4" />
        </button>
        <button
          onClick={() => setFollowPilot((f) => !f)}
          className={`p-2 rounded-lg border transition text-[10px] font-mono-atc font-bold ${
            followPilot
              ? 'bg-yellow-500/25 border-yellow-400 text-yellow-200'
              : 'bg-slate-900/90 hover:bg-slate-800 border-slate-700/80 text-slate-300'
          }`}
          title="Toggle Auto-Follow My Plane"
        >
          LOCK
        </button>
        <button
          onClick={recenter}
          className="p-2 rounded-lg bg-slate-900/90 hover:bg-slate-800 border border-slate-700/80 text-cyan-400 transition"
          title="Recenter Airport"
        >
          <Crosshair className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
};
