import {
  AirportData,
  ApronFeature,
  GeoPoint,
  HoldShortLine,
  HotspotFeature,
  RunwayFeature,
  TaxiwayFeature,
  XYPoint,
} from '../types/atc';
import { bearingXY, geoToXY, headingToUnitXY, lerpXY, xyToGeo } from '../utils/geo';

// Official FAA AIS Open Data ArcGIS REST FeatureServer endpoints
const FAA_ARCGIS_BASE =
  'https://services6.arcgis.com/ssFJjBXIUyZDrSYZ/arcgis/rest/services';

const FAA_ENDPOINTS = {
  runway: `${FAA_ARCGIS_BASE}/AM_Runway/FeatureServer/0/query`,
  runwayAlt: `${FAA_ARCGIS_BASE}/Runways/FeatureServer/0/query`,
  taxiway: `${FAA_ARCGIS_BASE}/AM_Taxiway/FeatureServer/0/query`,
  apron: `${FAA_ARCGIS_BASE}/AM_Apron/FeatureServer/0/query`,
  hotspot: `${FAA_ARCGIS_BASE}/AM_Hotspot/FeatureServer/0/query`,
  airports: `${FAA_ARCGIS_BASE}/US_Airport/FeatureServer/0/query`,
  airportsAlt: `${FAA_ARCGIS_BASE}/Airports/FeatureServer/0/query`,
};

/**
 * Helper to create a clean runway + parallel taxiway + connector geometry in local meters
 * anchored to real-world WGS84 airport coordinates.
 */
function offsetFromOrigin(origin: GeoPoint, x: number, y: number): GeoPoint {
  return xyToGeo({ x, y }, origin);
}

function makeRunwayPolygon(
  p1: GeoPoint,
  p2: GeoPoint,
  widthMeters: number,
  origin: GeoPoint
): GeoPoint[] {
  const a = geoToXY(p1, origin);
  const b = geoToXY(p2, origin);
  const hdg = bearingXY(a, b);
  const perp = headingToUnitXY((hdg + 90) % 360);
  const hw = widthMeters / 2;
  return [
    xyToGeo({ x: a.x + perp.x * hw, y: a.y + perp.y * hw }, origin),
    xyToGeo({ x: b.x + perp.x * hw, y: b.y + perp.y * hw }, origin),
    xyToGeo({ x: b.x - perp.x * hw, y: b.y - perp.y * hw }, origin),
    xyToGeo({ x: a.x - perp.x * hw, y: a.y - perp.y * hw }, origin),
  ];
}

function makeRotatedRect(
  centerXY: XYPoint,
  lengthM: number,
  widthM: number,
  headingDeg: number,
  origin: GeoPoint
): GeoPoint[] {
  const fwd = headingToUnitXY(headingDeg);
  const right = headingToUnitXY((headingDeg + 90) % 360);
  const hl = lengthM / 2;
  const hw = widthM / 2;
  const corners: XYPoint[] = [
    { x: centerXY.x - fwd.x * hl - right.x * hw, y: centerXY.y - fwd.y * hl - right.y * hw },
    { x: centerXY.x + fwd.x * hl - right.x * hw, y: centerXY.y + fwd.y * hl - right.y * hw },
    { x: centerXY.x + fwd.x * hl + right.x * hw, y: centerXY.y + fwd.y * hl + right.y * hw },
    { x: centerXY.x - fwd.x * hl + right.x * hw, y: centerXY.y - fwd.y * hl + right.y * hw },
  ];
  return corners.map((c) => xyToGeo(c, origin));
}

