# Roast Reader - Deployment Guide

## Overview

Read-only Cloudflare Worker that provides public API access to movie roasts from the shared D1 database (`plotburn-db`) with cursor-based pagination.

## Prerequisites

- Node.js 18+
- Wrangler CLI v4.54+ (`npm install -g wrangler`)
- Cloudflare account (same account that owns `plotburn-db`)

## D1 Database Binding

This worker binds to the **existing** `plotburn-db` D1 database from `plotburn-movie-api`.

The D1 configuration is already set in `wrangler.jsonc`:
```jsonc
{
  "binding": "DB",
  "database_name": "plotburn-db",
  "database_id": "2000dfe6-c130-4ef1-82b1-177d88e6435e",
  "preview_database_id": "2000dfe6-c130-4ef1-82b1-177d88e6435e",
  "remote": true
}
```

**Important:** 
- No new D1 database is created - this worker reads from the same D1
- `"remote": true` allows development access to the production database
- Only performs SELECT queries (read-only access)

## Setup

```bash
cd roast-reader

# Install dependencies
npm install

# Login to Cloudflare (if not already)
npx wrangler login
```

## Configuration

Edit `wrangler.jsonc` to set your frontend domain and environment variables:

```jsonc
"vars": {
  "ALLOWED_ORIGIN": "https://plotburn.com",
  "MAX_RESULTS": 50,
  "MAX_AGE_DAYS": 10
}
```

| Variable | Description | Default |
|----------|-------------|---------|
| `ALLOWED_ORIGIN` | Frontend domain allowed by CORS | `https://plotburn.com` |
| `MAX_RESULTS` | Maximum `limit` per request | `50` |
| `MAX_AGE_DAYS` | Reserved for future use | `10` |

**Note:** The `compatibility_date` in `wrangler.jsonc` is set to `2024-01-01`. This controls which Cloudflare Workers runtime features are available. Update it when adopting newer runtime behaviors.

