import { Aircraft, AirportData, ParsedCommand } from '../types/atc';
import { getAllAirportTaxiwayNames } from './routingGraph';

const PHONETIC_MAP: Record<string, string> = {
  alpha: 'A',
  alfa: 'A',
  bravo: 'B',
  charlie: 'C',
  delta: 'D',
  echo: 'E',
  foxtrot: 'F',
  golf: 'G',
  hotel: 'H',
  india: 'I',
  juliet: 'J',
  juliett: 'J',
  kilo: 'K',
  lima: 'L',
  mike: 'M',
  november: 'N',
  oscar: 'O',
  papa: 'P',
  quebec: 'Q',
  romeo: 'R',
  sierra: 'S',
  tango: 'T',
  uniform: 'U',
  victor: 'V',
  whiskey: 'W',
  xray: 'X',
  yankee: 'Y',
  zulu: 'Z',
};

const SPOKEN_DIGITS: Record<string, string> = {
  zero: '0',
  one: '1',
  two: '2',
  three: '3',
  tree: '3',
  four: '4',
  five: '5',
  fife: '5',
  six: '6',
  seven: '7',
  eight: '8',
  nine: '9',
  niner: '9',
};

const AIRLINE_PREFIX_MAP: Record<string, string> = {
  united: 'UAL',
  southwest: 'SWA',
  delta: 'DAL',
  american: 'AAL',
  alaska: 'ASA',
  skywest: 'SKW',
  fedex: 'FDX',
  jetblue: 'JBU',
  cessna: 'N',
  november: 'N',
};

function normalizeSpokenNumbers(input: string): string {
  // Replace sequences like "two seven" -> "27", "zero niner" -> "09", "bravo five" -> "B5"
  let out = input;
  for (const [word, digit] of Object.entries(SPOKEN_DIGITS)) {
    out = out.replace(new RegExp(`\\b${word}\\b`, 'gi'), digit);
  }
  // Collapse space between single digits after runway/taxiway keywords: "runway 2 7" -> "runway 27"
  out = out.replace(/\b(runway|rwy)\s+(\d)\s+(\d)([LRC]?)\b/gi, '$1 $2$3$4');
  return out;
}

export function extractTaxiwayToken(token: string): string | null {
  const clean = token.replace(/[^a-zA-Z0-9]/g, '').toLowerCase();
  if (!clean) return null;
  if (PHONETIC_MAP[clean]) return PHONETIC_MAP[clean];
  if (/^[a-z]\d{0,2}$/.test(clean)) return clean.toUpperCase();
  // Handle "bravo5"
  for (const [word, letter] of Object.entries(PHONETIC_MAP)) {
    if (clean.startsWith(word) && /^\d{1,2}$/.test(clean.slice(word.length))) {
      return `${letter}${clean.slice(word.length)}`;
    }
  }
  return null;
}

/**
 * Parses standard FAA ATC text or voice phraseology and checks FAA JO 7110.65 rules.
 */