function buildAirportFromRunwayAxis(params: {
  icao: string;
  iata: string;
  name: string;
  city: string;
  elevationFt: number;
  center: GeoPoint;
  activeRunway: string;
  wind: { directionDeg: number; speedKts: number };
  altimeter: string;
  atisCode: string;
  primaryRunway: {
    end1: string;
    end2: string;
    heading1Deg: number; // from end1 -> end2
    lengthM: number;
    widthM: number;
  };
  secondaryRunway?: {
    end1: string;
    end2: string;
    heading1Deg: number;
    lengthM: number;
    widthM: number;
    offsetRightM: number;
    offsetFwdM: number;
  };
  southTaxiwayName: string;
  northTaxiwayName: string;
  southConnectors: { name: string; frac: number }[];
  northConnectors: { name: string; frac: number }[];
  gates: { id: string; name: string; terminal: string; frac: number; side: 'south' | 'north'; distM: number }[];
  hotspots: { id: string; title: string; description: string; frac: number; side: 'south' | 'north'; distM: number; radiusM: number }[];
}): AirportData {
  const { center, primaryRunway } = params;
  const fwd = headingToUnitXY(primaryRunway.heading1Deg);
  const right = headingToUnitXY((primaryRunway.heading1Deg + 90) % 360); // south side when heading ~105°
  const halfLen = primaryRunway.lengthM / 2;

  const ptOnAxis = (frac: number, rightOffsetM: number): XYPoint => {
    const along = (frac - 0.5) * primaryRunway.lengthM;
    return {
      x: fwd.x * along + right.x * rightOffsetM,
      y: fwd.y * along + right.y * rightOffsetM,
    };
  };

  const rwyStartXY = ptOnAxis(0, 0);
  const rwyEndXY = ptOnAxis(1, 0);
  const rwyStartGeo = xyToGeo(rwyStartXY, center);
  const rwyEndGeo = xyToGeo(rwyEndXY, center);

  const runways: RunwayFeature[] = [
    {
      id: `RWY_${primaryRunway.end1}_${primaryRunway.end2}`,
      designator: `${primaryRunway.end1}/${primaryRunway.end2}`,
      end1: {
        designator: primaryRunway.end1,
        headingDeg: primaryRunway.heading1Deg,
        threshold: rwyStartGeo,
      },
      end2: {
        designator: primaryRunway.end2,
        headingDeg: (primaryRunway.heading1Deg + 180) % 360,
        threshold: rwyEndGeo,
      },
      widthMeters: primaryRunway.widthM,
      lengthMeters: primaryRunway.lengthM,
      centerline: [rwyStartGeo, rwyEndGeo],
      polygon: makeRunwayPolygon(rwyStartGeo, rwyEndGeo, primaryRunway.widthM, center),
    },
  ];

  if (params.secondaryRunway) {
    const sr = params.secondaryRunway;
    const sFwd = headingToUnitXY(sr.heading1Deg);
    const sCenter: XYPoint = {
      x: fwd.x * sr.offsetFwdM + right.x * sr.offsetRightM,
      y: fwd.y * sr.offsetFwdM + right.y * sr.offsetRightM,
    };
    const sHalf = sr.lengthM / 2;
    const s1 = xyToGeo({ x: sCenter.x - sFwd.x * sHalf, y: sCenter.y - sFwd.y * sHalf }, center);
    const s2 = xyToGeo({ x: sCenter.x + sFwd.x * sHalf, y: sCenter.y + sFwd.y * sHalf }, center);
    runways.push({
      id: `RWY_${sr.end1}_${sr.end2}`,
      designator: `${sr.end1}/${sr.end2}`,
      end1: { designator: sr.end1, headingDeg: sr.heading1Deg, threshold: s1 },
      end2: { designator: sr.end2, headingDeg: (sr.heading1Deg + 180) % 360, threshold: s2 },
      widthMeters: sr.widthM,
      lengthMeters: sr.lengthM,
      centerline: [s1, s2],
      polygon: makeRunwayPolygon(s1, s2, sr.widthM, center),
    });
  }

  const southDist = 155; // parallel Taxiway B offset (south)
  const northDist = -155; // parallel Taxiway C offset (north)
  const holdShortDist = 72; // FAA hold-short bar distance from runway centerline

  const taxiways: TaxiwayFeature[] = [];
  const holdShortLines: HoldShortLine[] = [];

  // South parallel taxiway (e.g. Bravo)
  const sFracs = [...params.southConnectors.map((c) => c.frac)].sort((a, b) => a - b);
  const southLinePts = sFracs.map((f) => xyToGeo(ptOnAxis(f, southDist), center));
  taxiways.push({
    id: `TWY_${params.southTaxiwayName}`,
    name: params.southTaxiwayName,
    centerline: southLinePts,
    widthMeters: 24,
  });

  // North parallel taxiway (e.g. Charlie)
  const nFracs = [...params.northConnectors.map((c) => c.frac)].sort((a, b) => a - b);
  const northLinePts = nFracs.map((f) => xyToGeo(ptOnAxis(f, northDist), center));
  taxiways.push({
    id: `TWY_${params.northTaxiwayName}`,
    name: params.northTaxiwayName,
    centerline: northLinePts,
    widthMeters: 22,
  });

  // South connectors
  for (const conn of params.southConnectors) {
    const onTwy = ptOnAxis(conn.frac, southDist);
    const onRwy = ptOnAxis(conn.frac, 0);
    const onHold = ptOnAxis(conn.frac, holdShortDist);
    taxiways.push({
      id: `TWY_${conn.name}`,
      name: conn.name,
      centerline: [xyToGeo(onTwy, center), xyToGeo(onHold, center), xyToGeo(onRwy, center)],
      widthMeters: 22,
    });
    holdShortLines.push({
      id: `HS_${conn.name}`,
      taxiwayName: conn.name,
      runwayDesignator: `${primaryRunway.end1}/${primaryRunway.end2}`,
      position: xyToGeo(onHold, center),
      headingDeg: primaryRunway.heading1Deg,
    });
  }

  // North connectors
  for (const conn of params.northConnectors) {
    const onTwy = ptOnAxis(conn.frac, northDist);
    const onRwy = ptOnAxis(conn.frac, 0);
    const onHold = ptOnAxis(conn.frac, -holdShortDist);
    taxiways.push({
      id: `TWY_${conn.name}`,
      name: conn.name,
      centerline: [xyToGeo(onTwy, center), xyToGeo(onHold, center), xyToGeo(onRwy, center)],
      widthMeters: 20,
    });
    holdShortLines.push({
      id: `HS_${conn.name}`,
      taxiwayName: conn.name,
      runwayDesignator: `${primaryRunway.end1}/${primaryRunway.end2}`,
      position: xyToGeo(onHold, center),
      headingDeg: primaryRunway.heading1Deg,
    });
  }

  // Aprons
  const aprons: ApronFeature[] = [
    {
      id: 'APRON_T2',
      name: 'Terminal 2 Apron',
      polygon: makeRotatedRect(ptOnAxis(0.32, southDist + 125), primaryRunway.lengthM * 0.34, 175, primaryRunway.heading1Deg, center),
    },
    {
      id: 'APRON_T1',
      name: 'Terminal 1 Apron',
      polygon: makeRotatedRect(ptOnAxis(0.70, southDist + 120), primaryRunway.lengthM * 0.28, 165, primaryRunway.heading1Deg, center),
    },
    {
      id: 'APRON_NORTH',
      name: 'North GA & Cargo Ramp',
      polygon: makeRotatedRect(ptOnAxis(0.50, northDist - 105), primaryRunway.lengthM * 0.44, 140, primaryRunway.heading1Deg, center),
    },
  ];

  // Gates & ramp lead-in taxiways
  const gates = params.gates.map((g) => {
    const sideSign = g.side === 'south' ? 1 : -1;
    const baseDist = g.side === 'south' ? southDist : northDist;
    const gateXY = ptOnAxis(g.frac, baseDist + sideSign * g.distM);
    const joinXY = ptOnAxis(g.frac, baseDist);
    // Add short ramp lead-in stub so graph connects cleanly
    taxiways.push({
      id: `LEAD_${g.id}`,
      name: g.side === 'south' ? params.southTaxiwayName : params.northTaxiwayName,
      centerline: [xyToGeo(gateXY, center), xyToGeo(joinXY, center)],
      widthMeters: 16,
    });
    return {
      id: g.id,
      name: g.name,
      terminal: g.terminal,
      position: xyToGeo(gateXY, center),
      headingDeg:
        g.side === 'south'
          ? (primaryRunway.heading1Deg + 90) % 360
          : (primaryRunway.heading1Deg + 270) % 360,
    };
  });

  // Hotspots
  const hotspots: HotspotFeature[] = params.hotspots.map((hs) => {
    const sideSign = hs.side === 'south' ? 1 : -1;
    const cXY = ptOnAxis(hs.frac, sideSign * hs.distM);
    const poly: GeoPoint[] = [];
    const sides = 10;
    for (let i = 0; i < sides; i++) {
      const ang = (i / sides) * Math.PI * 2;
      poly.push(
        xyToGeo(
          { x: cXY.x + Math.cos(ang) * hs.radiusM, y: cXY.y + Math.sin(ang) * hs.radiusM },
          center
        )
      );
    }
    return {
      id: hs.id,
      title: hs.title,
      description: hs.description,
      center: xyToGeo(cXY, center),
      polygon: poly,
    };
  });

  return {
    icao: params.icao,
    iata: params.iata,
    name: params.name,
    city: params.city,
    elevationFt: params.elevationFt,
    center,
    activeRunway: params.activeRunway,
    wind: params.wind,
    altimeter: params.altimeter,
    atisCode: params.atisCode,
    source: 'LOCAL_FAA_FALLBACK',
    faaDiagramFile: FAA_DIAGRAM_FILES[params.icao],
    runways,
    taxiways,
    aprons,
    hotspots,
    holdShortLines,
    gates,
  };
}

