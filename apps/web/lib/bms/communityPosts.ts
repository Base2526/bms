import { query } from "@/lib/db";

/** Community posts belong to the authenticated author, including unpublished drafts. */
export async function listOwnPosts(authorId: string, search?: string) {
  const { rows } = await query(
    `SELECT p.*, row_to_json(u) AS author,
            COALESCE((SELECT json_agg(json_build_object('id', t.id, 'tel', t.tel) ORDER BY t.created_at)
                        FROM post_tel_numbers t WHERE t.post_id = p.id), '[]'::json) AS tel_numbers
       FROM posts p JOIN users u ON u.id = p.author_id
      WHERE p.author_id = $1
        AND ($2::text IS NULL OR p.title ILIKE $2 OR EXISTS (
          SELECT 1 FROM post_tel_numbers t WHERE t.post_id = p.id AND t.tel ILIKE $2
        ))
      ORDER BY p.created_at DESC, p.id`,
    [authorId, search?.trim() ? `%${search.trim()}%` : null],
  );
  return rows;
}

/** Lock the entire selection before changing any post or its child records. */
export async function lockCommunityPosts(
  client: import("pg").PoolClient,
  ids: string[],
  authorId: string,
  platformModerator: boolean,
) {
  const selected = new Set(ids.map(id => id.toLowerCase()));
  if (!selected.size) return false;
  const { rows } = await client.query(
    `SELECT id FROM posts WHERE id = ANY($1::uuid[])
      AND (author_id = $2 OR $3::boolean) ORDER BY id FOR UPDATE`,
    [[...selected], authorId, platformModerator],
  );
  return rows.length === selected.size;
}
