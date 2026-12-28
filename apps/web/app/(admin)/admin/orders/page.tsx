"use client";

import { useUiText, thaiUiText, type UiTranslator } from "@/lib/useUiText";
import { gql, useQuery, useMutation } from "@apollo/client";
import {
  Table,
  Button,
  Space,
  Tag,
  message,
  Alert,
  Popconfirm,
  Typography,
  Steps,
  Timeline,
  Avatar,
  Tooltip,
  Spin,
  Empty,
  Input,
  Select,
  Modal,
} from "antd";
import Link from "next/link";
import RestaurantRequestQueue from '@/components/RestaurantRequestQueue';
import HeldOrderEmails from '@/components/HeldOrderEmails';
import { useState, useMemo, useEffect, useRef } from "react";
import {
  ReloadOutlined,
  DollarOutlined,
  InboxOutlined,
  CarOutlined,
  CheckCircleOutlined,
  CloseCircleOutlined,
  RollbackOutlined,
  EnvironmentOutlined,
  DownOutlined,
  UpOutlined,
} from "@ant-design/icons";
import { useBmsPermissions } from "@/app/hooks/useBmsPermissions";
import { useIsMobile } from "@/app/hooks/useMediaQuery";
import AdminPageHeader, { ResponsiveStatusFilter } from "@/components/admin/AdminPageHeader";
import { AdminMobileList, AdminRecordCard } from "@/components/admin/AdminMobileList";
import { useI18n } from "@/lib/i18nContext";

// ---- Types --------------------------------------------------
type OrderStatus =
  | "PENDING" | "PAID" | "PACKING" | "SHIPPED" | "COMPLETED" | "CANCELLED" | "RETURNED";
type OrderOriginKind = "KIOSK_ONLY" | "POS_STAFF_ONLY" | "STAFF_BACKOFFICE_ONLY" | "ONLINE_ONLY" | "MIXED" | "MIXED_PARTIAL" | "PARTIAL" | "UNKNOWN";
const ORIGIN_KINDS: OrderOriginKind[] = ["KIOSK_ONLY", "POS_STAFF_ONLY", "STAFF_BACKOFFICE_ONLY", "ONLINE_ONLY", "MIXED", "MIXED_PARTIAL", "PARTIAL", "UNKNOWN"];

type OrderItem = { product_sku: string; product_name: string | null; size: string; qty: number; unit_price: number; line_amount: number };
type Order = {
  id: string;
  channel: string;
  originKind: OrderOriginKind;
  customer_ref: string | null;
  status: OrderStatus;
  total_amount: number;
  discount_amount: number;
  discountLines?: Array<{ source: string; label: string; amount: number; pointsUsed: number }>;
  shipping_fee: number;
  amount_due: number;
  deposit_paid: number;
  deposit_balance_due: number;
  deposit_status: string | null;
  coupon_code: string | null;
  fulfillmentType: "DELIVERY" | "PICKUP" | null;
  promisedAt: string | null;
  pendingRefundCount: number;
  pendingRefundAmount: number;
  pendingRefundSince: string | null;
  locationId: string | null;
  locationName: string | null;
  branchCode: string | null;
  posDeviceName: string | null;
  registeredPosNo: string | null;
  posShiftId: string | null;
  kioskRequestCodes: string[];
  created_at: string;
  updated_at: string;
  items: OrderItem[];
  hasShippingAddress: boolean;
  retailFulfillmentType: string | null;
  retailPickupReadyAt: string | null;
  quoteSiteAddress: string | null;
};

// ---- GraphQL ------------------------------------------------
const Q_ORDERS = gql`
  query BmsOrders($search: String, $status: BmsOrderStatus, $originKind: BmsOrderOriginKind, $locationId: ID, $limit: Int, $offset: Int) {
    bmsOrders(search: $search, status: $status, originKind: $originKind, locationId: $locationId, limit: $limit, offset: $offset) {
      id channel originKind customer_ref status total_amount discount_amount shipping_fee amount_due deposit_paid deposit_balance_due deposit_status coupon_code kioskRequestCodes
      locationId locationName branchCode posDeviceName registeredPosNo posShiftId fulfillmentType retailFulfillmentType retailPickupReadyAt quoteSiteAddress promisedAt pendingRefundCount pendingRefundAmount pendingRefundSince created_at updated_at hasShippingAddress
      discountLines { source label amount pointsUsed }
      items { product_sku product_name size qty unit_price line_amount }
    }
  }
`;
const Q_LOCATIONS = gql`
  query BmsOrderLocations {
    bmsOrderLocations { id name branchCode active }
  }
`;
const M_PACK = gql`mutation ($id: ID!) { bmsPackOrder(id: $id) }`;
const M_SHIP = gql`mutation ($id: ID!) { bmsShipOrder(id: $id) }`;
const M_RETAIL_READY = gql`mutation ($id: ID!) { bmsMarkRetailPickupReady(id: $id, confirmed: true) }`;
const M_RETAIL_HANDOVER = gql`mutation ($id: ID!) { bmsHandoverRetailPickup(id: $id, confirmed: true, proofMethod: "ORDER_CODE") }`;
const M_COMPLETE = gql`mutation ($id: ID!) { bmsCompleteOrder(id: $id) }`;
const M_CANCEL = gql`mutation ($id: ID!) { bmsCancelOrder(id: $id, confirmed: true) }`;
const M_RETURN = gql`mutation ($id: ID!) { bmsReturnOrder(id: $id, confirmed: true) }`;
const M_ISSUE_RETURN_LINK = gql`mutation ($orderId: ID!, $conversationId: ID!, $evidenceMessageId: ID!) {
  bmsIssueCustomerReturnToken(orderId: $orderId, conversationId: $conversationId, evidenceMessageId: $evidenceMessageId)
}`;
const M_REVOKE_RETURN_LINK = gql`mutation ($orderId: ID!) {
  bmsRevokeCustomerReturnTokens(orderId: $orderId, confirmed: true)
}`;
const STAFF_F = `id name avatar email`;
const Q_JOURNEY = gql`
  query ($orderId: ID!) {
    bmsOrderJourney(orderId: $orderId) {
      orderId channel status conversationId
      assignedStaff { ${STAFF_F} }
      helpers { ${STAFF_F} }
      steps { status at actorName reached branch }
      events { kind at text actorName }
      returnedTotal remainingAfterReturn pendingSettlementTotal
      amountDue paidTotal isDeposit depositStatus depositBalanceDue
    }
  }
`;