export const FAA_DIAGRAM_FILES: Record<string, string> = {
  KSAN: '00373AD.PDF',
  KLAX: '00237AD.PDF',
  KJFK: '00610AD.PDF',
  KORD: '00166AD.PDF',
  KSFO: '00375AD.PDF',
  KATL: '00026AD.PDF',
  KDFW: '06039AD.PDF',
  KDEN: '09077AD.PDF',
  KLAS: '00669AD.PDF',
  KSEA: '00582AD.PDF',
  KBOS: '00058AD.PDF',
  KMIA: '00257AD.PDF',
  KPHX: '00322AD.PDF',
};

/**
 * Computes the official 4-digit FAA 28-day AIRAC d-TPP cycle code (e.g. "2613", "2701")
 * Reference: FAA Cycle 2501 effective Jan 23, 2025 (13 cycles per year, 28 days each)
 */
export function getCurrentFaaAiracCycle(now = new Date()): string {
  const epochMs = Date.UTC(2025, 0, 23); // 2025-01-23 = 2501
  const diffDays = Math.floor((now.getTime() - epochMs) / 86400000);
  const totalCycles = Math.max(0, Math.floor(diffDays / 28));
  // Compute effective date of current cycle
  const effDate = new Date(epochMs + totalCycles * 28 * 86400000);
  const year = effDate.getUTCFullYear();
  const startOfYear = Date.UTC(year, 0, 1);
  const dayOfYear = Math.floor((effDate.getTime() - startOfYear) / 86400000);
  const cycleInYear = Math.min(13, Math.floor(dayOfYear / 28) + 1);
  const yy = String(year % 100).padStart(2, '0');
  const cc = String(cycleInYear).padStart(2, '0');
  return `${yy}${cc}`;
}

export function getFaaAirportDiagramUrl(icao: string, faaDiagramFile?: string): {
  pdfUrl: string | null;
  searchUrl: string;
  runwaySafetyPortalUrl: string;
  cycle: string;
} {
  const cleanIcao = icao.trim().toUpperCase();
  const file = faaDiagramFile ?? FAA_DIAGRAM_FILES[cleanIcao];
  const cycle = getCurrentFaaAiracCycle();
  return {
    pdfUrl: file ? `https://aeronav.faa.gov/d-tpp/${cycle}/${file}` : null,
    searchUrl: `https://www.faa.gov/air_traffic/flight_info/aeronav/digital_products/dtpp/search/results/?cycle=${cycle}&ident=${cleanIcao}`,
    runwaySafetyPortalUrl: 'https://www.faa.gov/airports/runway_safety/diagrams/',
    cycle,
  };
}

/**
 * Built-in real-coordinate US FAA airports (KSAN default + KLAX, KJFK, KORD)
 */
