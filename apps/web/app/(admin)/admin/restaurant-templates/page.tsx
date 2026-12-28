"use client";

import { Alert, Button, Card, Collapse, Empty, Input, Space, Tag, Typography } from "antd";
import { DownloadOutlined, LinkOutlined } from "@ant-design/icons";
import Link from "next/link";
import { useMemo, useState } from "react";
import AdminPageHeader from "@/components/admin/AdminPageHeader";
import { useBmsPermissions } from "@/app/hooks/useBmsPermissions";
import { useI18n } from "@/lib/i18nContext";
import { RESTAURANT_TEMPLATES, TEMPLATE_CATEGORIES } from "@/lib/bms/restaurantTemplates";

// Bilingual copy as { th, en } pairs, so the admin UI-copy audit sees every string as translated.
const COPY = {
  title: { th: "แบบฟอร์มร้านอาหาร/คาเฟ่", en: "Restaurant / café forms" },
  subtitle: { th: "65 แบบฟอร์มใน 9 หมวด — งานที่ BMS ทำอยู่แล้วเปิดหน้าระบบ ส่วนที่ยังไม่มีดาวน์โหลดเป็น Excel/PDF", en: "65 forms in 9 categories — what BMS already runs opens the live page; what it lacks downloads as Excel/PDF" },
  scope: { th: "แบบฟอร์มดาวน์โหลดเป็นแบบเปล่าพร้อมสูตรคำนวณและตัวอย่าง ไม่เชื่อมกับข้อมูลร้าน และไม่ใช่หลักฐานว่าเกิดขึ้นจริง ตัวเลขเกณฑ์ (อุณหภูมิ เปอร์เซ็นต์เป้าหมาย) เป็นตัวอย่าง ต้องตรวจกับผู้รับผิดชอบหรือหน่วยงานในพื้นที่ก่อนใช้", en: "Downloadable forms are blank, with formulas and a worked example. They are not connected to shop records and are not proof of what happened. Threshold values (temperatures, target percentages) are examples — confirm them with the responsible person or local authority before use." },
  search: { th: "ค้นหาแบบฟอร์ม", en: "Search forms" },
  live: { th: "ใช้ในระบบ", en: "Live in BMS" },
  form: { th: "แบบฟอร์ม", en: "Form" },
  open: { th: "เปิดในระบบ", en: "Open in BMS" },
  excel: { th: "Excel", en: "Excel" },
  pdf: { th: "PDF", en: "PDF" },
  permission: { th: "ต้องมีสิทธิ์ดูรายงาน (report.view)", en: "Requires the report.view permission" },
  empty: { th: "ไม่พบแบบฟอร์ม", en: "No form matches" },
  count: { th: "{live} ใช้ในระบบ · {form} ดาวน์โหลด", en: "{live} live in BMS · {form} downloadable" },
} as const;
type Copy = { [K in keyof typeof COPY]: string };
const copyFor = (lang: string): Copy => Object.fromEntries(Object.entries(COPY).map(([k, v]) => [k, lang === "en" ? v.en : v.th])) as Copy;

export default function RestaurantTemplatesPage() {
  const { lang } = useI18n();
  const T = copyFor(lang);
  const language = lang === "en" ? "en" : "th";
  const { can, loading } = useBmsPermissions();
  const [search, setSearch] = useState("");
  const [openKeys, setOpenKeys] = useState<string[]>([TEMPLATE_CATEGORIES[0].id]);
  const filtered = useMemo(() => {
    const q = search.trim().toLocaleLowerCase();
    if (!q) return RESTAURANT_TEMPLATES;
    return RESTAURANT_TEMPLATES.filter(t => [t.th, t.en, t.purpose.th, t.purpose.en].some(s => s.toLocaleLowerCase().includes(q)));
  }, [search]);

  if (loading) return <Card loading />;
  // Not an Alert: dismissing it would leave a blank page with no reason.
  if (!can("report.view")) return <Card title={T.title}><Empty description={T.permission} /></Card>;

  const items = TEMPLATE_CATEGORIES.map(category => {
    const rows = filtered.filter(t => t.category === category.id);
    const liveCount = rows.filter(t => t.kind === "LIVE").length;
    return {
      key: category.id,
      label: <Space wrap><strong>{category[language]}</strong><Tag>{rows.length}</Tag>
        <Typography.Text type="secondary" style={{ fontSize: 12 }}>{T.count.replace("{live}", String(liveCount)).replace("{form}", String(rows.length - liveCount))}</Typography.Text></Space>,
      children: !rows.length ? <Empty description={T.empty} /> : <div style={{ display: "grid", gap: 8 }}>
        {rows.map(template => <Card key={template.id} size="small">
          <Space style={{ width: "100%", justifyContent: "space-between" }} wrap>
            <div style={{ maxWidth: 680 }}>
              <Space wrap><Typography.Text strong>{template[language]}</Typography.Text>
                <Tag color={template.kind === "LIVE" ? "green" : "blue"}>{template.kind === "LIVE" ? T.live : T.form}</Tag></Space>
              <div><Typography.Text type="secondary">{template.purpose[language]}</Typography.Text></div>
              {template.kind === "FORM" && template.note && <div><Typography.Text type="warning" style={{ fontSize: 12 }}>{template.note[language]}</Typography.Text></div>}
            </div>
            {template.kind === "LIVE"
              ? <Link href={template.href}><Button icon={<LinkOutlined />}>{T.open}</Button></Link>
              : <Space>
                <Button icon={<DownloadOutlined />} href={`/api/bms/restaurant-templates/${template.id}?format=xlsx&lang=${language}`}>{T.excel}</Button>
                <Button icon={<DownloadOutlined />} href={`/api/bms/restaurant-templates/${template.id}?format=pdf&lang=${language}`}>{T.pdf}</Button>
              </Space>}
          </Space>
        </Card>)}
      </div>,
    };
  });

  return <div style={{ padding: 24, display: "grid", gap: 16 }}>
    <AdminPageHeader title={<div><Typography.Title level={3} style={{ margin: 0 }}>{T.title}</Typography.Title>
      <Typography.Text type="secondary">{T.subtitle}</Typography.Text></div>} />
    <Alert closable type="info" showIcon message={T.scope} />
    <Input.Search allowClear placeholder={T.search} value={search} onChange={e => setSearch(e.target.value)} style={{ maxWidth: 420 }} />
    <Collapse activeKey={search.trim() ? TEMPLATE_CATEGORIES.map(c => c.id) : openKeys}
      onChange={keys => setOpenKeys((Array.isArray(keys) ? keys : [keys]).map(String))} items={items} />
  </div>;
}
