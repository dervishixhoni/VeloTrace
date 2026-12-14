# VeloTrace

Cycling route builder and Google Maps-to-GPX converter with elevation profiling, climb analysis, and Google Drive route storage.

## Features

- **Interactive Route Map**: Click to place waypoints on Google Maps (`Satellite`, `Terrain`, or `Roadmap`), drag markers to adjust, reorder stops, reverse direction, or close a loop back to the start.
- **Direct Trail Segments**: Right-click on desktop (or long-press on mobile) to add straight-line **Direct Trail** segments for off-road paths that Google Maps routing does not map.
- **Walk / Path & Drive / Road Modes**: Defaults to walking/path routing with a quick toggle to driving/road routing.
- **Google Maps & GPX Import**: Paste full or shortened Google Maps route links (`maps.app.goo.gl`, `goo.gl`) or import existing `.gpx` files.
- **Elevation Profile & Climb Detection**: Samples elevation via Google Elevation API with automatic fallback to Open-Meteo (Copernicus DEM), Open-Elevation, and OpenTopoData. Switch between **Raw DEM**, **Balanced**, and **Smooth** distance-weighted Gaussian smoothing.
- **GPX 1.1 Export**: Export cleaned, elevation-enriched GPX files in Standard (~360 points) or High (~600 points) track density.
- **Google Drive Sync & Completion Log**: Connects with the `drive.file` scope to store paired `.json` and `.gpx` route files in a `VeloTrace Routes` folder, with **All / Planned / Completed** filters, completion dates, and personal post-ride notes.
- **Optional AI Route Analysis**: When `AI_API_KEY`, `AI_BASE_URL`, and `AI_MODEL` are all configured on the server, analyzes saved routes via an OpenAI-compatible endpoint (e.g., OpenRouter) and caches the briefing in Google Drive. Omitting any variable disables and hides all AI features.
- **Shareable Route Links**: Encodes waypoints, `routed`/`direct` segment flags, travel mode, and loop settings into a compact `?r=` URL from the top navigation bar.
- **Responsive & Adaptive UI**: Automatically follows system light/dark mode (`prefers-color-scheme`) while keeping map tiles clear, with a mobile-friendly slide-up elevation sheet.

## Tech Stack

- **Frontend**: React 19, TypeScript, Vite, Tailwind CSS v4, `@vis.gl/react-google-maps`, `motion`, `lucide-react`
- **Backend**: Node.js + Express (`server.ts`) for runtime config injection, Google Maps shortlink resolution, elevation fallback caching, optional encrypted-cookie Drive OAuth sessions, and optional AI route analysis proxy
- **Storage / Auth**: Google Drive API (`drive.file`), Firebase Auth popup fallback or server-side OAuth 2.0

## Environment Variables

Copy `.env.example` to `.env` and configure:

| Variable | Required | Description |
| --- | --- | --- |
| `VITE_GOOGLE_MAPS_API_KEY` | Yes | Google Maps Platform API key with Maps JS, Places (New), Routes/Directions, and Elevation enabled |
| `DRIVE_OAUTH_CLIENT_ID` | No | OAuth 2.0 client ID for persistent server-side Google Drive sessions |
| `DRIVE_OAUTH_CLIENT_SECRET` | No | OAuth 2.0 client secret matching `DRIVE_OAUTH_CLIENT_ID` |
| `DRIVE_SESSION_KEY` | No | 32 random bytes, base64-encoded (`openssl rand -base64 32`) used to encrypt the Drive session cookie |
| `AI_API_KEY` | No | API key for an OpenAI-compatible provider; must be set with `AI_BASE_URL` and `AI_MODEL` |
| `AI_BASE_URL` | No | Base URL for an OpenAI-compatible `/chat/completions` endpoint; must be set with `AI_API_KEY` and `AI_MODEL` |
| `AI_MODEL` | No | Model identifier sent to the AI provider; must be set with `AI_API_KEY` and `AI_BASE_URL` |

If the optional `DRIVE_*` variables are omitted, Google Drive sign-in falls back to Firebase popup authentication using `firebase-applet-config.json`.

## Local Development

```bash
npm install
npm run dev
```

The server listens on `http://localhost:3000` by default (configurable via `PORT`).

## Scripts

- `npm run dev` — Run Express + Vite development server
- `npm run build` — Build frontend assets into `dist/`
- `npm run start` — Serve production build with `node server.ts`
- `npm run lint` — Type-check with `tsc --noEmit`

## Deployment

A multi-stage `Dockerfile` and Cloud Run workflow (`.github/workflows/deploy.yml`) are included. In production, `server.ts` serves `dist/` and injects `VITE_GOOGLE_MAPS_API_KEY` at request time from the runtime environment so the key is not baked into built static assets.