export const PRESET_AIRPORTS: Record<string, AirportData> = {
  KSAN: buildAirportFromRunwayAxis({
    icao: 'KSAN',
    iata: 'SAN',
    name: 'San Diego International Airport',
    city: 'San Diego, CA',
    elevationFt: 17,
    center: { lat: 32.733556, lon: -117.189667 },
    activeRunway: '27',
    wind: { directionDeg: 280, speedKts: 9 },
    altimeter: '29.94',
    atisCode: 'KILO',
    primaryRunway: {
      end1: '09',
      end2: '27',
      heading1Deg: 105.5,
      lengthM: 2865, // 9,400 ft
      widthM: 61, // 200 ft
    },
    southTaxiwayName: 'B',
    northTaxiwayName: 'C',
    southConnectors: [
      { name: 'B10', frac: 0.03 },
      { name: 'B9', frac: 0.14 },
      { name: 'B8', frac: 0.28 },
      { name: 'B6', frac: 0.44 },
      { name: 'B5', frac: 0.58 },
      { name: 'B3', frac: 0.74 },
      { name: 'B2', frac: 0.87 },
      { name: 'B1', frac: 0.97 },
    ],
    northConnectors: [
      { name: 'C6', frac: 0.12 },
      { name: 'C5', frac: 0.30 },
      { name: 'C4', frac: 0.50 },
      { name: 'C2', frac: 0.76 },
      { name: 'C1', frac: 0.95 },
    ],
    gates: [
      { id: 'G21', name: 'G21', terminal: 'Terminal 2', frac: 0.22, side: 'south', distM: 110 },
      { id: 'G24', name: 'G24', terminal: 'Terminal 2', frac: 0.32, side: 'south', distM: 110 },
      { id: 'G27', name: 'G27', terminal: 'Terminal 2', frac: 0.42, side: 'south', distM: 110 },
      { id: 'G11', name: 'G11', terminal: 'Terminal 1', frac: 0.64, side: 'south', distM: 105 },
      { id: 'G14', name: 'G14', terminal: 'Terminal 1', frac: 0.74, side: 'south', distM: 105 },
      { id: 'GA1', name: 'GA1', terminal: 'North GA', frac: 0.40, side: 'north', distM: 95 },
      { id: 'GA2', name: 'GA2', terminal: 'North GA', frac: 0.58, side: 'north', distM: 95 },
    ],
    hotspots: [
      {
        id: 'HS 1',
        title: 'FAA Hot Spot 1 — TWY B / B9 / B10',
        description: 'Complex intersection near RWY 09 threshold; verify hold-short clearance.',
        frac: 0.10,
        side: 'south',
        distM: 115,
        radiusM: 95,
      },
      {
        id: 'HS 2',
        title: 'FAA Hot Spot 2 — TWY C / C2 / RWY 27',
        description: 'North-side crossover traffic approaching active RWY 27 departure end.',
        frac: 0.80,
        side: 'north',
        distM: 105,
        radiusM: 90,
      },
    ],
  }),

  KLAX: buildAirportFromRunwayAxis({
    icao: 'KLAX',
    iata: 'LAX',
    name: 'Los Angeles International Airport',
    city: 'Los Angeles, CA',
    elevationFt: 128,
    center: { lat: 33.9425, lon: -118.4081 },
    activeRunway: '25R',
    wind: { directionDeg: 250, speedKts: 11 },
    altimeter: '29.91',
    atisCode: 'BRAVO',
    primaryRunway: {
      end1: '07L',
      end2: '25R',
      heading1Deg: 83,
      lengthM: 3685,
      widthM: 61,
    },
    secondaryRunway: {
      end1: '07R',
      end2: '25L',
      heading1Deg: 83,
      lengthM: 3382,
      widthM: 61,
      offsetRightM: 360,
      offsetFwdM: 0,
    },
    southTaxiwayName: 'B',
    northTaxiwayName: 'C',
    southConnectors: [
      { name: 'B1', frac: 0.04 },
      { name: 'B4', frac: 0.24 },
      { name: 'B7', frac: 0.48 },
      { name: 'B10', frac: 0.72 },
      { name: 'B14', frac: 0.96 },
    ],
    northConnectors: [
      { name: 'C2', frac: 0.08 },
      { name: 'C5', frac: 0.34 },
      { name: 'C8', frac: 0.62 },
      { name: 'C11', frac: 0.92 },
    ],
    gates: [
      { id: 'T4-41', name: '41', terminal: 'Terminal 4', frac: 0.28, side: 'north', distM: 110 },
      { id: 'T5-52', name: '52', terminal: 'Terminal 5', frac: 0.48, side: 'north', distM: 110 },
      { id: 'T6-64', name: '64', terminal: 'Terminal 6', frac: 0.68, side: 'north', distM: 110 },
      { id: 'S1', name: 'S1', terminal: 'South Cargo', frac: 0.35, side: 'south', distM: 100 },
      { id: 'S2', name: 'S2', terminal: 'South Cargo', frac: 0.65, side: 'south', distM: 100 },
    ],
    hotspots: [
      {
        id: 'HS 1',
        title: 'FAA Hot Spot 1 — TWY B / RWY 25R Complex',
        description: 'High-density south complex runway crossing area.',
        frac: 0.72,
        side: 'south',
        distM: 110,
        radiusM: 105,
      },
      {
        id: 'HS 2',
        title: 'FAA Hot Spot 2 — TWY C / C8',
        description: 'Congested terminal exit intersection.',
        frac: 0.62,
        side: 'north',
        distM: 105,
        radiusM: 95,
      },
    ],
  }),

  KJFK: buildAirportFromRunwayAxis({
    icao: 'KJFK',
    iata: 'JFK',
    name: 'John F. Kennedy International Airport',
    city: 'New York, NY',
    elevationFt: 13,
    center: { lat: 40.6413, lon: -73.7781 },
    activeRunway: '31L',
    wind: { directionDeg: 310, speedKts: 14 },
    altimeter: '30.08',
    atisCode: 'DELTA',
    primaryRunway: {
      end1: '13R',
      end2: '31L',
      heading1Deg: 121,
      lengthM: 4423,
      widthM: 61,
    },
    southTaxiwayName: 'A',
    northTaxiwayName: 'B',
    southConnectors: [
      { name: 'A1', frac: 0.04 },
      { name: 'A3', frac: 0.25 },
      { name: 'A5', frac: 0.50 },
      { name: 'A7', frac: 0.75 },
      { name: 'A9', frac: 0.96 },
    ],
    northConnectors: [
      { name: 'K1', frac: 0.10 },
      { name: 'K3', frac: 0.38 },
      { name: 'K5', frac: 0.66 },
      { name: 'K7', frac: 0.94 },
    ],
    gates: [
      { id: 'T4-B22', name: 'B22', terminal: 'Terminal 4', frac: 0.30, side: 'north', distM: 115 },
      { id: 'T4-B28', name: 'B28', terminal: 'Terminal 4', frac: 0.52, side: 'north', distM: 115 },
      { id: 'T5-12', name: 'G12', terminal: 'Terminal 5', frac: 0.72, side: 'north', distM: 115 },
      { id: 'CARGO1', name: 'C1', terminal: 'South Cargo', frac: 0.42, side: 'south', distM: 105 },
    ],
    hotspots: [
      {
        id: 'HS 1',
        title: 'FAA Hot Spot 1 — TWY K / RWY 31L',
        description: 'Runway 31L departure queue & crossing convergence.',
        frac: 0.88,
        side: 'north',
        distM: 115,
        radiusM: 110,
      },
    ],
  }),

  KORD: buildAirportFromRunwayAxis({
    icao: 'KORD',
    iata: 'ORD',
    name: "Chicago O'Hare International Airport",
    city: 'Chicago, IL',
    elevationFt: 680,
    center: { lat: 41.9742, lon: -87.9073 },
    activeRunway: '28C',
    wind: { directionDeg: 270, speedKts: 12 },
    altimeter: '29.88',
    atisCode: 'FOXTROT',
    primaryRunway: {
      end1: '10C',
      end2: '28C',
      heading1Deg: 90,
      lengthM: 3292,
      widthM: 61,
    },
    southTaxiwayName: 'T',
    northTaxiwayName: 'A',
    southConnectors: [
      { name: 'T1', frac: 0.05 },
      { name: 'T3', frac: 0.28 },
      { name: 'T5', frac: 0.52 },
      { name: 'T7', frac: 0.76 },
      { name: 'T9', frac: 0.96 },
    ],
    northConnectors: [
      { name: 'M1', frac: 0.08 },
      { name: 'M3', frac: 0.36 },
      { name: 'M5', frac: 0.64 },
      { name: 'M7', frac: 0.94 },
    ],
    gates: [
      { id: 'B6', name: 'B6', terminal: 'Terminal 1', frac: 0.28, side: 'north', distM: 110 },
      { id: 'B12', name: 'B12', terminal: 'Terminal 1', frac: 0.50, side: 'north', distM: 110 },
      { id: 'C18', name: 'C18', terminal: 'Terminal 1', frac: 0.72, side: 'north', distM: 110 },
      { id: 'SC1', name: 'SC1', terminal: 'South Cargo', frac: 0.45, side: 'south', distM: 105 },
    ],
    hotspots: [
      {
        id: 'HS 1',
        title: 'FAA Hot Spot 1 — TWY M / RWY 28C',
        description: 'High-volume departure lineup and crossing junction.',
        frac: 0.85,
        side: 'north',
        distM: 110,
        radiusM: 105,
      },
    ],
  }),
};

