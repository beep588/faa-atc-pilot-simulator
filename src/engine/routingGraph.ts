import {
  AirportData,
  GraphEdge,
  GraphNode,
  GraphNodeType,
  RoutingGraph,
  XYPoint,
} from '../types/atc';
import { closestPointOnSegment, distXY, geoToXY } from '../utils/geo';

const MERGE_TOLERANCE_M = 18;

export function buildRoutingGraph(airport: AirportData): RoutingGraph {
  const nodes = new Map<string, GraphNode>();
  const edges = new Map<string, GraphEdge[]>();
  let seq = 1;

  const addEdge = (fromId: string, toId: string, taxiwayName: string, isRunway: boolean) => {
    if (fromId === toId) return;
    const a = nodes.get(fromId);
    const b = nodes.get(toId);
    if (!a || !b) return;
    const w = distXY(a, b);
    const listA = edges.get(fromId) ?? [];
    if (!listA.some((e) => e.to === toId)) {
      listA.push({ to: toId, weight: w, taxiwayName, isRunway });
      edges.set(fromId, listA);
    }
    const listB = edges.get(toId) ?? [];
    if (!listB.some((e) => e.to === fromId)) {
      listB.push({ to: fromId, weight: w, taxiwayName, isRunway });
      edges.set(toId, listB);
    }
  };

  const getOrCreateNode = (
    xy: XYPoint,
    lat: number,
    lon: number,
    type: GraphNodeType,
    taxiwayName?: string,
    extra?: { runwayDesignator?: string; holdShortForRunway?: string; gateName?: string }
  ): GraphNode => {
    // Merge with existing nearby node if close enough
    let best: GraphNode | null = null;
    let bestDist = MERGE_TOLERANCE_M;
    for (const n of nodes.values()) {
      const d = distXY(n, xy);
      if (d < bestDist) {
        bestDist = d;
        best = n;
      }
    }

    if (best) {
      if (taxiwayName && !best.taxiwayNames.includes(taxiwayName)) {
        best.taxiwayNames.push(taxiwayName);
      }
      // Upgrade node type specificity if needed
      const priority: Record<GraphNodeType, number> = {
        taxiway: 1,
        runway_center: 2,
        runway_entry: 3,
        hold_short: 4,
        gate: 5,
      };
      if (priority[type] > priority[best.type]) {
        best.type = type;
      }
      if (extra?.runwayDesignator) best.runwayDesignator = extra.runwayDesignator;
      if (extra?.holdShortForRunway) best.holdShortForRunway = extra.holdShortForRunway;
      if (extra?.gateName) best.gateName = extra.gateName;
      return best;
    }

    const id = `N${seq++}`;
    const node: GraphNode = {
      id,
      lat,
      lon,
      x: xy.x,
      y: xy.y,
      type,
      taxiwayNames: taxiwayName ? [taxiwayName] : [],
      runwayDesignator: extra?.runwayDesignator,
      holdShortForRunway: extra?.holdShortForRunway,
      gateName: extra?.gateName,
    };
    nodes.set(id, node);
    edges.set(id, []);
    return node;
  };

  // 1. Add Hold-Short nodes first so taxiway connectors snap cleanly to them
  for (const hs of airport.holdShortLines) {
    const xy = geoToXY(hs.position, airport.center);
    getOrCreateNode(xy, hs.position.lat, hs.position.lon, 'hold_short', hs.taxiwayName, {
      holdShortForRunway: hs.runwayDesignator,
    });
  }

  // 2. Add Gate nodes
  for (const gate of airport.gates) {
    const xy = geoToXY(gate.position, airport.center);
    getOrCreateNode(xy, gate.position.lat, gate.position.lon, 'gate', undefined, {
      gateName: gate.name,
    });
  }

  // 3. Add Taxiway centerline segments
  const taxiwaySegments: { aId: string; bId: string; name: string }[] = [];
  for (const twy of airport.taxiways) {
    if (!twy.centerline || twy.centerline.length < 2) continue;
    let prevNode: GraphNode | null = null;
    for (const pt of twy.centerline) {
      const xy = geoToXY(pt, airport.center);
      // Check if point sits on any runway centerline
      let onRunway: string | undefined;
      for (const rwy of airport.runways) {
        const r1 = geoToXY(rwy.centerline[0], airport.center);
        const r2 = geoToXY(rwy.centerline[1], airport.center);
        const proj = closestPointOnSegment(xy, r1, r2);
        if (proj.dist < 18) {
          onRunway = rwy.designator;
          break;
        }
      }
      const node = getOrCreateNode(
        xy,
        pt.lat,
        pt.lon,
        onRunway ? 'runway_entry' : 'taxiway',
        twy.name,
        onRunway ? { runwayDesignator: onRunway } : undefined
      );
      if (prevNode) {
        addEdge(prevNode.id, node.id, twy.name, false);
        taxiwaySegments.push({ aId: prevNode.id, bId: node.id, name: twy.name });
      }
      prevNode = node;
    }
  }

  // 4. Split parallel taxiway segments wherever a connector or ramp lead-in touches mid-segment
  const allNodesList = Array.from(nodes.values());
  for (const seg of taxiwaySegments) {
    const a = nodes.get(seg.aId);
    const b = nodes.get(seg.bId);
    if (!a || !b) continue;
    const midNodes: { node: GraphNode; t: number }[] = [];
    for (const cand of allNodesList) {
      if (cand.id === a.id || cand.id === b.id) continue;
      const proj = closestPointOnSegment(cand, a, b);
      if (proj.t > 0.03 && proj.t < 0.97 && proj.dist < 14) {
        midNodes.push({ node: cand, t: proj.t });
      }
    }
    if (midNodes.length > 0) {
      midNodes.sort((m1, m2) => m1.t - m2.t);
      // Remove direct A-B edge and chain through midNodes
      edges.set(
        a.id,
        (edges.get(a.id) ?? []).filter((e) => e.to !== b.id)
      );
      edges.set(
        b.id,
        (edges.get(b.id) ?? []).filter((e) => e.to !== a.id)
      );
      let curr = a;
      for (const m of midNodes) {
        if (!m.node.taxiwayNames.includes(seg.name)) {
          m.node.taxiwayNames.push(seg.name);
        }
        addEdge(curr.id, m.node.id, seg.name, false);
        curr = m.node;
      }
      addEdge(curr.id, b.id, seg.name, false);
    }
  }

  // 5. Chain runway_entry nodes along each runway centerline
  for (const rwy of airport.runways) {
    const r1 = geoToXY(rwy.centerline[0], airport.center);
    const r2 = geoToXY(rwy.centerline[1], airport.center);
    const rwyNodes: { node: GraphNode; t: number }[] = [];
    for (const n of nodes.values()) {
      const proj = closestPointOnSegment(n, r1, r2);
      if (proj.dist < 22) {
        n.runwayDesignator = rwy.designator;
        if (n.type === 'taxiway') n.type = 'runway_entry';
        rwyNodes.push({ node: n, t: proj.t });
      }
    }
    rwyNodes.sort((a, b) => a.t - b.t);
    for (let i = 0; i < rwyNodes.length - 1; i++) {
      addEdge(rwyNodes[i].node.id, rwyNodes[i + 1].node.id, `RWY ${rwy.designator}`, true);
    }
  }

  return { nodes, edges };
}