export function parseAtcCommand(
  rawText: string,
  aircraftList: Aircraft[],
  airport: AirportData,
  fallbackSelectedCallsign?: string | null
): ParsedCommand {
  const raw = rawText.trim();
  const normalized = normalizeSpokenNumbers(raw);
  const lower = normalized.toLowerCase();
  const coachingTips: ParsedCommand['coachingTips'] = [];

  // 1. Identify callsign
  let callsign: string | null = null;
  let callsignAtStart = false;

  for (const ac of aircraftList) {
    const csLower = ac.callsign.toLowerCase();
    const spokenLower = ac.spokenCallsign.toLowerCase();
    if (lower.includes(csLower)) {
      callsign = ac.callsign;
      callsignAtStart = lower.startsWith(csLower);
      break;
    }
    if (lower.includes(spokenLower)) {
      callsign = ac.callsign;
      callsignAtStart = lower.startsWith(spokenLower);
      break;
    }
  }

  // Try matching airline word + flight number (e.g. "Southwest 89" -> SWA89)
  if (!callsign) {
    for (const [airlineWord, icaoPrefix] of Object.entries(AIRLINE_PREFIX_MAP)) {
      const m = lower.match(new RegExp(`\\b${airlineWord}\\s*(\\d{1,4}[a-z]{0,2})\\b`, 'i'));
      if (m) {
        const candidate = `${icaoPrefix}${m[1].toUpperCase()}`;
        const found = aircraftList.find((a) => a.callsign.toUpperCase() === candidate);
        if (found) {
          callsign = found.callsign;
          callsignAtStart = lower.startsWith(airlineWord);
          break;
        }
      }
    }
  }

  if (!callsign && fallbackSelectedCallsign) {
    callsign = fallbackSelectedCallsign;
    coachingTips.push({
      message: `Include the aircraft callsign (${fallbackSelectedCallsign}) at the beginning of your transmission.`,
      ruleRef: 'JO 7110.65 2-4-20',
      severity: 'warning',
    });
  } else if (callsign && !callsignAtStart) {
    coachingTips.push({
      message: 'State the aircraft callsign first before issuing the clearance.',
      ruleRef: 'JO 7110.65 2-4-20',
      severity: 'warning',
    });
  }

  // Deprecated phraseology check
  if (lower.includes('position and hold')) {
    coachingTips.push({
      message: 'Deprecated phraseology: Use "Line up and wait" instead of "Position and hold".',
      ruleRef: 'JO 7110.65 3-9-4',
      severity: 'warning',
    });
  }

  // Extract runway number if mentioned
  const rwyMatch = normalized.match(/\b(?:runway|rwy)\s*(\d{1,2}[LRC]?)\b/i);
  const runway = rwyMatch ? rwyMatch[1].toUpperCase().padStart(rwyMatch[1].length === 1 ? 2 : rwyMatch[1].length, '0') : undefined;

  // Extract hold short runway
  const hsMatch = normalized.match(/\bhold\s+short(?:\s+of)?\s+(?:runway|rwy)\s*(\d{1,2}[LRC]?)\b/i);
  const holdShortRunway = hsMatch
    ? hsMatch[1].toUpperCase().padStart(hsMatch[1].length === 1 ? 2 : hsMatch[1].length, '0')
    : undefined;

  // Extract gate if mentioned
  const gateMatch = normalized.match(/\b(?:gate|ramp|spot|terminal\s*\d?\s*gate?)\s*([a-zA-Z]{0,2}\d{1,3})\b/i);
  const gate = gateMatch ? gateMatch[1].toUpperCase() : undefined;

  // Extract "via ..." taxiways
  const viaTaxiways: string[] = [];
  const viaMatch = normalized.match(/\bvia\s+([^,.]+?)(?:\s*,|\s+hold|\s+cross|\s+contact|$)/i);
  if (viaMatch) {
    const tokens = viaMatch[1].split(/[\s,]+/);
    for (let i = 0; i < tokens.length; i++) {
      const tok = tokens[i];
      if (!tok || /^(and|then|to|taxiway|twy)$/i.test(tok)) continue;
      // Handle "Bravo 5" -> "B5"
      const letter = PHONETIC_MAP[tok.toLowerCase()];
      if (letter && i + 1 < tokens.length && /^\d{1,2}$/.test(tokens[i + 1])) {
        viaTaxiways.push(`${letter}${tokens[i + 1]}`);
        i++;
        continue;
      }
      const extracted = extractTaxiwayToken(tok);
      if (extracted) viaTaxiways.push(extracted);
    }
  }

  // Validate taxiways against airport
  if (viaTaxiways.length > 0) {
    const validTwys = new Set(getAllAirportTaxiwayNames(airport));
    const invalid = viaTaxiways.filter((t) => !validTwys.has(t));
    if (invalid.length > 0) {
      coachingTips.push({
        message: `Taxiway ${invalid.join(', ')} does not exist at ${airport.icao}. Valid taxiways: ${Array.from(validTwys).slice(0, 8).join(', ')}.`,
        ruleRef: 'JO 7110.65 3-7-2',
        severity: 'error',
      });
    }
  }

  // 2. Determine Clearance Action
  let action: ParsedCommand['action'] = null;

  if (/\b(go\s+around|missed\s+approach)\b/i.test(lower)) {
    action = 'GO_AROUND';
  } else if (/\bcleared\s+(?:for\s+)?take\s*off\b/i.test(lower)) {
    action = 'CLEARED_TAKEOFF';
    if (!runway) {
      coachingTips.push({
        message: 'Always state the runway designator when issuing takeoff clearance (e.g., "Runway 27, cleared for takeoff").',
        ruleRef: 'JO 7110.65 3-9-9',
        severity: 'warning',
      });
    }
  } else if (/\bcleared\s+to\s+land\b/i.test(lower)) {
    action = 'CLEARED_LAND';
    if (!runway) {
      coachingTips.push({
        message: 'State the runway number with landing clearance (e.g., "Runway 27, cleared to land").',
        ruleRef: 'JO 7110.65 3-10-5',
        severity: 'warning',
      });
    }
  } else if (/\b(line\s+up\s+and\s+wait|position\s+and\s+hold)\b/i.test(lower)) {
    action = 'LINE_UP_WAIT';
    if (!runway) {
      coachingTips.push({
        message: 'Include runway designator before "line up and wait".',
        ruleRef: 'JO 7110.65 3-9-4',
        severity: 'warning',
      });
    }
  } else if (/\bcross\s+(?:runway|rwy)\b/i.test(lower)) {
    action = 'CROSS_RUNWAY';
  } else if (/\bhold\s+position\b/i.test(lower)) {
    action = 'HOLD_POSITION';
  } else if (/\b(continue\s+taxi|resume\s+taxi)\b/i.test(lower)) {
    action = 'CONTINUE_TAXI';
  } else if (/\btaxi\b/i.test(lower)) {
    if (gate || /\b(gate|ramp|terminal|parking|apron)\b/i.test(lower)) {
      action = 'TAXI_TO_GATE';
    } else {
      action = 'TAXI_TO_RUNWAY';
      if (!runway) {
        coachingTips.push({
          message: 'Specify the destination runway in taxi instructions (e.g., "Taxi to runway 27 via Bravo").',
          ruleRef: 'JO 7110.65 3-7-2',
          severity: 'warning',
        });
      }
    }
  } else if (/\bhold\s+short\b/i.test(lower)) {
    action = 'HOLD_SHORT';
  }

  return {
    raw,
    callsign,
    action,
    runway,
    gate,
    viaTaxiways,
    holdShortRunway,
    coachingTips,
  };
}

