"use client";
import { gql, useApolloClient, useQuery } from "@apollo/client";
import { AutoComplete, Button, Card, Empty, Skeleton, Space, message } from "antd";
import { DownloadOutlined } from "@ant-design/icons";
import { useMemo, useRef, useState, type ReactNode } from "react";
import { useBmsPermissions } from "@/app/hooks/useBmsPermissions";
import { buffetLabel, hasBuffetLabel, type BuffetLang } from "@/lib/bms/buffetLabels";
import { useI18n } from "@/lib/i18nContext";
import { operatorMessage } from "@/lib/operatorMessage";
import { copyFor, type Copy } from "./copy";

const FIELDS = {
  savePackage: "bmsSaveBuffetPackage", packageStatus: "bmsSetBuffetPackageStatus", createHead: "bmsCreateBuffetHeadProduct", savePlan: "bmsSaveBuffetPlan", publishPrice: "bmsPublishBuffetPrice",
  openRun: "bmsOpenBuffetRun", moveRun: "bmsMoveBuffetRun", issue: "bmsIssueBuffetStock", giveBack: "bmsReturnBuffetStock", wasteStock: "bmsWasteBuffetStock", link: "bmsLinkBuffetMovement", record: "bmsRecordBuffetEntry", voidEntry: "bmsVoidBuffetEntry",
} as const;
export type BuffetCommand = keyof typeof FIELDS;
const MUTATIONS = Object.fromEntries(Object.entries(FIELDS).map(([key, field]) =>
  [key, gql(`mutation Buffet_${field}($input:JSON!){${field}(input:$input){status field data}}`)])) as Record<BuffetCommand, ReturnType<typeof gql>>;

export type BuffetUi = ReturnType<typeof useBuffetUi>;