const STATUS_COLOR: Record<OrderStatus, string> = {
  PENDING: "orange",
  PAID: "blue",
  PACKING: "cyan",
  SHIPPED: "geekblue",
  COMPLETED: "green",
  CANCELLED: "default",
  RETURNED: "red",
};
function getStatusLabel(t: (key: string) => string): Record<OrderStatus, string> {
  return {
    PENDING: t("admin_orders.status_pending"),
    PAID: t("admin_orders.status_paid"),
    PACKING: t("admin_orders.status_packing"),
    SHIPPED: t("admin_orders.status_shipped"),
    COMPLETED: t("admin_orders.status_completed"),
    CANCELLED: t("admin_orders.status_cancelled"),
    RETURNED: t("admin_orders.status_returned"),
  };
}
const CHANNEL_COLOR: Record<string, string> = {
  line: "green", tiktok: "magenta", facebook: "blue", instagram: "purple", web: "geekblue",
  shopee: "orange", lazada: "purple", grabfood: "green", lineman: "lime", foodpanda: "magenta", test: "default",
};

const FILTERS = ["ALL", "PENDING", "PAID", "PACKING", "SHIPPED", "COMPLETED", "CANCELLED", "RETURNED"] as const;
const money = (n: number) => `${Number(n || 0).toLocaleString()} ฿`;
const orderSubtotal = (order: Order) =>
  order.items.reduce((sum, it) => sum + (Number(it.unit_price) || 0) * (Number(it.qty) || 0), 0);

function KioskOrderSource({ order, canOpenTrace, label }: { order: Order; canOpenTrace: boolean; label: string }) {
  if (!order.kioskRequestCodes?.length) return null;
  return <Space size={4} wrap>{order.kioskRequestCodes.map((code) => {
    const text = `${label} · ${code.slice(0, 8).toUpperCase()}`;
    return canOpenTrace && order.locationId
      ? <Link key={code} href={`/admin/restaurant-floor?locationId=${encodeURIComponent(order.locationId)}&requestCode=${encodeURIComponent(code)}#kiosk-trace`}><Tag color="red" style={{ cursor: "pointer" }}>{text}</Tag></Link>
      : <Tag key={code} color="red">{text}</Tag>;
  })}</Space>;
}

function originLabel(kind: OrderOriginKind, t: (key: string) => string): string {
  switch (kind) {
    case "KIOSK_ONLY": return t("admin_orders.origin_kiosk_only");
    case "POS_STAFF_ONLY": return t("admin_orders.origin_pos_staff_only");
    case "STAFF_BACKOFFICE_ONLY": return t("admin_orders.origin_staff_backoffice_only");
    case "ONLINE_ONLY": return t("admin_orders.origin_online_only");
    case "MIXED": return t("admin_orders.origin_mixed");
    case "MIXED_PARTIAL": return t("admin_orders.origin_mixed_partial");
    case "PARTIAL": return t("admin_orders.origin_partial");
    case "UNKNOWN": return t("admin_orders.origin_unknown");
  }
}

function OrderOriginBadge({ kind, t }: { kind: OrderOriginKind; t: (key: string) => string }) {
  const colors: Record<OrderOriginKind, string> = {
    KIOSK_ONLY: "red", POS_STAFF_ONLY: "blue", STAFF_BACKOFFICE_ONLY: "geekblue",
    ONLINE_ONLY: "green", MIXED: "purple", MIXED_PARTIAL: "gold", PARTIAL: "gold", UNKNOWN: "default",
  };
  return <Tag color={colors[kind] ?? "default"}>{originLabel(kind, t)}</Tag>;
}

