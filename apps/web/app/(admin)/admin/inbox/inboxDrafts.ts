/**
 * Unsent text per conversation. The page owns the store, because a conversation pane goes away when
 * staff open another chat or its data cannot be loaded, and a draft must never follow into another chat.
 * It lives in memory only: leaving the Inbox or signing out forgets it.
 */
export type DraftAttachment = { url: string; name: string | null; mimeType: string | null; isImage: boolean };
export type InboxDraft = {
  reply: string;
  attachment: DraftAttachment | null;
  note: string;
  mentions: { id: string; name: string }[];
  /** One key per content, reused when the same content is sent again after a lost answer. */
  request: { key: string; signature: string } | null;
};

export const EMPTY_DRAFT: InboxDraft = { reply: "", attachment: null, note: "", mentions: [], request: null };
type Change = Partial<InboxDraft> | ((current: InboxDraft) => Partial<InboxDraft>);
export type InboxDraftStore = ReturnType<typeof createInboxDraftStore>;

export function createInboxDraftStore(newKey: () => string) {
  const drafts = new Map<string, InboxDraft>();
  const listeners = new Set<() => void>();
  const get = (id: string) => drafts.get(id) ?? EMPTY_DRAFT;
  const patch = (id: string, change: Change) => {
    const current = get(id);
    drafts.set(id, { ...current, ...(typeof change === "function" ? change(current) : change) });
    listeners.forEach((listener) => listener());
  };
  return {
    get, patch,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    /** The key for what is about to be sent: the earlier one while the content is unchanged. */
    requestKey(id: string, body: string, attachmentUrl: string | null) {
      const signature = JSON.stringify([body, attachmentUrl]);
      const current = get(id).request;
      const request = current?.signature === signature ? current : { key: newKey(), signature };
      if (request !== current) patch(id, { request });
      return request.key;
    },
    /** Forget only what was sent; text typed while the answer was on its way stays. */
    sent(id: string, body: string, attachmentUrl: string | null) {
      patch(id, (current) => ({
        request: null,
        ...(current.reply.trim() === body ? { reply: "" } : {}),
        ...((current.attachment?.url ?? null) === attachmentUrl ? { attachment: null } : {}),
      }));
    },
  };
}