/** Words, number formats, permissions and the one way this page sends a command. */
export function useBuffetUi() {
  const { lang, t } = useI18n(), client = useApolloClient(), { can, loading } = useBmsPermissions();
  const L: BuffetLang = lang === "en" ? "en" : "th", T: Copy = useMemo(() => copyFor(lang), [lang]);
  const locale = L === "en" ? "en-US" : "th-TH";
  const inFlight = useRef(false), retry = useRef<{ key: string; id: string } | null>(null);
  const [busy, setBusy] = useState<BuffetCommand | null>(null);
  const label = (code: string | null | undefined) => buffetLabel(code, L);
  /** items.0.portionQty → "portionQty (row 1)", with the words used on the form when they exist. */
  const fieldText = (path: string | null | undefined) => {
    if (!path) return "";
    const parts = path.split("."), row = parts.find(p => /^\d+$/.test(p)), last = [...parts].reverse().find(p => !/^\d+$/.test(p)) ?? path;
    const words: Record<string, string> = { portionQty: T.portion, unitCost: T.unitCost, costNote: T.costNote, trimAfter: T.trimAfter, trimBefore: T.trimBefore, mixBps: T.mix, takeRateBps: T.take, guestCounts: T.guestCounts, prices: T.price, promo: T.promoCome, sku: T.sku,
      saleTo: T.saleTo, timeWindows: T.hours, diningMinutes: T.minutes, serviceDate: T.date, title: T.name, itemName: T.itemName, occurredAt: T.time, tierKind: T.guestType, plannedGuests: T.plannedGuests, packageIds: T.package, vatCategory: T.vatCategory, startsAt: T.startsAt, endsAt: T.endsAt, voidReason: T.reason, targetFoodCostBps: T.targetPct };
    return `${words[last] ?? (T as Record<string, string>)[last] ?? last}${row ? ` (${T.row} ${Number(row) + 1})` : ""}`;
  };
  const reject = (payload: any) => { const code = String(payload?.status ?? ""); return `${hasBuffetLabel(code) ? label(code) : T.failed}${payload?.field ? `: ${fieldText(payload.field)}` : ""}`; };
  const send = async (key: BuffetCommand, input: object, done?: string): Promise<any | null> => {
    if (inFlight.current) return null;
    inFlight.current = true; setBusy(key);
    // A lost reply keeps the same request id, so pressing the button again cannot repeat the change.
    const body = JSON.stringify([key, input]);
    if (retry.current?.key !== body) retry.current = { key: body, id: crypto.randomUUID() };
    try {
      const payload = (await client.mutate({ mutation: MUTATIONS[key], variables: { input: { ...input, requestId: retry.current.id } } })).data?.[FIELDS[key]];
      retry.current = null;
      if (payload?.status !== "OK") { message.error(reject(payload)); return null; }
      message.success(done ?? T.saved);
      return payload.data ?? {};
    } catch (error) { message.error(operatorMessage(error, t, "write")); return null; }
    finally { inFlight.current = false; setBusy(null); }
  };
  return {
    T, L, t, locale, can, permLoading: loading, client, busy, send, label, reject,
    issues: (codes: string[]) => codes.map(label).join(" · "),
    /** Unknown is a word, never 0. */
    money: (v: string | null | undefined) => v == null ? T.unknown : Number(v).toLocaleString(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
    pct: (v: string | null | undefined) => v == null ? T.unknown : `${Number(v).toLocaleString(locale, { maximumFractionDigits: 2 })}%`,
    sum: (v: { total: string | null; known: string; knownCount: number; count: number } | null | undefined) => {
      const f = (x: string) => Number(x).toLocaleString(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
      return !v || !v.count ? "—" : v.total != null ? f(v.total) : v.knownCount ? `${T.unknown} (${T.knownPart} ${f(v.known)}, ${v.knownCount}/${v.count})` : T.unknown;
    },
    /** Results keep the name from the time of sale; English readers get the shop's English name when there is one. */
    packageName: (ws: any, p: { packageId: string; name: string }): string => (L === "en" && ws.packages.find((x: any) => x.id === p.packageId)?.nameEn) || p.name,
    when: (iso: string | null | undefined) => iso ? new Date(iso).toLocaleString(locale, { timeZone: "Asia/Bangkok", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "",
  };
}

/** Runs one { status field data } query and turns every bad outcome into a visible retry box. */
export function useBuffetQuery(ui: BuffetUi, query: ReturnType<typeof gql>, field: string, variables: object, skip = false) {
  const q = useQuery(query, { variables, skip, fetchPolicy: "network-only", notifyOnNetworkStatusChange: true });
  const payload = q.data?.[field], ok = payload?.status === "OK";
  const problem = skip || q.loading ? null : q.error ? operatorMessage(q.error, ui.t) : payload && !ok ? ui.reject(payload) : null;
  return { data: ok ? payload.data : null, loading: q.loading, problem, reload: () => q.refetch().then(() => undefined, () => undefined) };
}
export function Loadable({ ui, q, children }: { ui: BuffetUi; q: { data: any; loading: boolean; problem: string | null; reload: () => Promise<void> }; children: ReactNode }) {
  if (q.problem) return <Card><Empty description={<>{ui.T.loadFailed}<br />{q.problem}</>}><Button onClick={() => void q.reload()}>{ui.T.retry}</Button></Empty></Card>;
  if (!q.data) return <Card><Skeleton active /></Card>;
  return <>{children}</>;
}

/** Fetch first, so a refusal is a message on this page and not a JSON tab. */
export function ExportButtons({ ui, query, small }: { ui: BuffetUi; query: Record<string, string | null | undefined>; small?: boolean }) {
  const [busy, setBusy] = useState("");
  const run = async (format: "xlsx" | "pdf") => {
    setBusy(format);
    try {
      const q = new URLSearchParams({ format, lang: ui.L });
      for (const [k, v] of Object.entries(query)) if (v) q.set(k, v);
      const res = await fetch(`/api/bms/buffet/export?${q}`, { cache: "no-store" });
      if (!res.ok) { const code = (await res.json().catch(() => null))?.error; message.error(code && hasBuffetLabel(code) ? ui.label(code) : ui.T.exportFailed); return; }
      const url = URL.createObjectURL(await res.blob()), a = document.createElement("a");
      a.href = url; a.download = /filename="([^"]+)"/.exec(res.headers.get("Content-Disposition") ?? "")?.[1] ?? `buffet.${format}`; a.click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    } catch { message.error(ui.T.exportFailed); }
    finally { setBusy(""); }
  };
  return <Space wrap>{(["xlsx", "pdf"] as const).map(f => <Button key={f} size={small ? "small" : "middle"} icon={<DownloadOutlined />} loading={busy === f} disabled={!!busy} onClick={() => void run(f)}>{f === "xlsx" ? ui.T.excel : ui.T.pdf}</Button>)}</Space>;
}

const PRODUCTS = gql`query BuffetProducts($search:String){bmsProducts(search:$search,limit:20){items{sku name}}}`;
/** Free text stays possible: product search needs product.view, which a buffet manager may not have. */
export function SkuInput({ ui, value, onChange, id }: { ui: BuffetUi; value?: string; onChange?: (v: string) => void; id?: string }) {
  const [options, setOptions] = useState<Array<{ value: string; label: string }>>([]), timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const search = (text: string) => { clearTimeout(timer.current); timer.current = setTimeout(() => {
    void ui.client.query({ query: PRODUCTS, variables: { search: text }, fetchPolicy: "network-only" })
      .then(r => setOptions(r.data.bmsProducts.items.map((p: any) => ({ value: p.sku, label: `${p.name} · ${p.sku}` }))), () => setOptions([])); }, 300); };
  return <AutoComplete id={id} value={value} onChange={onChange} onSearch={search} options={options} style={{ width: "100%" }} />;
}