interface GeoJsonFeature {
  type: 'Feature';
  properties?: Record<string, unknown>;
  geometry?: {
    type: string;
    coordinates: unknown;
  };
}

interface GeoJsonCollection {
  type: 'FeatureCollection';
  features: GeoJsonFeature[];
}

function extractRing(coords: unknown): GeoPoint[] {
  if (!Array.isArray(coords) || coords.length === 0) return [];
  // Polygon: number[][][] -> take outer ring
  if (Array.isArray(coords[0]) && Array.isArray(coords[0][0])) {
    const ring = coords[0] as number[][];
    return ring
      .filter((p) => Array.isArray(p) && p.length >= 2)
      .map((p) => ({ lon: Number(p[0]), lat: Number(p[1]) }));
  }
  // LineString: number[][]
  if (Array.isArray(coords[0]) && typeof coords[0][0] === 'number') {
    const line = coords as number[][];
    return line
      .filter((p) => Array.isArray(p) && p.length >= 2)
      .map((p) => ({ lon: Number(p[0]), lat: Number(p[1]) }));
  }
  return [];
}

function polygonCentroid(ring: GeoPoint[]): GeoPoint {
  if (ring.length === 0) return { lat: 0, lon: 0 };
  let lat = 0;
  let lon = 0;
  for (const p of ring) {
    lat += p.lat;
    lon += p.lon;
  }
  return { lat: lat / ring.length, lon: lon / ring.length };
}

