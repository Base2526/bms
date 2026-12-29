// The community post feature is closed: nobody reads or writes a post, its phone numbers or its
// images, and the rows stay exactly as they were.
// Run: cd apps/web && npm run test:db:suite -- community-posts-closed
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { Readable } from "node:stream";
import test, { after, before } from "node:test";

import { query } from "../apps/web/lib/db.ts";
import * as communityPosts from "../apps/web/lib/bms/communityPosts.ts";
import * as storedFileKinds from "../apps/web/lib/bms/storedFileKinds.ts";
import { buildBmsGraphqlSchema } from "../apps/web/graphql/schema.ts";
import { execute, parse } from "../apps/web/node_modules/graphql/index.js";
import { loadWithStubs } from "./testing/webhookHarness.mts";

const STAMP = `${Date.now()}${process.pid}`;
const TITLE = `FAKE closed post ${STAMP}`;
const digits = (seed: string) => `0${seed}${STAMP}`.slice(0, 4) + STAMP.slice(-8);
const POST_PHONE = digits("91");
const REPORTED_PHONE = digits("92");
const REPORTED_POST_PHONE = digits("93");
const post = randomUUID();
let author: string;
const comment = randomUUID();
const files: Record<"image" | "avatar" | "plain", number> = { image: 0, avatar: 0, plain: 0 };

const schema = buildBmsGraphqlSchema();
const visitor = () => ({ scope: "web" });
const signedIn = () => ({ scope: "web", user: { id: author, role: "Subscriber" } });
async function run(document: string, contextValue: object = visitor()) {
  return execute({ schema, document: parse(document), contextValue }) as any;
}
async function read(document: string, contextValue?: object) {
  const result = await run(document, contextValue);
  assert.equal(result.errors, undefined, result.errors?.[0]?.message);
  return JSON.parse(JSON.stringify(result.data));
}
const evidence = async () => (await query(
  `SELECT (SELECT to_jsonb(p) - 'updated_at' FROM posts p WHERE p.id = $1) AS post,
          (SELECT COUNT(*)::int FROM posts WHERE author_id = $2) AS posts,
          (SELECT COUNT(*)::int FROM post_tel_numbers WHERE post_id = $1) AS phones,
          (SELECT COUNT(*)::int FROM post_images WHERE post_id = $1) AS images,
          (SELECT string_agg(content, '|') FROM comments WHERE post_id = $1) AS comments,
          (SELECT COUNT(*)::int FROM bookmarks WHERE post_id = $1) AS bookmarks`, [post, author])).rows[0];

