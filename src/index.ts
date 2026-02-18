
import { RoastReaderDB, MovieRow } from './services/dbService';

export interface Env {
  DB: D1Database;
  ALLOWED_ORIGIN: string;
  MAX_RESULTS: number;
}

interface Movie {
  id: number;
  title: string;
  release_date: string;
  poster_path: string;
  vote_average: number;
  vote_count: number;
  popularity: number;
  roast: {
    headline?: string;
    chips?: string[];
    body?: string;
    // Note: All other fields from roast_json are spread here
    [key: string]: any;
  };
  streaming_providers: {
    id: number | null;
    name: string | null;
    logo: string | null;
    type: string | null;
    link: string | null;
  }[];
  generated_at: number;
}

// Simple in-memory rate limiter (resets on worker restart)
const rateLimitMap = new Map<string, { count: number; resetAt: number }>();
const RATE_LIMIT = 60; // requests per minute
const RATE_WINDOW = 60_000; // 1 minute in ms

function isRateLimited(ip: string): boolean {
  const now = Date.now();
  const record = rateLimitMap.get(ip);

  if (!record || now > record.resetAt) {
    rateLimitMap.set(ip, { count: 1, resetAt: now + RATE_WINDOW });
    return false;
  }

  record.count++;
  return record.count > RATE_LIMIT;
}

function groupRowsIntoMovies(rows: MovieRow[]): Movie[] {
  const moviesMap = new Map<number, Movie>();

  for (const row of rows) {
    if (!moviesMap.has(row.id)) {
      let roastContent = {};
      try {
        roastContent = JSON.parse(row.roast_json);
      } catch (e) {
        // Log error for malformed roast JSON
        console.warn(`Failed to parse roast JSON for movie ${row.id}:`, e);
      }

      moviesMap.set(row.id, {
        id: row.id,
        title: row.title,
        release_date: row.release_date,
        poster_path: row.poster_path,
        vote_average: row.vote_average,
        vote_count: row.vote_count,
        popularity: row.popularity,
        roast: roastContent,
        streaming_providers: [],
        generated_at: row.roast_created_at,
      });
    }

    if (row.provider_id) {
      const movie = moviesMap.get(row.id)!;
      const exists = movie.streaming_providers.some(p => p.id === row.provider_id && p.type === row.provider_type);
      if (!exists) {
        movie.streaming_providers.push({
          id: row.provider_id,
          name: row.provider_name,
          logo: row.logo_path,
          type: row.provider_type,
          link: row.provider_link
        });
      }
    }
  }

  return Array.from(moviesMap.values());
}

function corsHeaders(origin: string, allowedOrigin: string): HeadersInit {
  const isAllowed = origin === allowedOrigin ||
    origin.startsWith('http://localhost:') ||
    origin.startsWith('http://127.0.0.1:');

  return {
    'Access-Control-Allow-Origin': isAllowed ? origin : allowedOrigin,
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Max-Age': '86400',
  };
}

function jsonResponse(data: unknown, status: number, headers: HeadersInit): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json',
      ...headers,
    },
  });
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const origin = request.headers.get('Origin') || '';
    const cors = corsHeaders(origin, env.ALLOWED_ORIGIN);

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: cors });
    }

    if (request.method !== 'GET') {
      return jsonResponse({ error: 'Method not allowed' }, 405, cors);
    }

    // Rate limiting
    const clientIP = request.headers.get('CF-Connecting-IP') || 'unknown';
    if (isRateLimited(clientIP)) {
      return jsonResponse({ error: 'Rate limit exceeded' }, 429, {
        ...cors,
        'Retry-After': '60',
      });
    }

    const db = new RoastReaderDB(env.DB, url.searchParams.get('region') || 'IN');
    
    // Fix limit validation to handle NaN and invalid values
    const limitParam = parseInt(url.searchParams.get('limit') || '10');
    const limit = Math.min(Math.max(1, isNaN(limitParam) ? 10 : limitParam), 50);
    
    const cursor = url.searchParams.get('cursor') || undefined;

    try {
      if (url.pathname === '/latest') {
        const { rows, next_cursor, hasMore } = await db.getLatestReleases(limit, cursor);
        const movies = groupRowsIntoMovies(rows);

        return jsonResponse({
          section: 'latest_releases',
          limit,
          next_cursor,
          hasMore,
          movies,
        }, 200, {
          ...cors,
          'Cache-Control': 'public, max-age=300', // 5 minutes
        });
      }

      if (url.pathname === '/popular') {
        const { rows, next_cursor, hasMore } = await db.getPopularMovies(limit, cursor);
        const movies = groupRowsIntoMovies(rows);

        return jsonResponse({
          section: 'popular',
          limit,
          next_cursor,
          hasMore,
          movies,
        }, 200, {
          ...cors,
          'Cache-Control': 'public, max-age=300', // 5 minutes
        });
      }

      // /movie/:id
      const match = url.pathname.match(/^\/movie\/(\d+)$/);
      if (match) {
        const movieId = parseInt(match[1]);
        const rows = await db.getMovieWithRoast(movieId);
        
        if (rows.length === 0) {
          return jsonResponse({ error: 'Movie not found or no active roast' }, 404, cors);
        }

        const movies = groupRowsIntoMovies(rows);
        return jsonResponse(movies[0], 200, {
          ...cors,
          'Cache-Control': 'public, max-age=600', // 10 minutes for individual movies
        });
      }

      // Health check
      if (url.pathname === '/health') {
        return jsonResponse({ status: 'ok' }, 200, cors);
      }

      return jsonResponse({ error: 'Not found' }, 404, cors);
    } catch (error) {
      console.error('API Error:', error);
      return jsonResponse({ error: 'Internal server error' }, 500, cors);
    }
  },
};