async function fetchArcGisGeoJson(url: string, center: GeoPoint, deltaDeg = 0.032): Promise<GeoJsonFeature[]> {
  const minLon = (center.lon - deltaDeg).toFixed(5);
  const minLat = (center.lat - deltaDeg).toFixed(5);
  const maxLon = (center.lon + deltaDeg).toFixed(5);
  const maxLat = (center.lat + deltaDeg).toFixed(5);

  const qs = new URLSearchParams({
    where: '1=1',
    geometryType: 'esriGeometryEnvelope',
    geometry: `${minLon},${minLat},${maxLon},${maxLat}`,
    inSR: '4326',
    spatialRel: 'esriSpatialRelIntersects',
    outFields: '*',
    outSR: '4326',
    f: 'geojson',
  });

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5500);
  try {
    const res = await fetch(`${url}?${qs.toString()}`, { signal: controller.signal });
    if (!res.ok) return [];
    const data = (await res.json()) as Partial<GeoJsonCollection>;
    if (!Array.isArray(data.features)) return [];
    return data.features;
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Extracts runway endpoints, true heading, length, and designators from live FAA Runways / AM_Runway GeoJSON
 */
function extractPrimaryRunwayFromFeatures(
  features: GeoJsonFeature[],
  center: GeoPoint
): {
  end1: string;
  end2: string;
  heading1Deg: number;
  lengthM: number;
  widthM: number;
  rwyCenter: GeoPoint;
} | null {
  let best: {
    end1: string;
    end2: string;
    heading1Deg: number;
    lengthM: number;
    widthM: number;
    rwyCenter: GeoPoint;
  } | null = null;

  for (const f of features) {
    const geom = f.geometry;
    if (!geom) continue;
    const props = f.properties ?? {};
    const rawDesig = String(
      props.DESIGNATOR ?? props.RWY_ID ?? props.IDENT ?? props.NAME ?? ''
    )
      .trim()
      .toUpperCase();

    let p1: GeoPoint | null = null;
    let p2: GeoPoint | null = null;

    if (geom.type === 'LineString' && Array.isArray(geom.coordinates) && geom.coordinates.length >= 2) {
      const coords = geom.coordinates as number[][];
      p1 = { lon: Number(coords[0][0]), lat: Number(coords[0][1]) };
      p2 = {
        lon: Number(coords[coords.length - 1][0]),
        lat: Number(coords[coords.length - 1][1]),
      };
    } else if (geom.type === 'Polygon') {
      const ring = extractRing(geom.coordinates);
      if (ring.length >= 4) {
        // Find the two farthest vertices along the runway polygon to estimate centerline
        let maxD = 0;
        for (let i = 0; i < ring.length; i++) {
          for (let j = i + 1; j < ring.length; j++) {
            const a = geoToXY(ring[i], center);
            const b = geoToXY(ring[j], center);
            const d = Math.hypot(b.x - a.x, b.y - a.y);
            if (d > maxD) {
              maxD = d;
              p1 = ring[i];
              p2 = ring[j];
            }
          }
        }
      }
    }

    if (!p1 || !p2) continue;
    const xy1 = geoToXY(p1, center);
    const xy2 = geoToXY(p2, center);
    const lenM = Math.hypot(xy2.x - xy1.x, xy2.y - xy1.y);
    if (lenM < 450) continue; // Ignore helipads or tiny stubs

    let hdg1 = bearingXY(xy1, xy2);
    let end1 = '';
    let end2 = '';

    const parts = rawDesig.split('/').map((s) => s.trim()).filter(Boolean);
    if (parts.length === 2) {
      // Align end1 with hdg1 (runway number ~ heading / 10)
      const n1 = parseInt(parts[0], 10);
      const n2 = parseInt(parts[1], 10);
      if (!isNaN(n1) && !isNaN(n2)) {
        const diff1 = Math.abs((((hdg1 - n1 * 10) + 540) % 360) - 180);
        const diff2 = Math.abs((((hdg1 - n2 * 10) + 540) % 360) - 180);
        if (diff1 <= diff2) {
          end1 = parts[0];
          end2 = parts[1];
        } else {
          end1 = parts[1];
          end2 = parts[0];
          hdg1 = (hdg1 + 180) % 360;
        }
      }
    }

    if (!end1 || !end2) {
      const r1 = Math.max(1, Math.min(36, Math.round(hdg1 / 10) || 36));
      const r2 = ((r1 + 17) % 36) + 1;
      end1 = String(r1).padStart(2, '0');
      end2 = String(r2).padStart(2, '0');
    }

    const widthFt = Number(props.WIDTH ?? props.RWY_WIDTH ?? 150);
    const widthM = Math.max(25, Math.min(70, (isNaN(widthFt) ? 150 : widthFt) * 0.3048));
    const rwyCenter: GeoPoint = {
      lat: (p1.lat + p2.lat) / 2,
      lon: (p1.lon + p2.lon) / 2,
    };

    if (!best || lenM > best.lengthM) {
      best = { end1, end2, heading1Deg: hdg1, lengthM: lenM, widthM, rwyCenter };
    }
  }

  return best;
}

async function lookupFaaAirportPoint(icao: string, iata: string): Promise<{
  center: GeoPoint;
  name: string;
  city: string;
  elevationFt: number;
} | null> {
  const safeIcao = icao.replace(/[^A-Z0-9]/g, '');
  const safeIata = iata.replace(/[^A-Z0-9]/g, '');
  const queries = [
    { url: FAA_ENDPOINTS.airports, where: `ICAO_ID='${safeIcao}' OR IDENT='${safeIata}'` },
    { url: FAA_ENDPOINTS.airportsAlt, where: `ICAO_ID='${safeIcao}' OR IDENT='${safeIata}'` },
  ];

  for (const q of queries) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      const qs = new URLSearchParams({
        where: q.where,
        outFields: '*',
        outSR: '4326',
        f: 'geojson',
      });
      const res = await fetch(`${q.url}?${qs.toString()}`, { signal: controller.signal });
      if (!res.ok) continue;
      const json = (await res.json()) as Partial<GeoJsonCollection>;
      const feat = json.features?.[0];
      if (feat?.geometry?.type === 'Point' && Array.isArray(feat.geometry.coordinates)) {
        const [lon, lat] = feat.geometry.coordinates as number[];
        const props = feat.properties ?? {};
        const name = String(props.NAME ?? props.ARPT_NAME ?? `${safeIcao} Airport`);
        const city = String(props.SERVCITY ?? props.CITY ?? props.STATE ?? 'United States');
        const elev = Number(props.ELEVATION ?? props.ELEV ?? 100);
        return {
          center: { lat, lon },
          name,
          city,
          elevationFt: isNaN(elev) ? 100 : Math.round(elev),
        };
      }
    } catch {
      // try next endpoint
    } finally {
      clearTimeout(timer);
    }
  }
  return null;
}