before(async () => {
  // User search needs these; production has them, a schema built from the migrations does not.
  await query(`CREATE EXTENSION IF NOT EXISTS unaccent`);
  await query(`CREATE EXTENSION IF NOT EXISTS pg_trgm`);
  await query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS name_unaccent TEXT, ADD COLUMN IF NOT EXISTS email_unaccent TEXT`);
  author = (await query<{ id: string }>(
    `INSERT INTO users (name, username, email, role, password_hash, fake_test)
     VALUES ('FAKE author', $1, $1, 'Subscriber', 'x', TRUE) RETURNING id`,
    [`fake-closed-post-${STAMP}@example.invalid`])).rows[0].id;
  for (const key of ["image", "avatar", "plain"] as const) {
    files[key] = (await query<{ id: number }>(
      `INSERT INTO files (filename, original_name, mimetype, size, checksum, relpath, visibility)
       VALUES ($1, 'FAKE.png', 'image/png', 4, $1, $1, 'public') RETURNING id`, [`FAKE-${key}-${STAMP}.png`])).rows[0].id;
  }
  await query(`UPDATE users SET avatar = $2 WHERE id = $1`, [author, `/api/files/${files.avatar}`]);
  await query(`INSERT INTO posts (id, author_id, title, detail, status, fake_test) VALUES ($1, $2, $3, $3, 'public', TRUE)`,
    [post, author, TITLE]);
  await query(`INSERT INTO post_images (post_id, file_id) VALUES ($1, $2), ($1, $3)`, [post, files.image, files.avatar]);
  await query(`INSERT INTO post_tel_numbers (post_id, tel) VALUES ($1, $2), ($1, $3)`, [post, POST_PHONE, REPORTED_POST_PHONE]);
  await query(`INSERT INTO post_seller_accounts (post_id, bank_name, seller_account) VALUES ($1, 'FAKE', $2)`, [post, STAMP]);
  await query(`INSERT INTO comments (id, post_id, user_id, content) VALUES ($3, $1, $2, 'FAKE comment')`, [post, author, comment]);
  await query(`INSERT INTO bookmarks (post_id, user_id) VALUES ($1, $2)`, [post, author]);
  // What the production trigger writes for a number that appears in a post.
  await query(
    `INSERT INTO scam_phones_summary (phone, report_count, last_report_at, risk_level, post_ids, updated_at)
     VALUES ($1, 9, now(), 90, ARRAY[$4]::uuid[], now()), ($2, 9, now(), 90, '{}', now()), ($3, 9, now(), 90, ARRAY[$4]::uuid[], now())
     ON CONFLICT (phone) DO UPDATE SET risk_level = 90, report_count = 9, post_ids = EXCLUDED.post_ids, updated_at = now()`,
    [POST_PHONE, REPORTED_PHONE, REPORTED_POST_PHONE, post]);
  await query(`INSERT INTO scam_phone_reports (user_id, phone, phone_normalized) VALUES ($1, $2, $2)`, [author, REPORTED_POST_PHONE]);
});

after(async () => {
  await query(`DELETE FROM scam_phones_summary WHERE phone = ANY($1::text[])`, [[POST_PHONE, REPORTED_PHONE, REPORTED_POST_PHONE]]);
  await query(`DELETE FROM scam_phone_reports WHERE user_id = $1`, [author]);
  await query(`DELETE FROM posts WHERE id = $1`, [post]);
  await query(`DELETE FROM users WHERE id = $1`, [author]);
  await query(`DELETE FROM files WHERE id = ANY($1::int[])`, [Object.values(files)]);
});

test("no query returns a post, to a visitor or to its own author", async () => {
  const document = `{
    posts(search: "FAKE") { id }
    postsPaged(search: "FAKE", limit: 20, offset: 0) { total items { id title } }
    post(id: "${post}") { id title }
    myPosts { id }
    postsByUserId(user_id: "${author}") { id }
    latestPosts { id }
    myBookmarks { id }
    comments(post_id: "${post}") { id content }
    relatedPostsByPhone(phone: "${POST_PHONE}")
    relatedPostsByBank(bankCode: "FAKE", accountNo: "${STAMP}")
  }`;
  for (const context of [visitor(), signedIn()]) {
    assert.deepEqual(await read(document, context), {
      posts: [], postsPaged: { total: 0, items: [] }, post: null, myPosts: [], postsByUserId: [], latestPosts: [],
      myBookmarks: [], comments: [], relatedPostsByPhone: [], relatedPostsByBank: [],
    });
  }
});

test("search and phone lists do not carry what somebody wrote in a post", async () => {
  for (const q of [TITLE, POST_PHONE, STAMP]) {
    const { globalSearch } = await read(`{ globalSearch(q: "${q}") { posts { id } phones { phone } bank_accounts { account_no_masked } } }`);
    assert.deepEqual(globalSearch, { posts: [], phones: [], bank_accounts: [] }, q);
  }
  const result = await read(`{
    scamPhonesDelta(sinceVersion: "2020-01-01T00:00:00Z", limit: 1000) { cursor items { phone } }
    scamPhonesSnapshot(limit: 1000) { items { phone post_ids } }
    getSpamNumbers(minRisk: 60, limit: 1000) { phone post_ids }
    fromPost: searchScamPhones(q: "${POST_PHONE}") { phone }
    reported: searchScamPhones(q: "${REPORTED_PHONE}") { phone }
    both: searchScamPhones(q: "${REPORTED_POST_PHONE}") { phone post_ids }
    centerPost: phoneCenterSearch(q: "${POST_PHONE}") { phone }
    centerBoth: phoneCenterSearch(q: "${REPORTED_POST_PHONE}") { phone post_count latest_post_id post_ids }
  }`);
  assert.deepEqual(result.scamPhonesDelta, { cursor: null, items: [] });
  for (const list of [result.scamPhonesSnapshot.items, result.getSpamNumbers]) {
    const phones = list.map((row: any) => row.phone);
    assert.ok(!phones.includes(POST_PHONE), "a number known only from a post stays closed");
    assert.ok(phones.includes(REPORTED_PHONE) && phones.includes(REPORTED_POST_PHONE), "numbers that users reported stay listed");
    assert.ok(list.every((row: any) => row.post_ids.length === 0));
  }
  assert.deepEqual(result.fromPost, []);
  assert.deepEqual(result.reported, [{ phone: REPORTED_PHONE }]);
  assert.deepEqual(result.both, [{ phone: REPORTED_POST_PHONE, post_ids: [] }]);
  assert.deepEqual(result.centerPost, []);
  assert.deepEqual(result.centerBoth, [{ phone: REPORTED_POST_PHONE, post_count: 0, latest_post_id: null, post_ids: [] }]);
});

test("every write is refused and the stored rows do not change", async () => {
  const stored = await evidence();
  assert.deepEqual([stored.posts, stored.phones, stored.images, stored.comments, stored.bookmarks], [1, 2, 2, "FAKE comment", 1]);
  const writes = [
    `upsertPost(data: { title: "FAKE new", detail: "FAKE", status: public }) { id }`,
    `upsertPost(id: "${post}", data: { title: "FAKE edit", detail: "FAKE", status: public }) { id }`,
    `deletePost(id: "${post}")`, `deletePosts(ids: ["${post}"])`, `clonePost(id: "${post}")`,
    `toggleBookmark(postId: "${post}") { status }`, `bookmark(postId: "${post}") { status }`, `unbookmark(postId: "${post}") { status }`,
    `addComment(post_id: "${post}", content: "FAKE") { id }`, `replyComment(comment_id: "${comment}", content: "FAKE") { id }`,
    `updateComment(id: "${comment}", content: "FAKE edit") { id }`, `deleteComment(id: "${comment}")`,
  ];
  for (const write of writes) {
    const result = await run(`mutation { ${write} }`, signedIn());
    assert.equal(result.errors?.[0]?.extensions?.code, communityPosts.COMMUNITY_POSTS_CLOSED, `${write}: ${result.errors?.[0]?.message}`);
  }
  assert.deepEqual(await evidence(), stored);
});

test("a post image needs a platform administrator, on the real file query", async () => {
  let platform = false;
  const status = async (id: number) => {
    const route = loadWithStubs("apps/web/app/api/files/[id]/route.ts", {
      "next/server": { NextResponse: class {
        status: number; headers: any;
        constructor(_body: unknown, options: any = {}) { this.status = options.status ?? 200; this.headers = options.headers ?? {}; }
        static json(_body: unknown, options: any = {}) { return { status: options.status ?? 200, headers: {} }; }
      } },
      "@/lib/db": { query }, path: { default: path }, stream: { Readable },
      "@/lib/storage": { statStoredFile: async () => ({ size: 4 }), openStoredFileStream: async () => Readable.from([Buffer.from("FAKE")]) },
      "@/lib/auth/server": { verifyUserSession: async () => ({ id: author }) },
      "@/lib/bms/adminRouteAuth": {
        authorizeAdminRoute: async () => ({ ok: false, status: 401 }),
        authorizePlatformAdminRoute: async () => platform ? { ok: true, adminId: "FAKE" } : { ok: false, status: 401 },
      },
      "@/lib/bms/inbox": {}, "@/lib/bms/recordBranch": {}, "@/lib/bms/storedFileKinds": storedFileKinds,
      "@/lib/bms/reportEngine": {}, "@/lib/bms/permissions": {},
      "@/lib/log/routeError": { withRouteErrorLog: (_name: string, handler: unknown) => handler,
        reportRouteFailure: (_name: string, error: unknown) => { throw error; } },
    });
    const response = await route.GET({ nextUrl: new URL(`https://example.test/api/files/${id}`), headers: new Headers() },
      { params: Promise.resolve({ id: String(id) }) });
    return [response.status, response.headers["Cache-Control"] ?? null];
  };
  assert.deepEqual(await status(files.image), [404, null], "a visitor or the author cannot open it");
  assert.match(String((await status(files.plain))[1]), /^public/, "other public files are untouched");
  assert.equal((await status(files.avatar))[0], 200, "a picture that is also somebody's avatar keeps working");
  platform = true;
  assert.deepEqual(await status(files.image), [200, "private, no-store, max-age=0"], "and it is never cached publicly");
});
