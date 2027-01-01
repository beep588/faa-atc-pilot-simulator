import React, { useRef, useState } from 'react';
import { AirportData, LayerVisibility, SafetyMetrics } from '../types/atc';
import { formatSimTime } from '../utils/geo';
import {
  AlertTriangle,
  Database,
  Layers,
  Pause,
  Play,
  Radar,
  RotateCcw,
  Search,
  ShieldCheck,
  Upload,
  Wind,
} from 'lucide-react';

interface TopHudProps {
  mode: 'PILOT' | 'ATC';
  onSetMode: (mode: 'PILOT' | 'ATC') => void;
  airport: AirportData;
  loadingAirport: boolean;
  simTimeSec: number;
  paused: boolean;
  simSpeed: number;
  metrics: SafetyMetrics;
  layers: LayerVisibility;
  onSelectAirport: (icao: string) => void;
  onUploadGeoJson: (file: File) => void;
  onTogglePause: () => void;
  onSetSimSpeed: (speed: number) => void;
  onResetSim: () => void;
  onToggleLayer: (key: keyof LayerVisibility) => void;
}

const PRESET_ICAOS = ['KSAN', 'KLAX', 'KJFK', 'KORD'];

export const TopHud: React.FC<TopHudProps> = ({
  mode,
  onSetMode,
  airport,
  loadingAirport,
  simTimeSec,
  paused,
  simSpeed,
  metrics,
  layers,
  onSelectAirport,
  onUploadGeoJson,
  onTogglePause,
  onSetSimSpeed,
  onResetSim,
  onToggleLayer,
}) => {
  const [customIcao, setCustomIcao] = useState('');
  const [showLayers, setShowLayers] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const handleCustomSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (customIcao.trim().length >= 3) {
      onSelectAirport(customIcao.trim().toUpperCase());
      setCustomIcao('');
    }
  };

  const scoreColor =
    metrics.score >= 85
      ? 'text-emerald-400'
      : metrics.score >= 65
      ? 'text-amber-400'
      : 'text-rose-400';

  return (
    <header className="h-14 shrink-0 bg-[#090f18] border-b border-slate-800/90 px-3 flex items-center justify-between gap-3 z-20">
      {/* Left: Branding + Airport Selector */}
      <div className="flex items-center gap-3 min-w-0">
        <div className="flex items-center gap-2 shrink-0">
          <div className="w-8 h-8 rounded-lg bg-emerald-500/15 border border-emerald-500/40 flex items-center justify-center">
            <Radar className="w-4 h-4 text-emerald-400" />
          </div>
          <div className="leading-tight hidden xl:block">
            <div className="text-xs font-bold tracking-wider text-slate-100 uppercase">
              {mode === 'PILOT' ? 'Pilot Pattern Trainer' : 'FAA ATC Ground & Tower'}
            </div>
            <div className="text-[10px] font-mono-atc text-slate-400">
              {airport.name}
            </div>
          </div>
        </div>

        {/* Pilot vs ATC Mode Switch */}
        <div className="flex items-center bg-slate-900/90 border border-slate-800 rounded-lg p-0.5 shrink-0">
          <button
            onClick={() => onSetMode('PILOT')}
            className={`px-2 py-1 rounded-md text-[10px] font-mono-atc font-bold transition ${
              mode === 'PILOT'
                ? 'bg-yellow-400/20 text-yellow-300 border border-yellow-400/40'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            PILOT
          </button>
          <button
            onClick={() => onSetMode('ATC')}
            className={`px-2 py-1 rounded-md text-[10px] font-mono-atc font-bold transition ${
              mode === 'ATC'
                ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            ATC
          </button>
        </div>

        {/* Airport Preset Selector */}
        <div className="flex items-center bg-slate-900/90 border border-slate-800 rounded-lg p-0.5">
          {PRESET_ICAOS.map((code) => (
            <button
              key={code}
              onClick={() => onSelectAirport(code)}
              disabled={loadingAirport}
              className={`px-2 py-1 rounded-md text-[11px] font-mono-atc font-semibold transition ${
                airport.icao === code
                  ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/40'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {code}
            </button>
          ))}
        </div>

        {/* Custom US Airport Search (Any 3- or 4-letter FAA/ICAO code) */}
        <form onSubmit={handleCustomSubmit} className="flex items-center gap-1 shrink-0">
          <div className="relative flex items-center">
            <Search className="w-3 h-3 text-slate-400 absolute left-2 pointer-events-none" />
            <input
              type="text"
              value={customIcao}
              onChange={(e) => setCustomIcao(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))}
              placeholder="Any code (KSFO)..."
              maxLength={4}
              disabled={loadingAirport}
              className="w-28 sm:w-32 pl-6 pr-2 py-1 rounded-l-md bg-slate-900 border border-slate-700 text-[11px] font-mono-atc text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-cyan-400"
            />
            <button
              type="submit"
              disabled={loadingAirport || customIcao.trim().length < 3}
              className="px-2 py-1 rounded-r-md bg-cyan-500/20 hover:bg-cyan-500/35 disabled:opacity-40 border border-l-0 border-cyan-500/45 text-[10px] font-mono-atc font-bold text-cyan-200 transition"
              title="Load Any US Airport from FAA Database"
            >
              GO
            </button>
          </div>
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            className="hidden sm:inline-flex p-1.5 rounded-md bg-slate-900 hover:bg-slate-800 border border-slate-800 text-slate-400 hover:text-slate-200 transition"
            title="Load Local GeoJSON Airport File"
          >
            <Upload className="w-3.5 h-3.5" />
          </button>
          <input
            ref={fileRef}
            type="file"
            accept=".geojson,.json"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) onUploadGeoJson(f);
              e.target.value = '';
            }}
          />
        </form>

        {/* FAA Data Source Badge */}
        <div
          className={`hidden xl:flex items-center gap-1.5 px-2 py-1 rounded-md border text-[10px] font-mono-atc whitespace-nowrap shrink-0 ${
            airport.source === 'FAA_ARCGIS_LIVE'
              ? 'bg-emerald-500/10 border-emerald-500/35 text-emerald-300'
              : airport.source === 'CUSTOM_GEOJSON'
              ? 'bg-violet-500/10 border-violet-500/35 text-violet-300'
              : 'bg-sky-500/10 border-sky-500/35 text-sky-300'
          }`}
          title={
            airport.faaLayerCounts
              ? `Live FAA AIS ArcGIS: ${airport.faaLayerCounts.runways} RWY, ${airport.faaLayerCounts.taxiways} TWY, ${airport.faaLayerCounts.aprons} Aprons, ${airport.faaLayerCounts.hotspots} HotSpots`
              : 'Built-in WGS84 FAA Airport Surface Dataset'
          }
        >
          <Database className="w-3 h-3" />
          <span>
            {loadingAirport
              ? 'LOADING FAA...'
              : airport.source === 'FAA_ARCGIS_LIVE'
              ? 'FAA AIS LIVE'
              : airport.source === 'CUSTOM_GEOJSON'
              ? 'CUSTOM GEOJSON'
              : 'FAA WGS84 LOCAL'}
          </span>
        </div>
      </div>

      {/* Center: ATIS / Wind / Active Runway / Clock */}
      <div className="hidden lg:flex items-center gap-2.5 px-3 py-1 rounded-lg bg-slate-900/75 border border-slate-800/80 text-[11px] font-mono-atc whitespace-nowrap shrink-0">
        <span className="text-amber-300 font-semibold">ATIS {airport.atisCode}</span>
        <span className="text-slate-600">|</span>
        <span className="flex items-center gap-1 text-slate-300">
          <Wind className="w-3 h-3 text-cyan-400" />
          {String(airport.wind.directionDeg).padStart(3, '0')}@{airport.wind.speedKts}KT
        </span>
        <span className="text-slate-600">|</span>
        <span className="text-emerald-300 font-semibold">RWY {airport.activeRunway}</span>
        <span className="text-slate-600">|</span>
        <span className="text-slate-300">{formatSimTime(simTimeSec)}</span>
      </div>

      {/* Right: Sim Controls, Layer Menu, Safety Score */}
      <div className="flex items-center gap-2 shrink-0">
        {/* Sim Speed & Pause */}
        <div className="flex items-center bg-slate-900 border border-slate-800 rounded-lg p-0.5">
          <button
            onClick={onTogglePause}
            className={`p-1.5 rounded-md transition ${
              paused
                ? 'bg-amber-500/20 text-amber-300'
                : 'text-slate-300 hover:bg-slate-800'
            }`}
            title={paused ? 'Resume Simulation' : 'Pause Simulation'}
          >
            {paused ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
          </button>
          {[1, 2, 4, 8].map((spd) => (
            <button
              key={spd}
              onClick={() => onSetSimSpeed(spd)}
              className={`px-1.5 py-1 rounded-md text-[11px] font-mono-atc transition ${
                simSpeed === spd && !paused
                  ? 'bg-emerald-500/20 text-emerald-300 font-bold'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {spd}x
            </button>
          ))}
          <button
            onClick={onResetSim}
            className="p-1.5 rounded-md text-slate-400 hover:text-slate-200 hover:bg-slate-800 transition"
            title="Reset Traffic"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Layers Popover */}
        <div className="relative">
          <button
            onClick={() => setShowLayers((s) => !s)}
            className={`flex items-center gap-1 px-2 py-1.5 rounded-lg border text-[11px] font-medium transition ${
              showLayers
                ? 'bg-cyan-500/20 border-cyan-500/40 text-cyan-300'
                : 'bg-slate-900 border-slate-800 text-slate-300 hover:bg-slate-800'
            }`}
          >
            <Layers className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Layers</span>
          </button>
          {showLayers && (
            <div className="absolute right-0 mt-1.5 w-48 bg-slate-950 border border-slate-700 rounded-lg shadow-2xl p-2 z-50 space-y-1">
              {(
                [
                  ['hotspots', 'FAA Hot Spots'],
                  ['taxiways', 'Taxiways & Centerlines'],
                  ['holdShort', 'Hold-Short Bars'],
                  ['aprons', 'Aprons & Terminals'],
                  ['labels', 'Surface Labels'],
                  ['radarRings', 'Radar Range Rings'],
                  ['routingGraph', 'Routing Graph Overlay'],
                ] as [keyof LayerVisibility, string][]
              ).map(([key, label]) => (
                <label
                  key={key}
                  className="flex items-center justify-between px-2 py-1 rounded hover:bg-slate-900 cursor-pointer text-xs text-slate-300"
                >
                  <span>{label}</span>
                  <input
                    type="checkbox"
                    checked={layers[key]}
                    onChange={() => onToggleLayer(key)}
                    className="accent-cyan-400"
                  />
                </label>
              ))}
            </div>
          )}
        </div>

        {/* Safety & Efficiency Score Badge */}
        <div className="flex items-center gap-2 px-2.5 py-1 rounded-lg bg-slate-900 border border-slate-800 font-mono-atc">
          {metrics.activeAlerts.length > 0 ? (
            <AlertTriangle className="w-4 h-4 text-rose-400 animate-pulse" />
          ) : (
            <ShieldCheck className="w-4 h-4 text-emerald-400" />
          )}
          <div className="leading-none">
            <div className={`text-sm font-bold ${scoreColor}`}>{metrics.score}</div>
            <div className="text-[9px] text-slate-400">SAFETY</div>
          </div>
        </div>
      </div>
    </header>
  );
};