export function findNearestGraphNode(
  graph: RoutingGraph,
  xy: XYPoint,
  filter?: (n: GraphNode) => boolean
): GraphNode | null {
  let best: GraphNode | null = null;
  let bestDist = Infinity;
  for (const n of graph.nodes.values()) {
    if (filter && !filter(n)) continue;
    const d = distXY(n, xy);
    if (d < bestDist) {
      bestDist = d;
      best = n;
    }
  }
  return best;
}

export function findGateNode(graph: RoutingGraph, gateName: string): GraphNode | null {
  const clean = gateName.trim().toUpperCase();
  for (const n of graph.nodes.values()) {
    if (n.type === 'gate' && n.gateName?.toUpperCase() === clean) {
      return n;
    }
  }
  return null;
}

/**
 * Find the hold-short node closest to a runway threshold (e.g., RWY 27 departure end -> B1)
 */
export function findDepartureHoldShortNode(
  airport: AirportData,
  graph: RoutingGraph,
  runwayDesignator: string,
  preferSide?: XYPoint
): GraphNode | null {
  const clean = runwayDesignator.toUpperCase();
  let thresholdXY: XYPoint | null = null;
  let rwyFullDesignator = '';

  for (const rwy of airport.runways) {
    if (rwy.end1.designator.toUpperCase() === clean) {
      thresholdXY = geoToXY(rwy.end1.threshold, airport.center);
      rwyFullDesignator = rwy.designator;
      break;
    }
    if (rwy.end2.designator.toUpperCase() === clean) {
      thresholdXY = geoToXY(rwy.end2.threshold, airport.center);
      rwyFullDesignator = rwy.designator;
      break;
    }
  }
  if (!thresholdXY) return null;

  const candidates = Array.from(graph.nodes.values()).filter(
    (n) => n.type === 'hold_short' && n.holdShortForRunway === rwyFullDesignator
  );
  if (candidates.length === 0) return null;

  // Score by distance to threshold, with slight preference for same side as aircraft so it doesn't cross runway
  candidates.sort((a, b) => {
    const da = distXY(a, thresholdXY!);
    const db = distXY(b, thresholdXY!);
    const sidePenaltyA = preferSide ? distXY(a, preferSide) * 0.15 : 0;
    const sidePenaltyB = preferSide ? distXY(b, preferSide) * 0.15 : 0;
    return da + sidePenaltyA - (db + sidePenaltyB);
  });

  return candidates[0];
}

