# 🔥 Roast Reader

> Read-only public API that serves movie roasts from the [PlotBurn](https://plotburn.com) platform — powered by Cloudflare Workers & D1.

## Overview

**Roast Reader** is a lightweight Cloudflare Worker that provides a fast, public API for fetching AI-generated movie roasts. It reads from the shared `plotburn-db` D1 database and serves data to the PlotBurn frontend with cursor-based pagination, CORS protection, and built-in rate limiting.

## Tech Stack

| Layer | Technology |
|-------|------------|
| Runtime | [Cloudflare Workers](https://workers.cloudflare.com/) |
| Language | TypeScript |
| Database | [Cloudflare D1](https://developers.cloudflare.com/d1/) (SQLite) |
| Tooling | [Wrangler CLI](https://developers.cloudflare.com/workers/wrangler/) v4.54+ |

## API Endpoints

| Method | Path | Description |
|--------|------|-------------|
| `GET` | `/latest` | Latest movie releases with roasts (sorted by release date) |
| `GET` | `/popular` | Popular movies with roasts (sorted by popularity) |
| `GET` | `/movie/:id` | Detailed info for a specific movie |
| `GET` | `/health` | Health check |

### Query Parameters

| Param | Endpoints | Description | Default |
|-------|-----------|-------------|---------|
| `limit` | `/latest`, `/popular` | Results per page (1–50) | `10` |
| `cursor` | `/latest`, `/popular` | Pagination cursor from previous response | — |
| `region` | All movie endpoints | Streaming provider region code | `IN` |

### Example Request

```bash
curl "https://roast-reader.<your-subdomain>.workers.dev/latest?limit=10&region=US"
```

### Example Response

```json
{
  "section": "latest_releases",
  "limit": 10,
  "next_cursor": "eyJyZWxl...",
  "hasMore": true,
  "movies": [
    {
      "id": 84532,
      "title": "Movie Title",
      "release_date": "2025-01-28",
      "poster_path": "/aosm8NMQ3UyoBVpSxyimorCQykC.jpg",
      "vote_average": 6.8,
      "vote_count": 523,
      "popularity": 2547.12,
      "roast": {
        "headline": "Roast headline",
        "chips": ["chip1", "chip2"],
        "body": "Roast body text"
      },
      "streaming_providers": [
        {
          "id": 8,
          "name": "Netflix",
          "logo": "/pbpMk2JmcoNnQwx5JGpXngfoWtp.jpg",
          "type": "flatrate",
          "link": null
        }
      ],
      "generated_at": 1706543210
    }
  ]
}
```

## Architecture

```
Frontend (plotburn.com)
    │  GET /latest, /popular, /movie/:id
    ▼
┌────────────────┐
│  roast-reader  │  ← read-only Worker (this repo)
└───────┬────────┘
        │  SELECT queries
        ▼
┌────────────────┐
│  plotburn-db   │  ← shared Cloudflare D1
└───────┬────────┘
        │  INSERT / UPDATE
        ▲
┌───────┴────────┐
│ plotburn-movie │  ← write-capable Worker
│ -api           │
└────────────────┘
```

## Getting Started

### Prerequisites

- **Node.js** 18+
- **Wrangler CLI** v4.54+ (`npm install -g wrangler`)
- Cloudflare account with access to the `plotburn-db` D1 database

### Install & Run

```bash
# Install dependencies
npm install

# Login to Cloudflare (first time only)
npx wrangler login

# Start local dev server (port 8877)
npm run dev
```

### Deploy

```bash
npm run deploy
```

## Configuration

Environment variables are set in `wrangler.jsonc`:

| Variable | Description | Default |
|----------|-------------|---------|
| `ALLOWED_ORIGIN` | Frontend domain for CORS | `https://plotburn.com` |
| `MAX_RESULTS` | Max `limit` per request | `50` |
| `MAX_AGE_DAYS` | Reserved for future use | `10` |

## Key Features

- **Cursor-based pagination** — no duplicates, no slow OFFSET scans
- **Two-query strategy** — avoids provider row multiplier issues
- **Rate limiting** — 60 req/min per IP (in-memory, per-isolate)
- **CORS** — configured for production domain + localhost dev
- **Caching** — `Cache-Control` headers (5 min lists, 10 min single movie)
- **Observability** — Cloudflare real-time logs via `npx wrangler tail`

## Image URLs

The API returns raw TMDB image paths. Build full URLs on the frontend:

```js
const poster = `https://image.tmdb.org/t/p/w500${movie.poster_path}`;
const logo   = `https://image.tmdb.org/t/p/w154${provider.logo}`;
```

## Scripts

| Script | Command | Description |
|--------|---------|-------------|
| `npm run dev` | `wrangler dev` | Local dev server on port 8877 |
| `npm run deploy` | `wrangler deploy` | Deploy to Cloudflare Workers |
| `npm run cf-typegen` | `wrangler types` | Generate CF Worker type definitions |

## License

Private — not for redistribution.
