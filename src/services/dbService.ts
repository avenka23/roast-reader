

export interface MovieRow {
  id: number;
  title: string;
  release_date: string;
  poster_path: string;
  vote_average: number;
  vote_count: number;
  popularity: number;
  roast_json: string;
  roast_created_at: number;
  provider_id: number | null;
  provider_name: string | null;
  logo_path: string | null;
  provider_type: string | null;
  provider_link: string | null;
}

export interface Cursor {
  release_date?: string;
  popularity?: number;
  movie_id: number;
}

export class RoastReaderDB {
  constructor(private db: D1Database, private region: string = 'IN') {}

  // Encode cursor to base64 (handling UTF-8)
  private encodeCursor(cursor: Cursor): string {
    const str = JSON.stringify(cursor);
    return btoa(unescape(encodeURIComponent(str)));
  }

  // Decode cursor from base64 (handling UTF-8)
  private decodeCursor(cursorStr: string): Cursor {
    try {
      const str = decodeURIComponent(escape(atob(cursorStr)));
      return JSON.parse(str);
    } catch {
      throw new Error("Invalid cursor format");
    }
  }

  async getLatestReleases(
    limit: number,
    cursorStr?: string
  ): Promise<{
    rows: MovieRow[];
    next_cursor: string | null;
    hasMore: boolean;
  }> {
    // Decode cursor if provided
    let cursor: Cursor | null = null;
    if (cursorStr) {
      try {
        cursor = this.decodeCursor(cursorStr);
      } catch (e) {
        // Warning: Invalid cursor, starting from top
        console.warn('Invalid cursor:', e);
      }
    }

    // First, get paginated movie IDs (fetch limit + 1 to detect hasMore)
    // This ensures we paginate by movies, not by provider rows
    const movieIdsQuery = `
      SELECT 
        m.id,
        m.release_date
      FROM movies m
      INNER JOIN roasts r ON m.id = r.movie_id
      WHERE r.is_active = 1
        AND m.poster_path IS NOT NULL
        ${cursor ? `AND (
          m.release_date < ? 
          OR (m.release_date = ? AND m.id < ?)
        )` : ''}
      ORDER BY m.release_date DESC, m.id DESC
      LIMIT ?
    `;

    const idArgs: (string | number)[] = [];
    if (cursor) {
      idArgs.push(cursor.release_date!, cursor.release_date!, cursor.movie_id);
    }
    idArgs.push(limit + 1);

    const idsResult = await this.db.prepare(movieIdsQuery).bind(...idArgs).all<{id: number, release_date: string}>();
    const movieIds = idsResult.results || [];
    
    if (movieIds.length === 0) {
      return { rows: [], next_cursor: null, hasMore: false };
    }

    const hasMore = movieIds.length > limit;
    const pageMovieIds = movieIds.slice(0, limit);

    // Now fetch full data for these movies with their providers
    const movieIdList = pageMovieIds.map(m => m.id).join(',');
    const dataQuery = `
      SELECT 
        m.id,
        m.title,
        m.release_date,
        m.poster_path,
        m.vote_average,
        m.vote_count,
        m.popularity,
        r.roast_json,
        r.created_at as roast_created_at,
        sp.provider_id,
        sp.provider_name,
        sp.logo_path,
        sp.type as provider_type,
        sp.link as provider_link
      FROM movies m
      INNER JOIN roasts r ON m.id = r.movie_id
      LEFT JOIN streaming_providers sp ON m.id = sp.tmdb_movie_id AND sp.region = ?
      WHERE m.id IN (${movieIdList})
      ORDER BY m.release_date DESC, m.id DESC,
               CASE sp.type WHEN 'flatrate' THEN 1 WHEN 'free' THEN 2 WHEN 'rent' THEN 3 WHEN 'buy' THEN 4 ELSE 5 END
    `;

    const dataResult = await this.db.prepare(dataQuery).bind(this.region).all<MovieRow>();
    const rows = dataResult.results || [];

    // Generate next cursor from last movie ID (not last row)
    let next_cursor = null;
    if (hasMore && pageMovieIds.length > 0) {
      const lastMovie = pageMovieIds[pageMovieIds.length - 1];
      next_cursor = this.encodeCursor({
        release_date: lastMovie.release_date,
        movie_id: lastMovie.id,
      });
    }

    return { rows, next_cursor, hasMore };
  }

