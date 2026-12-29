// The community post feature is closed (owner decision, 2026-12-29): no page, menu or query may
// bring it back by accident. Behaviour on real rows: community-posts-closed-db-contract.
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import test from "node:test";

import { buildBmsGraphqlSchema } from "../apps/web/graphql/schema";
import { closedCommunityPostMutations, closedCommunityPostQueries } from "../apps/web/lib/bms/communityPosts";
import { ADMIN_NAV_ITEMS } from "../apps/web/lib/bms/adminNavigation";

const WEB = path.resolve(import.meta.dirname, "../apps/web");
const code = (file: string) => readFileSync(path.join(WEB, file), "utf8")
  .replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

test("the post pages and the back-office menu are gone", () => {
  for (const page of ["(main)/post", "(main)/my/posts", "(admin)/admin/posts", "(admin)/admin/post"]) {
    assert.ok(!existsSync(path.join(WEB, "app", page)), page);
  }
  assert.ok(ADMIN_NAV_ITEMS.length > 30);
  assert.deepEqual(ADMIN_NAV_ITEMS.filter((item) => /\/admin\/posts?\b/.test(item.route)), []);
});

test("no page links to a post", () => {
  const sources = ["app", "components"].flatMap((dir) =>
    (readdirSync(path.join(WEB, dir), { recursive: true }) as string[])
      .filter((file) => file.endsWith(".tsx")).map((file) => path.join(dir, file)));
  assert.ok(sources.length > 200, `only ${sources.length} files read`);
  for (const file of sources) {
    assert.doesNotMatch(code(file), /["'`](?:\/admin)?\/posts?(?:\/|["'`?])|["'`]\/my\/posts/, file);
  }
});

test("the API keeps its old fields for released clients, marked as closed", () => {
  const schema = buildBmsGraphqlSchema();
  for (const [type, names] of [
    [schema.getQueryType()!, Object.keys(closedCommunityPostQueries)],
    [schema.getMutationType()!, Object.keys(closedCommunityPostMutations)],
  ] as const) {
    assert.ok(names.length >= 11);
    for (const name of names) assert.match(type.getFields()[name]?.deprecationReason ?? "", /closed/, name);
  }
});

test("no resolver reads post content", () => {
  for (const file of ["graphql/resolvers.ts", "graphql/phoneBlock.ts"]) {
    // Platform totals count rows; anything else would hand out content again.
    const source = code(file).replace(/SELECT COUNT\(\*\)::int AS c FROM posts/g, "");
    assert.doesNotMatch(source, /\b(?:FROM|JOIN|INTO|UPDATE)\s+(?:posts|post_\w+|comments|bookmarks)\b/i, file);
  }
});