function OrdersManagement() {
  const uiText = useUiText();
  const { t, lang } = useI18n();
  const STATUS_LABEL = useMemo(() => getStatusLabel(t), [t]);
  const { can } = useBmsPermissions();
  const isMobile = useIsMobile();
  const [filter, setFilter] = useState<(typeof FILTERS)[number]>("ALL");
  const [originFilter, setOriginFilter] = useState<OrderOriginKind | null>(null);
  const [locationFilter, setLocationFilter] = useState<string | null>(null);
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [offset, setOffset] = useState(0);
  const [returnLinkOrderId, setReturnLinkOrderId] = useState<string | null>(null);
  const [returnConversationId, setReturnConversationId] = useState("");
  const [returnMessageId, setReturnMessageId] = useState("");

  useEffect(() => {
    const orderId = new URLSearchParams(window.location.search).get("orderId")?.trim();
    if (orderId && /^[0-9a-f-]{36}$/i.test(orderId)) setSearchInput(orderId);
  }, []);

  useEffect(() => {
    const t = setTimeout(() => {
      const next = searchInput.trim();
      if (next !== search) {
        setOffset(0);
        setSearch(next);
      }
    }, 300);
    return () => clearTimeout(t);
  }, [searchInput, search]);

  const { data, loading, error, refetch } = useQuery(Q_ORDERS, {
    variables: { search: search || null, status: filter === "ALL" ? null : filter, originKind: originFilter, locationId: locationFilter, limit: 101, offset },
    fetchPolicy: "cache-and-network",
    pollInterval: 15000,
  });
  const { data: locData } = useQuery(Q_LOCATIONS, { fetchPolicy: "cache-and-network" });

  const onErr = (e: any) => message.error(e?.message || t("admin_orders.action_failed"));
  // handler ร่วม: mutation คืน Boolean — false = สถานะไม่ถูกต้อง
  const opts = (ok: string) => ({
    onCompleted: (d: any) => {
      Object.values(d || {})[0]
        ? (message.success(ok), refetch())
        : onErr({ message: t("admin_orders.invalid_status") });
    },
    onError: onErr,
  });

  const [pack, { loading: l2 }] = useMutation(M_PACK, opts(t("admin_orders.packing_success")));
  const [ship, { loading: l3 }] = useMutation(M_SHIP, opts(t("admin_orders.shipped_success")));
  const [markRetailReady, { loading: lRetailReady }] = useMutation(M_RETAIL_READY, opts(t("admin_orders.pickup_ready_success")));
  const [handoverRetail, { loading: lRetailHandover }] = useMutation(M_RETAIL_HANDOVER, opts(t("admin_orders.pickup_handover_success")));
  const [complete, { loading: l4 }] = useMutation(M_COMPLETE, opts(t("admin_orders.completed_success")));
  const [cancel, { loading: l5 }] = useMutation(M_CANCEL, opts(t("admin_orders.cancelled_success")));
  const [ret, { loading: l6 }] = useMutation(M_RETURN, opts(t("admin_orders.returned_success")));
  const [issueReturnLink, { loading: issuingReturnLink }] = useMutation(M_ISSUE_RETURN_LINK);
  const [revokeReturnLink, { loading: revokingReturnLink }] = useMutation(M_REVOKE_RETURN_LINK);
  const issueCustomerLink = async (orderId: string) => {
    try {
      const result = await issueReturnLink({ variables: { orderId, conversationId: returnConversationId.trim(),
        evidenceMessageId: returnMessageId.trim() } });
      const token = result.data?.bmsIssueCustomerReturnToken?.token;
      if (!token) throw new Error(t("admin_orders.return_link_failed"));
      const url = `${window.location.origin}/returns/${encodeURIComponent(token)}`;
      try {
        await navigator.clipboard.writeText(url);
        message.success(t("admin_orders.return_link_copied"));
      } catch {
        Modal.info({ title: t("admin_orders.return_link_issue"), content: <Typography.Text copyable>{url}</Typography.Text> });
      }
      setReturnLinkOrderId(null);
      setReturnConversationId("");
      setReturnMessageId("");
    } catch (error: any) {
      Modal.error({ title: t("admin_orders.return_link_failed"), content: error?.message || t("admin_orders.return_link_failed") });
    }
  };
  const busy = l2 || l3 || lRetailReady || lRetailHandover || l4 || l5 || l6;

  const fetchedOrders: Order[] = data?.bmsOrders || [];
  const orders = fetchedOrders.slice(0, 100);
  const hasOlderOrders = fetchedOrders.length > 100;

  // Realtime is the fast path; the 15s query poll above is the recovery path when a socket event
  // is missed. Both use the authoritative server query rather than inserting guessed rows locally.
  useEffect(() => {
    const refresh = () => { void refetch(); };
    window.addEventListener("bms:order-action", refresh);
    return () => window.removeEventListener("bms:order-action", refresh);
  }, [refetch]);
  const locations: Array<{ id: string; name: string; branchCode: string; active: boolean }> = locData?.bmsOrderLocations ?? [];

  const actionsFor = (r: Order) => {
    const v = { variables: { id: r.id } };
    const btns: any[] = [];
    const payBtn = <Link key="pay" href={`/admin/payment?orderId=${encodeURIComponent(r.id)}`}>
      <Button type="link" size="small" icon={<DollarOutlined />} disabled={busy}>{t("admin_orders.btn_pay")}</Button>
    </Link>;
    const packBtn = <Button key="pack" type="link" size="small" icon={<InboxOutlined />} disabled={busy} onClick={() => pack(v)}>{r.fulfillmentType && !r.retailFulfillmentType ? t("admin_orders.btn_accept") : t("admin_orders.btn_pack")}</Button>;
    const retailPickup = r.retailFulfillmentType === "PICKUP";
    const readyBtn = <Popconfirm key="ready" title={t("admin_orders.pickup_ready_confirm_title")} description={t("admin_orders.pickup_ready_confirm_desc")} okText={t("admin_orders.btn_ready")} cancelText={t("admin_orders.cancel_text")} disabled={busy} onConfirm={() => markRetailReady(v)}>
      <Button type="link" size="small" icon={<CheckCircleOutlined />} disabled={busy}>{t("admin_orders.btn_ready")}</Button>
    </Popconfirm>;
    const shipBtn = r.hasShippingAddress ? (
      <Popconfirm key="ship" title={retailPickup ? t("admin_orders.pickup_confirm_title") : t("admin_orders.ship_confirm_title")} description={r.quoteSiteAddress ? `${t("admin_orders.quote_site_address")}: ${r.quoteSiteAddress} · ${t("admin_orders.ship_confirm_desc")}` : retailPickup ? t("admin_orders.pickup_confirm_desc") : t("admin_orders.ship_confirm_desc")} okText={retailPickup ? t("admin_orders.btn_handover") : t("admin_orders.ship_ok_text")} cancelText={t("admin_orders.cancel_text")} disabled={busy} onConfirm={() => retailPickup ? handoverRetail(v) : ship(v)}>
        <Button type="link" size="small" icon={<CarOutlined />} disabled={busy}>{retailPickup ? t("admin_orders.btn_handover") : t("admin_orders.btn_ship")}</Button>
      </Popconfirm>
    ) : (
      <Space key="ship" size={4}>
        <Tooltip title={t("admin_orders.no_shipping_address_tooltip")}>
          <Button type="link" size="small" icon={<CarOutlined />} disabled>{t("admin_orders.btn_ship")}</Button>
        </Tooltip>
        <Link href="/admin/customers"><Button type="link" size="small" icon={<EnvironmentOutlined />}>{t("admin_orders.btn_add_address")}</Button></Link>
      </Space>
    );
    const doneBtn = <Button key="done" type="link" size="small" icon={<CheckCircleOutlined />} disabled={busy} onClick={() => complete(v)}>{t("admin_orders.btn_done")}</Button>;
    const cancelBtn = <CancelBtn key="c" onOk={() => cancel(v)} disabled={busy} t={t} />;
    const returnBtn = <ReturnBtn key="r" onOk={() => ret(v)} disabled={busy} t={t} />;
    const returnLinkBtn = <Button key="return-link" type="link" size="small" disabled={issuingReturnLink}
      onClick={() => setReturnLinkOrderId(r.id)}>{t("admin_orders.return_link_issue")}</Button>;
    const revokeLinkBtn = <Popconfirm key="revoke-return-link" title={t("admin_orders.return_link_revoke_confirm")}
      okText={t("admin_orders.return_link_revoke")} cancelText={t("common.cancel")}
      onConfirm={async () => {
        try { await revokeReturnLink({ variables: { orderId: r.id } }); message.success(t("admin_orders.return_link_revoked")); }
        catch (error: any) { message.error(error?.message || t("admin_orders.return_link_failed")); }
      }}>
      <Button type="link" size="small" disabled={revokingReturnLink}>{t("admin_orders.return_link_revoke")}</Button>
    </Popconfirm>;

    switch (r.status) {
      case "PENDING":
        if (can("payment.view")) btns.push(payBtn);
        if (can("order.cancel")) btns.push(cancelBtn);
        break;
      case "PAID":
        if (can("order.ship")) btns.push(packBtn);
        if (can("order.cancel")) btns.push(cancelBtn);
        break;
      case "PACKING":
        if (can("order.ship")) btns.push(retailPickup && !r.retailPickupReadyAt ? readyBtn : shipBtn);
        if (can("order.cancel")) btns.push(cancelBtn);
        break;
      case "SHIPPED":
        if (can("order.pay")) btns.push(doneBtn);
        if (can("order.return")) btns.push(returnBtn, returnLinkBtn, revokeLinkBtn);
        break;
      case "COMPLETED":
        if (can("order.return")) btns.push(returnBtn, returnLinkBtn, revokeLinkBtn);
        break;
    }
    return btns.length ? btns : [<span key="none" style={{ color: "#999" }}>—</span>];
  };

  const columns = useMemo(
    () => [
      { title: uiText("admin_ui.en_order_1d757"), dataIndex: "id", key: "id", width: 180,
        render: (id: string, r: Order) => <Space direction="vertical" size={3}>
          <Typography.Text code>{id.slice(0, 8)}</Typography.Text>
          <KioskOrderSource order={r} canOpenTrace={can("restaurant.floor.manage")} label={t("admin_orders.kiosk_source")} />
        </Space> },
      { title: uiText("admin_ui.en_channel_879f0"), dataIndex: "channel", key: "channel", width: 90,
        render: (c: string) => <Tag color={CHANNEL_COLOR[c] || "default"}>{c}</Tag> },
      { title: t("admin_orders.origin_column"), dataIndex: "originKind", key: "originKind", width: 190,
        render: (kind: OrderOriginKind) => <OrderOriginBadge kind={kind} t={t} /> },
      { title: uiText("admin_ui.en_customer_0e857"), dataIndex: "customer_ref", key: "customer_ref",
        render: (c: string | null) => c || <span style={{ color: "#999" }}>—</span> },
      {
        title: t("admin_orders.col_branch"), key: "branch", width: 170,
        render: (_: any, r: Order) => r.locationName ? (
          <Space direction="vertical" size={0}>
            <Typography.Text>{r.locationName}</Typography.Text>
            <Typography.Text type="secondary" style={{ fontSize: 11 }}>
              {r.branchCode ? t("admin_orders.branch_code", { code: r.branchCode }) : "—"}
              {r.registeredPosNo ? ` · POS#${r.registeredPosNo}` : ""}
            </Typography.Text>
          </Space>
        ) : <Typography.Text type="secondary">—</Typography.Text>,
      },
      { title: uiText("admin_ui.en_items_44d25"), key: "items",
        render: (_: any, r: Order) => <span>{t("admin_orders.col_items", { qty: r.items.reduce((n, it) => n + it.qty, 0), count: r.items.length })}</span> },
      { title: t("admin_orders.col_amount_due"), dataIndex: "amount_due", key: "amount_due", width: 130, align: "right" as const,
        render: (v: number, r: Order) => (
          <Space direction="vertical" size={0} style={{ textAlign: "right" }}>
            <Typography.Text>{money(v)}</Typography.Text>
            {Number(r.shipping_fee || 0) > 0 && (
              <Typography.Text type="secondary" style={{ fontSize: 11 }}>
                {t("admin_orders.incl_shipping", { value: money(r.shipping_fee) })}
              </Typography.Text>
            )}
            {Number(r.discount_amount || 0) > 0 && (
              <Typography.Text type="danger" style={{ fontSize: 11 }}>
                -{money(r.discount_amount)} {r.coupon_code ? `(${r.coupon_code})` : ""}
              </Typography.Text>
            )}
            {Number(r.deposit_paid || 0) > 0 && (
              <>
                <Typography.Text type="secondary" style={{ fontSize: 11 }}>
                  {t("admin_orders.deposit_received")} {money(r.deposit_paid)}
                </Typography.Text>
                {Number(r.deposit_balance_due || 0) > 0 && (
                  <Typography.Text type="warning" style={{ fontSize: 11 }}>
                    {t("admin_orders.deposit_balance_due")} {money(r.deposit_balance_due)}
                  </Typography.Text>
                )}
              </>
            )}
            {r.pendingRefundCount > 0 && (
              <Typography.Text type="warning" style={{ fontSize: 11 }}>
                {t("admin_orders.refund_queue", {
                  amount: money(r.pendingRefundAmount),
                  hours: Math.max(0, Math.floor((Date.now() - new Date(r.pendingRefundSince || Date.now()).getTime()) / 3600000)),
                })}
              </Typography.Text>
            )}
          </Space>
        ) },
      { title: uiText("admin_ui.en_status_bae7d"), dataIndex: "status", key: "status", width: 130,
        render: (s: OrderStatus) => <Tag color={STATUS_COLOR[s]}>{s} · {STATUS_LABEL[s]}</Tag> },
      { title: t("admin_orders.col_updated"), dataIndex: "updated_at", key: "updated_at", width: 160,
        render: (d: string) => new Date(d).toLocaleString(uiText.locale) },
      { title: t("admin_orders.col_actions"), key: "actions", width: 220,
        render: (_: any, r: Order) => <Space size="small">{actionsFor(r)}</Space> },
    ],
    [uiText, busy, can, t, STATUS_LABEL]
  );

  if (error) return <Alert closable type="error" message={t("admin_orders.load_error")} description={error.message} showIcon />;

  return (
    <div>
      <Modal open={!!returnLinkOrderId} title={t("admin_orders.return_link_verify_title")}
        onCancel={() => setReturnLinkOrderId(null)} onOk={() => returnLinkOrderId && void issueCustomerLink(returnLinkOrderId)}
        okText={t("admin_orders.return_link_issue")} okButtonProps={{ disabled: !returnConversationId.trim() || !/^\d+$/.test(returnMessageId) }}
        confirmLoading={issuingReturnLink}>
        <Typography.Paragraph>{t("admin_orders.return_link_verify_desc")}</Typography.Paragraph>
        <Typography.Paragraph copyable>{lang === "en" ? "Request a return link" : "ขอลิงก์คืนสินค้า"}</Typography.Paragraph>
        <Space direction="vertical" style={{ width: "100%" }}>
          <Input aria-label={t("admin_orders.return_link_conversation_id")} placeholder={t("admin_orders.return_link_conversation_id")}
            value={returnConversationId} onChange={event => setReturnConversationId(event.target.value)} />
          <Input aria-label={t("admin_orders.return_link_message_id")} placeholder={t("admin_orders.return_link_message_id")}
            inputMode="numeric" value={returnMessageId} onChange={event => setReturnMessageId(event.target.value)} />
        </Space>
      </Modal>
      <RestaurantRequestQueue english={lang === 'en'} canReview={can('order.create')} />
      <AdminPageHeader title={t("admin_orders.page_title")}>
        <Input.Search
          placeholder={t("admin_orders.search_placeholder")}
          allowClear
          style={{ width: isMobile ? "100%" : 260 }}
          value={searchInput}
          onChange={(e) => setSearchInput(e.target.value)}
        />
        <ResponsiveStatusFilter
          options={FILTERS}
          value={filter}
          onChange={(value) => { setOffset(0); setFilter(value); }}
          labels={{ ALL: t("admin_orders.status_all"), ...STATUS_LABEL }}
        />
        <Select
          allowClear
          aria-label={t("admin_orders.origin_filter")}
          placeholder={t("admin_orders.origin_filter")}
          style={{ width: isMobile ? "100%" : 230 }}
          value={originFilter ?? undefined}
          onChange={(value) => { setOffset(0); setOriginFilter(value ?? null); }}
          options={ORIGIN_KINDS.map((kind) => ({ value: kind, label: originLabel(kind, t) }))}
        />
        <Select
          allowClear
          placeholder={t("admin_orders.branch_filter_placeholder")}
          style={{ width: isMobile ? "100%" : 220 }}
          value={locationFilter ?? undefined}
          onChange={(value) => { setOffset(0); setLocationFilter(value ?? null); }}
          options={locations.map((l) => ({ value: l.id, label: `${l.name} (${l.branchCode})` }))}
        />
        <Button icon={<ReloadOutlined />} onClick={() => refetch()} loading={loading}>{t("admin_orders.refresh")}</Button>
        {can("order.return") && <Link href="/admin/return-requests"><Button>{t("admin_orders.return_requests_queue")}</Button></Link>}
      </AdminPageHeader>

      <Alert
        type="info" showIcon closable style={{ marginBottom: 16 }}
        message={t("admin_orders.workflow_hint")}
      />
      {can("order.view") && <HeldOrderEmails canResend={can("order.cancel")} />}
      {can("restaurant.floor.manage") && <Alert
        type="info" showIcon closable style={{ marginBottom: 16 }}
        message={<>{t("admin_orders.kiosk_not_order_hint")} <Link href="/admin/restaurant-floor#kiosk-trace">{t("admin_orders.kiosk_trace_link")}</Link></>}
      />}

      {isMobile ? (
        <AdminMobileList
          key={`${search}-${filter}-${originFilter}-${locationFilter}-${offset}`}
          loading={loading}
          dataSource={orders}
          rowKey={(o) => o.id}
          totalText={(n) => (offset > 0 || hasOlderOrders)
            ? t("admin.batch_loaded", { count: n })
            : t("admin_orders.total_orders", { n })}
          renderItem={(r) => <MobileOrderCard key={r.id} order={r} actions={actionsFor(r)} canOpenTrace={can("restaurant.floor.manage")} />}
          emptyText={t("admin_orders.empty_no_orders")}
        />
      ) : (
        <Table
          key={`${search}-${filter}-${originFilter}-${locationFilter}-${offset}`}
          rowKey="id" loading={loading} dataSource={orders} columns={columns}
          scroll={{ x: "max-content" }}
          expandable={{ expandedRowRender: (r: Order) => <OrderDetails order={r} /> }}
          pagination={{ pageSize: 20, showSizeChanger: true, pageSizeOptions: [10, 20, 50, 100], showTotal: (count) => (offset > 0 || hasOlderOrders)
            ? t("admin.batch_loaded", { count })
            : uiText("admin_ui.en_total_order_s_04c66", { v0: count }) }}
        />
      )}
      {(offset > 0 || hasOlderOrders) && (
        <Space wrap style={{ display: "flex", justifyContent: "center", marginTop: 16 }}>
          <Button disabled={loading || offset === 0} onClick={() => setOffset(Math.max(0, offset - 100))}>
            {t("admin.batch_previous")}
          </Button>
          <Typography.Text type="secondary">
            {t("admin.batch_range", { from: offset + 1, to: offset + orders.length })}
          </Typography.Text>
          <Button disabled={loading || !hasOlderOrders} onClick={() => setOffset(offset + 100)}>
            {t("admin.batch_next")}
          </Button>
        </Space>
      )}
    </div>
  );
}