  async getPopularMovies(
    limit: number,
    cursorStr?: string
  ): Promise<{
    rows: MovieRow[];
    next_cursor: string | null;
    hasMore: boolean;
  }> {
    // Decode cursor if provided
    let cursor: Cursor | null = null;
    if (cursorStr) {
      try {
        cursor = this.decodeCursor(cursorStr);
      } catch (e) {
        console.warn('Invalid cursor:', e);
      }
    }

    // First, get paginated movie IDs (prevents provider multiplier affecting pagination)
    const movieIdsQuery = `
      SELECT 
        m.id,
        m.popularity
      FROM movies m
      INNER JOIN roasts r ON m.id = r.movie_id
      INNER JOIN movie_categories mc ON m.id = mc.movie_id
      WHERE mc.category = 'popular'
        AND r.is_active = 1
        AND m.poster_path IS NOT NULL
        ${cursor ? `AND (
          m.popularity < ? 
          OR (m.popularity = ? AND m.id < ?)
        )` : ''}
      ORDER BY m.popularity DESC, m.id DESC
      LIMIT ?
    `;

    const idArgs: (string | number)[] = [];
    if (cursor) {
      idArgs.push(cursor.popularity!, cursor.popularity!, cursor.movie_id);
    }
    idArgs.push(limit + 1);

    const idsResult = await this.db.prepare(movieIdsQuery).bind(...idArgs).all<{id: number, popularity: number}>();
    const movieIds = idsResult.results || [];
    
    if (movieIds.length === 0) {
      return { rows: [], next_cursor: null, hasMore: false };
    }

    const hasMore = movieIds.length > limit;
    const pageMovieIds = movieIds.slice(0, limit);

    // Now fetch full data for these movies with their providers
    const movieIdList = pageMovieIds.map(m => m.id).join(',');
    const dataQuery = `
      SELECT 
        m.id,
        m.title,
        m.release_date,
        m.poster_path,
        m.vote_average,
        m.vote_count,
        m.popularity,
        r.roast_json,
        r.created_at as roast_created_at,
        sp.provider_id,
        sp.provider_name,
        sp.logo_path,
        sp.type as provider_type,
        sp.link as provider_link
      FROM movies m
      INNER JOIN roasts r ON m.id = r.movie_id
      LEFT JOIN streaming_providers sp ON m.id = sp.tmdb_movie_id AND sp.region = ?
      WHERE m.id IN (${movieIdList})
      ORDER BY m.popularity DESC, m.id DESC,
               CASE sp.type WHEN 'flatrate' THEN 1 WHEN 'free' THEN 2 WHEN 'rent' THEN 3 WHEN 'buy' THEN 4 ELSE 5 END
    `;

    const dataResult = await this.db.prepare(dataQuery).bind(this.region).all<MovieRow>();
    const rows = dataResult.results || [];

    // Generate next cursor from last movie ID
    let next_cursor = null;
    if (hasMore && pageMovieIds.length > 0) {
      const lastMovie = pageMovieIds[pageMovieIds.length - 1];
      next_cursor = this.encodeCursor({
        popularity: lastMovie.popularity,
        movie_id: lastMovie.id,
      });
    }

    return { rows, next_cursor, hasMore };
  }

  async getMovieWithRoast(movieId: number): Promise<MovieRow[]> {
    const query = `
      SELECT 
        m.id,
        m.title,
        m.release_date,
        m.poster_path,
        m.vote_average,
        m.vote_count,
        m.popularity,
        r.roast_json,
        r.created_at as roast_created_at,
        sp.provider_id,
        sp.provider_name,
        sp.logo_path,
        sp.type as provider_type,
        sp.link as provider_link
      FROM movies m
      INNER JOIN roasts r ON m.id = r.movie_id
      LEFT JOIN streaming_providers sp ON m.id = sp.tmdb_movie_id AND sp.region = ?
      WHERE m.id = ?
        AND r.is_active = 1
      ORDER BY CASE sp.type WHEN 'flatrate' THEN 1 WHEN 'free' THEN 2 WHEN 'rent' THEN 3 WHEN 'buy' THEN 4 ELSE 5 END
    `;

    const result = await this.db.prepare(query).bind(this.region, movieId).all<MovieRow>();
    return result.results || [];
  }
}