/**
 * A* pathfinder on the airport routing graph.
 * Strongly prefers edges matching controller-specified `viaTaxiways` and avoids runway edges
 * unless `allowRunway` is true.
 */
export function findTaxiRoute(
  graph: RoutingGraph,
  startNodeId: string,
  goalNodeId: string,
  options?: {
    viaTaxiways?: string[];
    allowRunway?: boolean;
  }
): string[] {
  if (startNodeId === goalNodeId) return [startNodeId];
  const goal = graph.nodes.get(goalNodeId);
  if (!goal || !graph.nodes.has(startNodeId)) return [];

  const viaSet = new Set((options?.viaTaxiways ?? []).map((t) => t.toUpperCase()));
  const allowRunway = options?.allowRunway ?? false;

  const open = new Set<string>([startNodeId]);
  const cameFrom = new Map<string, string>();
  const gScore = new Map<string, number>([[startNodeId, 0]]);
  const fScore = new Map<string, number>([
    [startNodeId, distXY(graph.nodes.get(startNodeId)!, goal)],
  ]);

  while (open.size > 0) {
    let current = '';
    let bestF = Infinity;
    for (const id of open) {
      const f = fScore.get(id) ?? Infinity;
      if (f < bestF) {
        bestF = f;
        current = id;
      }
    }
    if (!current) break;
    if (current === goalNodeId) {
      const path: string[] = [current];
      let cur = current;
      while (cameFrom.has(cur)) {
        cur = cameFrom.get(cur)!;
        path.unshift(cur);
      }
      return path;
    }

    open.delete(current);
    const neighbors = graph.edges.get(current) ?? [];
    for (const edge of neighbors) {
      const nextNode = graph.nodes.get(edge.to);
      if (!nextNode) continue;

      // Avoid runway centerline traversal unless explicitly allowed or goal is on runway
      if (edge.isRunway && !allowRunway && edge.to !== goalNodeId) {
        continue;
      }
      // Avoid stepping onto runway_entry nodes unless crossing or goal
      if (
        nextNode.type === 'runway_entry' &&
        !allowRunway &&
        edge.to !== goalNodeId &&
        current !== startNodeId
      ) {
        continue;
      }

      let multiplier = 1.0;
      if (viaSet.size > 0) {
        const edgeTwy = edge.taxiwayName.toUpperCase();
        const matchesExact = viaSet.has(edgeTwy);
        const matchesPrefix = Array.from(viaSet).some(
          (v) => edgeTwy.startsWith(v) || v.startsWith(edgeTwy)
        );
        if (matchesExact) {
          multiplier = 0.45; // Strongly reward specified taxiway
        } else if (matchesPrefix) {
          multiplier = 0.75;
        } else {
          multiplier = 1.85; // Penalize deviating from assigned taxiway
        }
      }

      const tentativeG = (gScore.get(current) ?? Infinity) + edge.weight * multiplier;
      if (tentativeG < (gScore.get(edge.to) ?? Infinity)) {
        cameFrom.set(edge.to, current);
        gScore.set(edge.to, tentativeG);
        fScore.set(edge.to, tentativeG + distXY(nextNode, goal));
        open.add(edge.to);
      }
    }
  }

  // Fallback: retry allowing runway if no pure-taxiway path exists (e.g. north <-> south side)
  if (!allowRunway) {
    return findTaxiRoute(graph, startNodeId, goalNodeId, {
      viaTaxiways: options?.viaTaxiways,
      allowRunway: true,
    });
  }

  return [];
}

export function getAllAirportTaxiwayNames(airport: AirportData): string[] {
  const names = new Set<string>();
  for (const twy of airport.taxiways) {
    if (
      twy.name &&
      !twy.id.startsWith('LEAD_') &&
      !twy.id.startsWith('FAA_TWY_POLY_') &&
      twy.centerline &&
      twy.centerline.length >= 2 &&
      /^[A-Z]{1,2}\d{0,2}$/i.test(twy.name.trim())
    ) {
      names.add(twy.name.trim().toUpperCase());
    }
  }
  return Array.from(names).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
}