const ITEM_COLUMNS = (uiText: UiTranslator = thaiUiText) => ([
  { title: uiText("admin_ui.product_sku_c1e5b"), dataIndex: "product_sku", key: "sku",
    render: (_: string, it: OrderItem) => (
      <Space direction="vertical" size={0}>
        <Typography.Text>{it.product_name || it.product_sku}</Typography.Text>
        {it.product_name && it.product_name !== it.product_sku && (
          <Typography.Text code style={{ fontSize: 12 }}>{it.product_sku}</Typography.Text>
        )}
      </Space>
    ) },
  { title: uiText("admin_ui.en_size_b7152"), dataIndex: "size", key: "size", width: 80 },
  { title: uiText("admin_ui.en_qty_1e5ff"), dataIndex: "qty", key: "qty", width: 80, align: "right" as const },
  { title: uiText("admin_ui.en_unit_price_1eea6"), dataIndex: "unit_price", key: "up", width: 120, align: "right" as const,
    render: (v: number) => money(v) },
  { title: uiText("admin_ui.en_line_total_2d1a0"), key: "lt", width: 120, align: "right" as const,
    render: (_: any, it: OrderItem) => money(it.line_amount) },
]);

/** เส้นทางออร์เดอร์ + รายการสินค้า + สรุปยอด — ใช้ทั้งแถวขยายของตาราง (desktop) และการ์ด (มือถือ) */
/**
 * ความกว้างที่ "มองเห็นจริง" ของแถวที่กางออก
 *
 * ตารางด้านนอกใช้ scroll={{x:"max-content"}} → <td> ของแถวที่กางออกกว้างเท่าผลรวม
 * ทุกคอลัมน์ (วัดได้ ~1800px) เนื้อหาข้างในจึงยืดตามไปด้วย ของที่จัดชิดขวา เช่นยอดรวม
 * และคอลัมน์ Line Total จะหลุดออกนอกจอ (ต้องเลื่อนขวาอีก ~750px จึงเห็น)
 *
 * ตรึงความกว้างไว้เป็นเลขคงที่ก็แก้การล้นได้ แต่เสียพื้นที่ที่เหลือไปเปล่า ๆ
 * (วัดที่พื้นที่ 1040px: คงที่ 900px เหลือช่องว่าง 131px · วัดจริงได้ 1028px เหลือ 3px)
 * จึงวัด clientWidth ของ scroll container เอา แล้วหักช่องไฟของ <td>
 */