> **Known issue:** `MAX_RESULTS` and `MAX_AGE_DAYS` are declared in config but not currently referenced in code. The limit cap is hardcoded to 50 in `src/index.ts`. See [Production Readiness](#production-readiness) for details.

## Available Scripts

| Script | Command | Description |
|--------|---------|-------------|
| `npm run dev` | `wrangler dev` | Start local dev server on port 8877 |
| `npm run deploy` | `wrangler deploy` | Deploy to Cloudflare Workers |
| `npm run cf-typegen` | `wrangler types` | Generate Cloudflare Worker type definitions |

## Local Development

```bash
npm run dev
```

Test locally:
```bash
# Latest releases
curl http://localhost:8877/latest?limit=5

# Popular movies
curl http://localhost:8877/popular?limit=5

# Specific movie
curl http://localhost:8877/movie/123

# Health check
curl http://localhost:8877/health
```

## Deploy

```bash
npm run deploy
```

Your worker will be available at:
```
https://roast-reader.<your-subdomain>.workers.dev
```

## API Endpoints

### GET /latest

Returns latest movie releases with roasts, sorted by release date (newest first).

**Query Parameters:**
- `limit` (optional): Number of results (1-50, default: 10)
- `cursor` (optional): Pagination cursor from previous response
- `region` (optional): Streaming provider region (default: 'IN')

**Example:**
```bash
curl "https://roast-reader.workers.dev/latest?limit=10&region=US"
```

**Response:**
```json
{
  "section": "latest_releases",
  "limit": 10,
  "next_cursor": "eyJyZWxlYXNlX2RhdGUiOiIyMDI1LTAxLTI4IiwibW92aWVfaWQiOjg0NTMyfQ==",
  "hasMore": true,
  "movies": [
    {
      "id": 84532,
      "title": "Movie Title",
      "release_date": "2025-01-28",
      "poster_path": "/aosm8NMQ3UyoBVpSxyimorCQykC.jpg",
      "vote_average": 6.8,
      "vote_count": 523,
      "popularity": 2547.123,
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

### GET /popular

Returns popular movies with roasts, sorted by popularity score.

**Query Parameters:** Same as `/latest`

**Response:** Same structure as `/latest` with `"section": "popular"`

### GET /movie/:id

Returns detailed information for a specific movie.

**Query Parameters:**
- `region` (optional): Streaming provider region (default: 'IN')

**Example:**
```bash
curl "https://roast-reader.workers.dev/movie/84532?region=US"
```

**Response:**
```json
{
  "id": 84532,
  "title": "Movie Title",
  "release_date": "2025-01-28",
  "poster_path": "/aosm8NMQ3UyoBVpSxyimorCQykC.jpg",
  ...
}
```

### GET /health

Health check endpoint.

**Response:**
```json
{
  "status": "ok"
}
```

## Pagination

The API uses cursor-based pagination for stable, efficient infinite scroll:

1. **Initial request:**
   ```bash
   GET /latest?limit=10
   ```
   Response includes `next_cursor` if there are more results.

2. **Load more:**
   ```bash
   GET /latest?limit=10&cursor=<next_cursor>
   ```
   Use the `next_cursor` from the previous response.

3. **Check hasMore:**
   - `hasMore: true` - More results available
   - `hasMore: false` - End of results

**Benefits:**
- No duplicate entries when new data arrives
- No slow OFFSET scans
- Stable pagination even with concurrent writes

## Image URLs

The API returns **raw image paths only** (e.g., `/abc.jpg`). Construct full URLs in your frontend:

```javascript
const posterUrl = `https://image.tmdb.org/t/p/w500${movie.poster_path}`;
const logoUrl = `https://image.tmdb.org/t/p/w154${provider.logo}`;
```

**Available sizes:**
- **Posters**: w92, w154, w185, w342, w500, w780, original
- **Logos**: w45, w92, w154, w185, w300, w500, original

## Rate Limiting

- **Limit:** 60 requests per minute per IP
- **Response:** `429 Too Many Requests` with `Retry-After: 60` header
- **Scope:** In-memory per worker isolate (resets on worker restart)

**Important limitations:**
- Rate limits are **per-isolate**, not globally distributed. Cloudflare Workers run across many isolates, so a single IP may exceed 60 req/min total if requests hit different isolates or edge locations.
- Expired rate limit entries are overwritten on the next request from the same IP, but IPs that never return leave stale entries in memory. This is mitigated by the short lifetime of worker isolates.
- For stricter global rate limiting, consider Cloudflare Rate Limiting Rules (dashboard) or Durable Objects.

## CORS

- Allows configured `ALLOWED_ORIGIN` (exact match)
- Allows `http://localhost:<port>` and `http://127.0.0.1:<port>` for development
- Preflight supported with `OPTIONS` requests (returns `204 No Content`)
- Allowed methods: `GET`, `OPTIONS`
- Allowed headers: `Content-Type`
- Preflight cache: 24 hours (`Access-Control-Max-Age: 86400`)

**Fallback behavior:** When the `Origin` header doesn't match any allowed origin, the response still includes `Access-Control-Allow-Origin` set to the configured `ALLOWED_ORIGIN`. The browser will reject the response if the requesting origin doesn't match, but the API does not block the request server-side.

## Caching

- **List endpoints** (`/latest`, `/popular`): 5 minutes
- **Individual movie** (`/movie/:id`): 10 minutes
- **Health check**: No cache

Responses include `Cache-Control: public, max-age=<seconds>` headers.

## Observability

Cloudflare observability is enabled in `wrangler.jsonc`:
```jsonc
"observability": {
  "enabled": true
}
```

This provides:
- **Real-time logs** via `npx wrangler tail` (streams live worker logs)
- **Logs and analytics** in the Cloudflare dashboard under Workers > roast-reader
- `console.error()` calls for internal server errors and `console.warn()` for invalid cursors / malformed roast JSON are captured automatically

## Architecture

```
┌─────────────────┐     
│   Frontend      │     
│   (public)      │     
└────────┬────────┘     
         │ GET /latest, /popular, /movie/:id
         ▼
┌─────────────────┐     
│  roast-reader   │ (read-only)
│  Worker         │     
└────────┬────────┘     
         │ SELECT queries only
         ▼
┌─────────────────┐
│   plotburn-db   │ (D1 Database)
│   (shared)      │
└────────┬────────┘
         │ INSERT/UPDATE
         ▲
┌────────┴────────┐
│ plotburn-movie  │ (write-capable)
│ -api Worker     │
└─────────────────┘
```

## Performance

- **Cursor Pagination:** Index-optimized, no slow OFFSET scans
- **Two-query Strategy:** Separates pagination from data fetching to prevent provider multiplier issues
- **Indexes Used:**
  - `idx_movies_release_date` for `/latest`
  - `idx_movies_popularity` for `/popular`
- **No COUNT queries:** Determines `hasMore` by fetching limit+1

## Troubleshooting

### "Internal server error" in local dev

Ensure D1 remote binding is enabled:
```jsonc
"d1_databases": [{
  "remote": true
}]
```

### Rate limit errors

Rate limits reset every minute. Wait 60 seconds or increase `RATE_LIMIT` constant in code.

### No results returned

Check that:
1. Movies have `poster_path IS NOT NULL`
2. Roasts have `is_active = 1`
3. For `/popular`, movies are in `movie_categories` table

### No streaming providers in response

- Verify `streaming_providers` table has rows for the requested region
- Default region is `IN` (India). Pass `?region=US` to test other regions
- Providers are LEFT JOINed, so movies still appear without providers

### Cursor pagination issues

- Invalid or expired cursors log a warning and reset to the first page
- Cursors are Base64-encoded JSON; tampering will trigger a reset
- Use `npx wrangler tail` to see cursor decode warnings in real time

### Deployment fails

- Verify Wrangler v4.54+ is installed: `npx wrangler --version`
- Ensure `compatibility_date` in `wrangler.jsonc` is valid
- Check that the D1 database ID matches your Cloudflare account

## Security

- ✅ Read-only operations (SELECT only)
- ✅ Rate limiting to prevent abuse
- ✅ Input validation (limit clamped 1-50)
- ✅ CORS protection
- ✅ No authentication required (public API)
- ✅ Observability enabled for monitoring
- ✅ Error responses do not leak internal details
- ⚠️ Rate limiting is per-isolate, not globally enforced (see [Rate Limiting](#rate-limiting))
- ⚠️ SQL `IN` clause uses string interpolation for movie IDs in the second query of list endpoints. Values originate from a prior D1 query and are guaranteed integers, but this is not parameterized. D1 does not support array parameter binding, making this the standard pattern.

## Production Readiness

### What's ready

- Core API endpoints are functional and tested manually
- Cursor-based pagination is correctly implemented with keyset approach
- Two-query strategy prevents provider row multiplier issues
- Error handling covers all paths (rate limit, method, not found, internal)
- CORS is properly configured for the production domain
- Cache-Control headers are set appropriately
- Observability is enabled

### Known issues to address

| Issue | Severity | Details |
|-------|----------|---------|
| No automated tests | Medium | No unit or integration tests exist. Consider adding tests for cursor encoding/decoding, `groupRowsIntoMovies`, and endpoint responses. |
| `MAX_RESULTS` env var unused | Low | `Env` interface declares it and wrangler.jsonc defines it as `50`, but `src/index.ts:148` hardcodes `Math.min(..., 50)`. Should use `env.MAX_RESULTS`. |
| `MAX_AGE_DAYS` env var unused | Low | Defined in wrangler.jsonc but not referenced anywhere in code. Either use it or remove it. |
| Rate limiting per-isolate only | Low | See [Rate Limiting](#rate-limiting) section. Sufficient for basic abuse prevention but not strict enforcement. |
| No custom domain configured | Info | Worker serves from `roast-reader.<subdomain>.workers.dev`. Configure a custom domain via Cloudflare dashboard if needed. |

## Pre-deployment Checklist

- [ ] `ALLOWED_ORIGIN` in `wrangler.jsonc` is set to your production frontend domain
- [ ] `npm install` completed successfully
- [ ] `npx wrangler login` authenticated to the correct Cloudflare account
- [ ] D1 database `plotburn-db` exists and is accessible from the account
- [ ] Required database indexes exist:
  - `idx_movies_release_date` on `movies(release_date)`
  - `idx_movies_popularity` on `movies(popularity)`
- [ ] `movies`, `roasts`, `streaming_providers`, and `movie_categories` tables are populated
- [ ] Roasts have `is_active = 1` for movies you want to serve
- [ ] Local dev test passes: `npm run dev` and verify `/health`, `/latest`, `/popular`, `/movie/:id`
- [ ] Deploy: `npm run deploy`
- [ ] Post-deploy verification: hit the live worker URL for each endpoint
- [ ] (Optional) Configure custom domain in Cloudflare dashboard
- [ ] (Optional) Set up Cloudflare Rate Limiting Rules for stricter global rate limiting