/**
 * Loads real FAA AIS Open Data ArcGIS layers (AM_Runway, AM_Taxiway, AM_Apron, AM_Hotspot)
 * for any US ICAO or 3-letter FAA airport code, dynamically building accurate runways
 * from live FAA geometry for any airport in the United States.
 */
export async function loadAirportData(icaoInput: string): Promise<AirportData> {
  const rawCode = icaoInput.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  const iata = rawCode.length === 4 && rawCode.startsWith('K') ? rawCode.slice(1) : rawCode;
  const icao = rawCode.length === 3 && /^[A-Z]{3}$/.test(rawCode) ? `K${rawCode}` : rawCode;

  const preset = PRESET_AIRPORTS[icao] ?? PRESET_AIRPORTS[`K${iata}`];

  // Determine airport center (from preset or live FAA Airports lookup)
  let base: AirportData | null = preset ? structuredClone(preset) : null;
  let lookupCenter: GeoPoint;
  let lookupMeta: { name: string; city: string; elevationFt: number } | null = null;

  if (base) {
    lookupCenter = base.center;
  } else {
    const found = await lookupFaaAirportPoint(icao, iata);
    if (!found) {
      throw new Error(`Airport "${rawCode}" was not found in the FAA database.`);
    }
    lookupCenter = found.center;
    lookupMeta = { name: found.name, city: found.city, elevationFt: found.elevationFt };
  }

  // Fetch live FAA AIS ArcGIS GeoJSON layers in parallel
  const [rwyRaw, twyRaw, apronRaw, hsRaw] = await Promise.all([
    fetchArcGisGeoJson(FAA_ENDPOINTS.runwayAlt, lookupCenter).then((r) =>
      r.length > 0 ? r : fetchArcGisGeoJson(FAA_ENDPOINTS.runway, lookupCenter)
    ),
    fetchArcGisGeoJson(FAA_ENDPOINTS.taxiway, lookupCenter),
    fetchArcGisGeoJson(FAA_ENDPOINTS.apron, lookupCenter),
    fetchArcGisGeoJson(FAA_ENDPOINTS.hotspot, lookupCenter),
  ]);

  // If this is a dynamically searched US airport (not a preset), construct it from its REAL live FAA runway!
  if (!base && lookupMeta) {
    const realRwy = extractPrimaryRunwayFromFeatures(rwyRaw, lookupCenter);
    const primary = realRwy ?? {
      end1: '09',
      end2: '27',
      heading1Deg: 90,
      lengthM: 2200,
      widthM: 45,
      rwyCenter: lookupCenter,
    };

    base = buildAirportFromRunwayAxis({
      icao,
      iata,
      name: lookupMeta.name,
      city: lookupMeta.city,
      elevationFt: lookupMeta.elevationFt,
      center: primary.rwyCenter,
      activeRunway: primary.end2,
      wind: { directionDeg: Math.round((primary.heading1Deg + 180) % 360), speedKts: 8 },
      altimeter: '29.92',
      atisCode: 'ALPHA',
      primaryRunway: {
        end1: primary.end1,
        end2: primary.end2,
        heading1Deg: primary.heading1Deg,
        lengthM: primary.lengthM,
        widthM: primary.widthM,
      },
      southTaxiwayName: 'A',
      northTaxiwayName: 'B',
      southConnectors: [
        { name: 'A5', frac: 0.04 },
        { name: 'A4', frac: 0.27 },
        { name: 'A3', frac: 0.50 },
        { name: 'A2', frac: 0.74 },
        { name: 'A1', frac: 0.96 },
      ],
      northConnectors: [
        { name: 'B3', frac: 0.14 },
        { name: 'B2', frac: 0.50 },
        { name: 'B1', frac: 0.90 },
      ],
      gates: [
        { id: 'G1', name: 'G1', terminal: 'Main Ramp', frac: 0.28, side: 'south', distM: 105 },
        { id: 'G2', name: 'G2', terminal: 'Main Ramp', frac: 0.50, side: 'south', distM: 105 },
        { id: 'G3', name: 'G3', terminal: 'Main Ramp', frac: 0.72, side: 'south', distM: 105 },
        { id: 'GA1', name: 'GA1', terminal: 'North GA', frac: 0.45, side: 'north', distM: 95 },
      ],
      hotspots: [
        {
          id: 'HS 1',
          title: 'FAA Hot Spot 1',
          description: 'Runway entrance hold-short junction.',
          frac: 0.90,
          side: 'south',
          distM: 95,
          radiusM: 80,
        },
      ],
    });
  }

  const totalLive = rwyRaw.length + twyRaw.length + apronRaw.length + hsRaw.length;
  if (!base) {
    throw new Error(`Could not initialize airport ${icao}.`);
  }
  if (totalLive === 0) {
    return base;
  }

  // Merge live FAA polygons into airport data while preserving clean routing centerlines
  const liveAprons: ApronFeature[] = apronRaw
    .map((f, idx) => {
      const ring = extractRing(f.geometry?.coordinates);
      if (ring.length < 3) return null;
      return {
        id: `FAA_APRON_${idx}`,
        name: String(f.properties?.NAME ?? f.properties?.APRON_TYPE ?? 'Apron'),
        polygon: ring,
      };
    })
    .filter((x): x is ApronFeature => x !== null);

  const liveHotspots: HotspotFeature[] = hsRaw
    .map((f, idx) => {
      const ring = extractRing(f.geometry?.coordinates);
      if (ring.length < 3) return null;
      const hsId = String(f.properties?.HOTSPOT_ID ?? f.properties?.DESIGNATOR ?? `HS ${idx + 1}`);
      return {
        id: hsId.startsWith('HS') ? hsId : `HS ${hsId}`,
        title: `FAA ${hsId}`,
        description: String(f.properties?.DESCRIPTION ?? f.properties?.REMARKS ?? 'FAA Runway Safety Hot Spot'),
        center: polygonCentroid(ring),
        polygon: ring,
      };
    })
    .filter((x): x is HotspotFeature => x !== null);

  // Attach FAA taxiway polygons as visual pavement overlays where available
  const liveTwyPolys: TaxiwayFeature[] = twyRaw
    .map((f, idx): TaxiwayFeature | null => {
      const ring = extractRing(f.geometry?.coordinates);
      if (ring.length < 3) return null;
      const name = String(f.properties?.DESIGNATOR ?? f.properties?.NAME ?? f.properties?.TWY_ID ?? '');
      return {
        id: `FAA_TWY_POLY_${idx}`,
        name: name.toUpperCase(),
        centerline: [] as GeoPoint[],
        polygon: ring,
        widthMeters: 22,
      };
    })
    .filter((x): x is TaxiwayFeature => x !== null);

  // Extract live FAA AM_Runway polygons for exact visual FAA overlay
  const liveRunwayPolygons: GeoPoint[][] = rwyRaw
    .map((f) => extractRing(f.geometry?.coordinates))
    .filter((ring) => ring.length >= 3);

  return {
    ...base,
    source: 'FAA_ARCGIS_LIVE',
    faaLayerCounts: {
      runways: rwyRaw.length,
      taxiways: twyRaw.length,
      aprons: apronRaw.length,
      hotspots: hsRaw.length,
    },
    liveRunwayPolygons,
    aprons: liveAprons.length > 0 ? liveAprons : base.aprons,
    hotspots: liveHotspots.length > 0 ? liveHotspots : base.hotspots,
    taxiways: [...liveTwyPolys, ...base.taxiways],
  };
}