function useVisibleRowWidth() {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState<number | undefined>(undefined);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const scroller = el.closest(".ant-table-content, .ant-table-body") as HTMLElement | null;
    if (!scroller) return; // ไม่เจอ (เช่น AntD เปลี่ยนโครง) → ปล่อยให้ตกไปใช้ maxWidth สำรอง
    const measure = () => {
      const td = el.parentElement;
      const pad = td ? (() => { const cs = getComputedStyle(td); return parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight); })() : 0;
      setWidth(Math.max(0, scroller.clientWidth - pad));
    };
    measure();
    // ย่อ/ขยายหน้าต่างหรือยุบ sidebar แล้วต้องวัดใหม่ ไม่งั้นค้างความกว้างเดิม
    const ro = new ResizeObserver(measure);
    ro.observe(scroller);
    return () => ro.disconnect();
  }, []);
  return { ref, width };
}

function OrderDetails({ order: r }: { order: Order }) {
  const uiText = useUiText();
  const { t } = useI18n();
  const { ref: wrapRef, width: visibleWidth } = useVisibleRowWidth();
  // ยอดคืนจาก journey (bmsOrderJourney) — คนละ query กับ order list ด้านบน
  // journey โหลดทีหลัง เลยต้องบับเบิลค่าขึ้นมาแทนที่จะยิง query ซ้ำสองรอบ
  const [returnSummary, setReturnSummary] = useState<{ returnedTotal: number; remainingAfterReturn: number } | null>(null);
  return (
    <div
      ref={wrapRef}
      style={{
        display: "flex", flexDirection: "column", gap: 16,
        width: visibleWidth,
        // สำรองไว้เผื่อวัดไม่ได้ — กันไม่ให้กลับไปยืดเต็ม 1800px
        maxWidth: visibleWidth ?? 900,
        // ตรึงซ้ายไว้ให้ยังอยู่ในสายตาแม้เลื่อนตารางไปทางขวา (ทดสอบแล้วเหลือขอบ 2px)
        position: "sticky", left: 0,
      }}
    >
      <OrderJourney orderId={r.id} onReturnSummary={setReturnSummary} />
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        <Tag color={r.locationName ? "blue" : "default"}>
          {t("admin_orders.sale_branch")}: {r.locationName ?? "—"}{r.branchCode ? ` (${r.branchCode})` : ""}
        </Tag>
        {r.registeredPosNo && <Tag>POS#{r.registeredPosNo}</Tag>}
        {r.posShiftId && <Tag>{t("admin_orders.shift_short")}: {r.posShiftId.slice(0, 8)}</Tag>}
        {r.fulfillmentType && <Tag color="purple">
          {r.fulfillmentType === "PICKUP" ? t("admin_orders.fulfillment_pickup") : t("admin_orders.fulfillment_delivery")}
        </Tag>}
        {r.quoteSiteAddress && <Typography.Text>{t("admin_orders.quote_site_address")}: {r.quoteSiteAddress}</Typography.Text>}
        {r.promisedAt && <Tag>{t("admin_orders.promised_at")}: {new Date(r.promisedAt).toLocaleString(uiText.locale)}</Tag>}
      </div>
      <div>
        <Typography.Text type="secondary" style={{ fontSize: 12 }}>{t("admin_orders.items_label")}</Typography.Text>
        <Table style={{ marginTop: 6 }} rowKey={(it) => `${it.product_sku}-${it.size}`} dataSource={r.items} columns={ITEM_COLUMNS(uiText)} pagination={false} size="small" scroll={{ x: "max-content" }} />
        <div style={{ marginTop: 8, display: "flex", justifyContent: "flex-end" }}>
          <Space direction="vertical" size={2} style={{ minWidth: 0, width: "100%", maxWidth: 320 }}>
            <div style={{ display: "flex", justifyContent: "space-between", gap: 16 }}>
              <Typography.Text type="secondary">{t("admin_orders.subtotal")}</Typography.Text>
              <Typography.Text>{money(orderSubtotal(r))}</Typography.Text>
            </div>
            {/* ส่วนลดหลายชั้น (7.96) แตกเป็นบรรทัดตามที่มา — บิลเก่าที่ยังไม่มี
                discountLines ตกไปใช้บรรทัดรวมเดิมเหมือนเคย */}
            {(r.discountLines?.length ?? 0) > 0 ? (
              r.discountLines!.map((line) => (
                <div key={line.source} style={{ display: "flex", justifyContent: "space-between", gap: 16 }}>
                  <Typography.Text type="secondary">{line.label}</Typography.Text>
                  <Typography.Text type="danger">-{money(line.amount)}</Typography.Text>
                </div>
              ))
            ) : Number(r.discount_amount || 0) > 0 && (
              <div style={{ display: "flex", justifyContent: "space-between", gap: 16 }}>
                <Typography.Text type="secondary">{t("admin_orders.discount")}{r.coupon_code ? ` (${r.coupon_code})` : ""}</Typography.Text>
                <Typography.Text type="danger">-{money(r.discount_amount)}</Typography.Text>
              </div>
            )}
            {Number(r.shipping_fee || 0) > 0 && (
              <div style={{ display: "flex", justifyContent: "space-between", gap: 16 }}>
                <Typography.Text type="secondary">{t("admin_orders.shipping_fee")}</Typography.Text>
                <Typography.Text>{money(r.shipping_fee)}</Typography.Text>
              </div>
            )}
            <div style={{ display: "flex", justifyContent: "space-between", gap: 16, borderTop: "1px solid var(--app-border, #eee)", paddingTop: 6 }}>
              <Typography.Text strong>{t("admin_orders.net_total")}</Typography.Text>
              <Typography.Text strong>{money(r.amount_due)}</Typography.Text>
            </div>
            {/* ยอดขายเดิมข้างบนห้ามแก้ย้อนหลัง (เอกสารขายเดิม — ดูคอมเมนต์ที่
                getOrderJourney) แต่บิลที่คืนไปแล้วต้องมีบรรทัดบอกว่าเหลือจริงเท่าไร
                ไม่งั้นคนอ่านเข้าใจว่าลูกค้ายังติดหนี้/ร้านยังไม่ได้จ่ายคืนเต็มยอด */}
            {returnSummary && returnSummary.returnedTotal > 0 && (
              <>
                <div style={{ display: "flex", justifyContent: "space-between", gap: 16 }}>
                  <Typography.Text type="secondary">{t("admin_orders.returned_total")}</Typography.Text>
                  <Typography.Text type="danger">-{money(returnSummary.returnedTotal)}</Typography.Text>
                </div>
                <div style={{ display: "flex", justifyContent: "space-between", gap: 16, borderTop: "1px dashed var(--app-border, #eee)", paddingTop: 6 }}>
                  <Typography.Text strong>{t("admin_orders.remaining_after_return")}</Typography.Text>
                  <Typography.Text strong type="success">{money(returnSummary.remainingAfterReturn)}</Typography.Text>
                </div>
              </>
            )}
          </Space>
        </div>
      </div>
    </div>
  );
}

/** 1 ออร์เดอร์ = 1 การ์ดบนมือถือ — รายละเอียด (journey/รายการ) กางในการ์ดเดียวกัน */
function MobileOrderCard({ order: r, actions, canOpenTrace }: { order: Order; actions: React.ReactNode; canOpenTrace: boolean }) {
  const uiText = useUiText();
  const { t } = useI18n();
  const STATUS_LABEL = useMemo(() => getStatusLabel(t), [t]);
  const [open, setOpen] = useState(false);
  return (
    <AdminRecordCard
      title={
        <Space size={6} wrap>
          <Typography.Text code>{r.id.slice(0, 8)}</Typography.Text>
          <KioskOrderSource order={r} canOpenTrace={canOpenTrace} label={t("admin_orders.kiosk_source")} />
        </Space>
      }
      extra={<Tag color={STATUS_COLOR[r.status]} style={{ marginInlineEnd: 0 }}>{STATUS_LABEL[r.status]}</Tag>}
      fields={[
        { label: t("admin_orders.channel_column"), value: <Tag color={CHANNEL_COLOR[r.channel] || "default"}>{r.channel}</Tag> },
        { label: t("admin_orders.origin_column"), value: <OrderOriginBadge kind={r.originKind} t={t} /> },
        { label: t("admin_orders.customer_label"), value: r.customer_ref || <span style={{ color: "#999" }}>—</span> },
        { label: t("admin_orders.sale_branch"), value: r.locationName ? `${r.locationName}${r.branchCode ? ` (${r.branchCode})` : ""}` : "—" },
        ...(r.quoteSiteAddress ? [{ label: t("admin_orders.quote_site_address"), value: r.quoteSiteAddress }] : []),
        { label: t("admin_orders.items_short_label"), value: t("admin_orders.col_items", { qty: r.items.reduce((n, it) => n + it.qty, 0), count: r.items.length }) },
        {
          label: t("admin_orders.col_amount_due"),
          value: (
            <>
              <Typography.Text strong>{money(r.amount_due)}</Typography.Text>
              {Number(r.shipping_fee || 0) > 0 && (
                <Typography.Text type="secondary" style={{ fontSize: 11, display: "block" }}>
                  {t("admin_orders.incl_shipping", { value: money(r.shipping_fee) })}
                </Typography.Text>
              )}
              {Number(r.discount_amount || 0) > 0 && (
                <Typography.Text type="danger" style={{ fontSize: 11, display: "block" }}>
                  -{money(r.discount_amount)} {r.coupon_code ? `(${r.coupon_code})` : ""}
                </Typography.Text>
              )}
              {Number(r.deposit_paid || 0) > 0 && (
                <>
                  <Typography.Text type="secondary" style={{ fontSize: 11, display: "block" }}>
                    {t("admin_orders.deposit_received")} {money(r.deposit_paid)}
                  </Typography.Text>
                  {Number(r.deposit_balance_due || 0) > 0 && (
                    <Typography.Text type="warning" style={{ fontSize: 11, display: "block" }}>
                      {t("admin_orders.deposit_balance_due")} {money(r.deposit_balance_due)}
                    </Typography.Text>
                  )}
                </>
              )}
            </>
          ),
        },
        { label: t("admin_orders.updated_label"), value: fmtDT(r.updated_at, uiText) },
      ]}
      footer={open ? <div style={{ marginTop: 12 }}><OrderDetails order={r} /></div> : null}
      actions={
        <>
          {actions}
          <Button
            type="link" size="small" style={{ marginLeft: "auto" }}
            icon={open ? <UpOutlined /> : <DownOutlined />}
            onClick={() => setOpen((v) => !v)}
          >
            {open ? t("admin_orders.collapse") : t("admin_orders.details")}
          </Button>
        </>
      }
    />
  );
}

function CancelBtn({ onOk, disabled, t }: { onOk: () => void; disabled: boolean; t: (key: string) => string }) {
  return (
    <Popconfirm title={t("admin_orders.cancel_confirm_title")} description={t("admin_orders.cancel_confirm_desc")} okText={t("admin_orders.cancel_ok_text")} okButtonProps={{ danger: true }} cancelText={t("admin_orders.no_text")} disabled={disabled} onConfirm={onOk}>
      <Button type="link" size="small" danger icon={<CloseCircleOutlined />} disabled={disabled}>{t("admin_orders.btn_cancel")}</Button>
    </Popconfirm>
  );
}
function ReturnBtn({ onOk, disabled, t }: { onOk: () => void; disabled: boolean; t: (key: string) => string }) {
  return (
    <Popconfirm title={t("admin_orders.return_confirm_title")} description={t("admin_orders.return_confirm_desc")} okText={t("admin_orders.return_ok_text")} cancelText={t("admin_orders.no_text")} disabled={disabled} onConfirm={onOk}>
      <Button type="link" size="small" icon={<RollbackOutlined />} disabled={disabled}>{t("admin_orders.btn_return")}</Button>
    </Popconfirm>
  );
}

// ---- Order journey (ต้นทางแชท + stepper + timeline) ----
type StaffRef = { id: string; name: string | null; avatar: string | null; email: string | null };
type JStep = { status: string; at: string | null; actorName: string | null; reached: boolean; branch: boolean };
type JEvent = { kind: string; at: string; text: string; actorName: string | null };

const CHANNEL_COLOR_O: Record<string, string> = { line: "green", tiktok: "magenta", facebook: "blue", instagram: "purple", web: "geekblue" };
const fmtDT = (iso?: string | null, uiText: UiTranslator = thaiUiText) =>
  iso ? new Date(iso).toLocaleString(uiText.locale, { timeZone: "Asia/Bangkok", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "—";

function StaffChip({ s, size = 22 }: { s: StaffRef; size?: number }) {
  return (
    <Tooltip title={s.name || s.email || s.id}>
      <Avatar size={size} src={s.avatar || undefined} style={{ fontSize: size <= 22 ? 10 : 12, backgroundColor: "#1677ff" }}>
        {(s.name || "?").slice(0, 1).toUpperCase()}
      </Avatar>
    </Tooltip>
  );
}

function OrderJourney({
  orderId,
  onReturnSummary,
}: {
  orderId: string;
  // ยอดคืน/คงเหลือของ journey ตัวนี้เป็นข้อมูลเดียวกับที่การ์ดสรุปรายการสินค้า
  // (นอก component นี้) ต้องใช้ต่อ — บับเบิลขึ้นแทนยิง query ซ้ำ
  onReturnSummary?: (v: { returnedTotal: number; remainingAfterReturn: number } | null) => void;
}) {
  const uiText = useUiText();
  const { t } = useI18n();
  const isMobile = useIsMobile();
  const { data, loading } = useQuery(Q_JOURNEY, { variables: { orderId }, fetchPolicy: "cache-and-network" });
  const j = data?.bmsOrderJourney;
  useEffect(() => {
    onReturnSummary?.(
      j ? { returnedTotal: j.returnedTotal, remainingAfterReturn: j.remainingAfterReturn } : null
    );
    // เคลียร์ทิ้งตอน unmount (สลับไปดูออร์เดอร์อื่น) กันค่าของบิลก่อนหน้าค้าง
    return () => onReturnSummary?.(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [j?.returnedTotal, j?.remainingAfterReturn]);
  if (loading && !j) return <div style={{ padding: 16, textAlign: "center" }}><Spin size="small" /></div>;
  if (!j) return <Empty description={t("admin_orders.no_journey")} image={Empty.PRESENTED_IMAGE_SIMPLE} />;

  const steps: JStep[] = j.steps || [];
  const events: JEvent[] = j.events || [];
  const helpers: StaffRef[] = j.helpers || [];

  const stepItems = steps.map((s) => ({
    title: <span style={{ fontSize: 12 }}>{getStatusLabel(t)[s.status as OrderStatus] ?? s.status}</span>,
    description: (
      <span style={{ fontSize: 11, lineHeight: 1.3, display: "inline-block" }}>
        {fmtDT(s.at, uiText)}{s.actorName ? <><br />{s.actorName}</> : null}
      </span>
    ),
    status: s.branch ? ("error" as const) : s.reached ? ("finish" as const) : ("wait" as const),
  }));

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      {/* จุดเริ่มต้น */}
      <div style={{ display: "flex", flexWrap: "wrap", gap: 20, alignItems: "center", padding: "10px 12px", background: "var(--app-surface-2, rgba(148,163,184,0.08))", borderRadius: 8 }}>
        <Space size={6}>
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>{t("admin_orders.origin_label")}</Typography.Text>
          <Tag color={CHANNEL_COLOR_O[j.channel] || "default"}>{j.channel}</Tag>
          {j.conversationId
            ? <Link href={`/admin/inbox?c=${j.conversationId}`} style={{ fontSize: 12 }}>{t("admin_orders.open_chat")}</Link>
            : <Typography.Text type="secondary" style={{ fontSize: 12 }}>{t("admin_orders.no_origin_chat")}</Typography.Text>}
        </Space>
        {(j.assignedStaff || helpers.length > 0) && (
          <Space size={6}>
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>{t("admin_orders.assigned_staff_label")}</Typography.Text>
            {j.assignedStaff && <StaffChip s={j.assignedStaff} />}
            {helpers.map((h) => <StaffChip key={h.id} s={h} size={18} />)}
          </Space>
        )}
      </div>

      {/* บิลมัดจำ (9.0) — หน้านี้เคยไม่มีอะไรบอกเลยว่าบิลนี้ต่างจากบิลค้างจ่ายธรรมดา
          ทั้งที่เงินเข้ามาแล้วส่วนหนึ่งและของถูกจองไว้ · คอลัมน์ "ยอดชำระ" ในตารางแสดง
          ยอดบิลเต็มเสมอ คนที่มาตรวจยอดจึงไม่มีทางรู้ว่าเก็บได้จริงเท่าไร */}
      {j.isDeposit && (
        <Space size={6} wrap style={{ padding: "8px 12px", background: "var(--app-surface-2, rgba(148,163,184,0.08))", borderRadius: 8 }}>
          <Tag color="gold">{t("admin_orders.deposit_badge")}</Tag>
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>{t("admin_orders.deposit_received")}</Typography.Text>
          <Typography.Text strong style={{ fontSize: 12 }}>{money(j.paidTotal)}</Typography.Text>
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>{t("admin_orders.of_amount_due")} {money(j.amountDue)}</Typography.Text>
          {j.depositBalanceDue > 0 && (
            <>
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>·</Typography.Text>
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>{t("admin_orders.deposit_balance_due")}</Typography.Text>
              <Typography.Text type="warning" strong style={{ fontSize: 12 }}>{money(j.depositBalanceDue)}</Typography.Text>
            </>
          )}
          {j.depositStatus === "OPEN" && (
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>· {t("admin_orders.deposit_hint")}</Typography.Text>
          )}
        </Space>
      )}

      {/* บิลที่ไม่ใช่มัดจำแต่เก็บเงินยังไม่ครบ — เกิดได้เมื่อ payment ล้มกลางทาง
          ไม่มีแถบนี้จะดูเหมือนบิลปกติที่รอชำระ ทั้งที่มีเงินเข้ามาแล้วบางส่วน */}
      {!j.isDeposit && j.paidTotal > 0 && j.paidTotal < j.amountDue - 0.005 && (
        <Space size={6} wrap style={{ padding: "8px 12px", background: "var(--app-surface-2, rgba(148,163,184,0.08))", borderRadius: 8 }}>
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>{t("admin_orders.collected_total")}</Typography.Text>
          <Typography.Text strong style={{ fontSize: 12 }}>{money(j.paidTotal)}</Typography.Text>
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>{t("admin_orders.of_amount_due")} {money(j.amountDue)}</Typography.Text>
        </Space>
      )}

      {/* บิลที่คืน/ยกเลิกบางส่วนที่เคาน์เตอร์ไม่เปลี่ยนสถานะเป็น RETURNED (ดูคอมเมนต์
          ที่ getOrderJourney) — ไม่มีแถบนี้ ยอดชำระสุทธิด้านล่างจะยังโชว์ยอดขายเต็ม
          เหมือนไม่เคยมีการคืนเกิดขึ้นเลย ทั้งที่ timeline ด้านล่างมีรายการคืนอยู่แล้ว */}
      {j.returnedTotal > 0 && (
        <Space size={6} wrap style={{ padding: "8px 12px", background: "var(--app-surface-2, rgba(148,163,184,0.08))", borderRadius: 8 }}>
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>{t("admin_orders.returned_total")}</Typography.Text>
          <Typography.Text type="warning" strong style={{ fontSize: 12 }}>{money(j.returnedTotal)}</Typography.Text>
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>·</Typography.Text>
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>{t("admin_orders.remaining_after_return")}</Typography.Text>
          <Typography.Text type="success" strong style={{ fontSize: 12 }}>{money(j.remainingAfterReturn)}</Typography.Text>
          {j.pendingSettlementTotal > 0 && (
            <>
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>·</Typography.Text>
              <Typography.Text type="warning" style={{ fontSize: 12 }}>
                {t("admin_orders.pending_settlement")} {money(j.pendingSettlementTotal)}
              </Typography.Text>
            </>
          )}
        </Space>
      )}

      {/* stepper หลัก — 7 ขั้นเรียงนอนกว้างเกินจอมือถือ จึงพลิกเป็นแนวตั้ง
          โหมด labelPlacement="vertical" ของ AntD ตั้ง .ant-steps-item{overflow:visible},
          ป้ายกำกับกว้างคงที่ 112px และขั้นสุดท้าย flex:none → ป้ายของขั้นสุดท้ายชิดขอบขวา
          พอดีเป๊ะ (วัดได้ 1202 จาก 1204px) พอกล่องแคบลงจะล้นออกไปเลย และเพราะ
          overflow:visible มันล้นพ้นกล่อง Steps ไปดันหน้าเว็บจนแสดงเกินจอ
          → เผื่อที่ขวาให้ป้ายที่จัดกลาง + ให้ส่วนเกินเลื่อนในกล่องตัวเอง ไม่ดันหน้า */}
      <div style={{ overflowX: isMobile ? undefined : "auto" }}>
        <Steps
          size="small"
          direction={isMobile ? "vertical" : "horizontal"}
          labelPlacement={isMobile ? "horizontal" : "vertical"}
          items={stepItems}
          style={
            isMobile
              ? { marginTop: 4 }
              : { marginTop: 4, paddingRight: 56, minWidth: stepItems.length * 120 + 56, boxSizing: "border-box" }
          }
        />
      </div>

      {/* timeline ละเอียด */}
      <div>
        <Typography.Text type="secondary" style={{ fontSize: 12 }}>{t("admin_orders.detailed_timeline")}</Typography.Text>
        <Timeline style={{ marginTop: 10 }} items={events.map((e) => ({
          children: (
            <span style={{ fontSize: 12 }}>
              {e.text}
              <span style={{ color: "var(--app-muted, #888)" }}>
                {" · "}{fmtDT(e.at, uiText)}{e.actorName ? ` · ${e.actorName}` : ""}
              </span>
            </span>
          ),
        }))} />
      </div>
    </div>
  );
}

export default function Page() {
  return <OrdersManagement />;
}
