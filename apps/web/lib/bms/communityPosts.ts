import { GraphQLError } from "graphql/error";

/**
 * The old community post feature is closed (owner decision, 2026-12-29).
 *
 * Nothing may read or write posts any more, but the rows stay in `posts`, `post_*`, `comments` and
 * `bookmarks`: closing the feature is not permission to delete the data.
 *
 * The GraphQL fields stay in the schema because released clients still name them. Reads answer
 * "nothing here" so those clients keep working; writes are refused, so nobody believes that a post
 * was saved. Post images are closed separately in `app/api/files/[id]/route.ts`.
 */
export const COMMUNITY_POSTS_CLOSED = "COMMUNITY_POSTS_CLOSED";

function refuseWrite(): never {
  throw new GraphQLError("Community posts are closed / ปิดใช้งานระบบโพสต์แล้ว", {
    extensions: { code: COMMUNITY_POSTS_CLOSED },
  });
}

export const closedCommunityPostQueries = {
  posts: () => [],
  postsPaged: () => ({ items: [], total: 0 }),
  post: () => null,
  myPosts: () => [],
  postsByUserId: () => [],
  latestPosts: () => [],
  myBookmarks: () => [],
  comments: () => [],
  relatedPostsByPhone: () => [],
  relatedPostsByBank: () => [],
  // Read phone numbers straight from post_tel_numbers.
  scamPhonesDelta: () => ({ cursor: null, items: [] }),
};

export const closedCommunityPostMutations = {
  upsertPost: refuseWrite,
  deletePost: refuseWrite,
  deletePosts: refuseWrite,
  clonePost: refuseWrite,
  toggleBookmark: refuseWrite,
  bookmark: refuseWrite,
  unbookmark: refuseWrite,
  addComment: refuseWrite,
  replyComment: refuseWrite,
  updateComment: refuseWrite,
  deleteComment: refuseWrite,
};

/**
 * `scam_phones_summary` mixes numbers that users reported with numbers a database trigger copied
 * from posts (`post_ids`). A listed number must have a user report of its own; one that is known
 * only because somebody wrote it in a post stays closed with that post.
 */
export const PHONE_NOT_ONLY_FROM_CLOSED_POST_SQL = `(
  cardinality(COALESCE(scam_phones_summary.post_ids, '{}')) = 0
  OR EXISTS (
    SELECT 1 FROM scam_phone_reports phone_report
     WHERE phone_report.phone_normalized = scam_phones_summary.phone
  )
)`;