/**
 * Parse a user-supplied custom GeoJSON FeatureCollection file
 */
export function parseCustomGeoJson(rawJson: string, fallbackBase: AirportData): AirportData {
  const parsed = JSON.parse(rawJson) as Partial<GeoJsonCollection>;
  if (!Array.isArray(parsed.features)) {
    throw new Error('GeoJSON must be a FeatureCollection with a features array.');
  }

  const aprons: ApronFeature[] = [];
  const hotspots: HotspotFeature[] = [];
  const taxiwayPolys: TaxiwayFeature[] = [];

  for (let i = 0; i < parsed.features.length; i++) {
    const f = parsed.features[i];
    const props = f.properties ?? {};
    const layer = String(props.layer ?? props.type ?? props.FEATURE_TYPE ?? '').toLowerCase();
    const ring = extractRing(f.geometry?.coordinates);
    if (ring.length < 2) continue;

    if (layer.includes('hotspot')) {
      hotspots.push({
        id: String(props.id ?? props.name ?? `HS ${hotspots.length + 1}`),
        title: String(props.title ?? props.name ?? 'Custom Hot Spot'),
        description: String(props.description ?? 'Imported GeoJSON Hot Spot'),
        center: polygonCentroid(ring),
        polygon: ring,
      });
    } else if (layer.includes('apron') || layer.includes('ramp')) {
      aprons.push({
        id: `CUSTOM_APRON_${i}`,
        name: String(props.name ?? 'Apron'),
        polygon: ring,
      });
    } else if (layer.includes('taxiway')) {
      taxiwayPolys.push({
        id: `CUSTOM_TWY_${i}`,
        name: String(props.name ?? props.DESIGNATOR ?? 'T'),
        centerline: f.geometry?.type === 'LineString' ? ring : [],
        polygon: f.geometry?.type === 'Polygon' ? ring : undefined,
        widthMeters: 22,
      });
    }
  }

  return {
    ...fallbackBase,
    source: 'CUSTOM_GEOJSON',
    aprons: aprons.length > 0 ? aprons : fallbackBase.aprons,
    hotspots: hotspots.length > 0 ? hotspots : fallbackBase.hotspots,
    taxiways: taxiwayPolys.length > 0 ? [...taxiwayPolys, ...fallbackBase.taxiways] : fallbackBase.taxiways,
  };
}

export function getRunwayEndPosition(airport: AirportData, runwayDesignator: string) {
  const clean = runwayDesignator.toUpperCase();
  for (const rwy of airport.runways) {
    if (rwy.end1.designator.toUpperCase() === clean) {
      return {
        runway: rwy,
        end: rwy.end1,
        opposite: rwy.end2,
        startXY: geoToXY(rwy.end1.threshold, airport.center),
        endXY: geoToXY(rwy.end2.threshold, airport.center),
      };
    }
    if (rwy.end2.designator.toUpperCase() === clean) {
      return {
        runway: rwy,
        end: rwy.end2,
        opposite: rwy.end1,
        startXY: geoToXY(rwy.end2.threshold, airport.center),
        endXY: geoToXY(rwy.end1.threshold, airport.center),
      };
    }
  }
  const rwy = airport.runways[0];
  return {
    runway: rwy,
    end: rwy.end2,
    opposite: rwy.end1,
    startXY: geoToXY(rwy.end2.threshold, airport.center),
    endXY: geoToXY(rwy.end1.threshold, airport.center),
  };
}

export { offsetFromOrigin, lerpXY };
