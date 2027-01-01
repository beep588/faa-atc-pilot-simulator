# FAA Pilot Pattern & ATC Ground/Tower Simulator

An interactive 2D web-based aviation trainer built with **React, TypeScript, Vite, Tailwind CSS, and HTML5 Canvas**, powered by live **FAA Aeronautical Information Services (AIS) Open Data** and official **FAA VFR Terminal Area & Sectional Charts**.

## Features

- **Real FAA Map Overlays**:
  - Official **FAA VFR Terminal Area Chart (TAC)** & **FAA VFR Sectional Chart** tiles (`tiles.arcgis.com/tiles/ssFJjBXIUyZDrSYZ`) plus **Esri World Satellite Imagery** and **Dark Radar** mode with adjustable opacity.
  - Live **FAA AIS Open Data ArcGIS GeoJSON** vector layers (`AM_Runway`, `AM_Taxiway`, `AM_Apron`, `AM_Hotspot`) for **KSAN** (default), **KLAX**, **KJFK**, **KORD**, any custom US ICAO code, or local GeoJSON uploads.
- **Pilot Pattern Trainer (Default Mode)**:
  - Fly your own aircraft (`N172SP` Cessna 172) from ramp startup → taxi & hold short → takeoff → left traffic pattern (`Upwind`, `Crosswind`, `Downwind`, `Base`, `Final`) → landing → taxi back to ramp.
  - **3 Progressive Levels**:
    - *Level 1 — Student Solo*: Calm winds, guided pattern overlay, highlighted next radio call.
    - *Level 2 — Busy Tower*: Active airport traffic, stronger winds, mandatory FAA hold-short & takeoff readbacks.
    - *Level 3 — Checkride Pro*: Heavy traffic, crosswind, no pattern guide, and surprise Tower Go-Arounds.
  - **AI Ground & Tower ATC Voice**: Computer Text-to-Speech (`SpeechSynthesis`) with distinct Ground/Tower voices and synthesized Web Audio VHF radio squelch clicks.
  - **Push-to-Talk Mic + Pre-Made Radio Boxes**: Speak into your microphone (`SpeechRecognition`) or click contextual pre-made FAA phraseology boxes.
- **ATC Ground & Tower Controller Mode**:
  - Switch to `ATC` mode in the top bar to control arriving and departing airliners (`SWA89`, `UAL412`, `DAL104`, `N172SP`) with A* taxiway pathfinding, hold-short enforcement, separation/runway incursion monitoring, and **FAA JO 7110.65** phraseology coaching.

## Run Locally

```bash
npm install
npm run dev
```

Open [http://localhost:5173](http://localhost:5173).