/**
 * Formats a taxiway letter/code into spoken FAA phonetics for pilot readback
 */
export function taxiwayToPhonetic(twy: string): string {
  const rev: Record<string, string> = {
    A: 'Alpha',
    B: 'Bravo',
    C: 'Charlie',
    D: 'Delta',
    E: 'Echo',
    F: 'Foxtrot',
    G: 'Golf',
    H: 'Hotel',
    J: 'Juliet',
    K: 'Kilo',
    L: 'Lima',
    M: 'Mike',
    N: 'November',
    P: 'Papa',
    Q: 'Quebec',
    R: 'Romeo',
    S: 'Sierra',
    T: 'Tango',
    U: 'Uniform',
    V: 'Victor',
    W: 'Whiskey',
    X: 'X-ray',
    Y: 'Yankee',
    Z: 'Zulu',
  };
  const upper = twy.toUpperCase();
  const letter = rev[upper[0]] ?? upper[0];
  const rest = upper.slice(1);
  return rest ? `${letter} ${rest}` : letter;
}

export function runwayToSpoken(rwy: string): string {
  return rwy
    .toUpperCase()
    .split('')
    .map((ch) => {
      if (ch === 'L') return 'Left';
      if (ch === 'R') return 'Right';
      if (ch === 'C') return 'Center';
      if (ch === '9') return 'niner';
      return ch;
    })
    .join(' ');
}
