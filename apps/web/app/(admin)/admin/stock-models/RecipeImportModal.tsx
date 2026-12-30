"use client";

import { gql, useMutation } from "@apollo/client";
import { Alert, Button, Checkbox, Grid, Modal, Space, Table, Tag, Typography, Upload } from "antd";
import { DownloadOutlined, InboxOutlined } from "@ant-design/icons";
import { useRef, useState } from "react";
import {
  RECIPE_WORKBOOK_MAX_BYTES, RECIPE_WORKBOOK_READ_OPTIONS, RECIPE_WORKBOOK_SHEET, RecipeWorkbookFileError, readRecipeWorkbookCells,
  type RecipeWorkbookCell, type RecipeWorkbookComparison, type RecipeWorkbookIssue,
} from "@/lib/bms/recipeWorkbook";
import { recipeWorkbookIssueText } from "@/lib/bms/recipeWorkbookMessages";
import { useI18n } from "@/lib/i18nContext";
import { FOOD_COST_WORKBOOK } from "@/lib/learning/downloads";
import { operatorMessage } from "@/lib/operatorMessage";

const M_IMPORT = gql`
  mutation ImportRecipeWorkbook($cells: [BmsRecipeWorkbookCellInput!]!, $commit: Boolean, $previewToken: String, $updateCostSkus: [String!], $acknowledgeWarnings: Boolean) {
    bmsImportRecipeWorkbook(cells: $cells, commit: $commit, previewToken: $previewToken, updateCostSkus: $updateCostSkus, acknowledgeWarnings: $acknowledgeWarnings) {
      status previewToken menuSku recipeId recipeVersion recipeActive
      issues { level code cell found params }
      comparison { metric name cell file bms matches }
      items { sku name role action fileCost shopCost }
      shop { price vatMode vatPercent ingredients qFactor foodCost net percent target }
    }
  }
`;

type Item = { sku: string; name: string; role: string; action: string; fileCost: number | null; shopCost: number | null };
type Result = {
  status: string; previewToken: string | null; menuSku: string | null; recipeId: string | null; recipeVersion: number | null; recipeActive: boolean | null;
  issues: RecipeWorkbookIssue[]; comparison: RecipeWorkbookComparison[]; items: Item[];
  shop: { price: number; vatMode: string; vatPercent: number; ingredients: number | null; qFactor: number | null; foodCost: number | null; net: number | null; percent: number | null; target: number | null } | null;
};
const SHOP_METRICS = [["INGREDIENTS", "ingredients"], ["Q_FACTOR", "qFactor"], ["FOOD_COST", "foodCost"], ["NET_REVENUE", "net"], ["FOOD_COST_PERCENT", "percent"], ["TARGET_PRICE", "target"]] as const;
const amount = (metric: string, value: number | null | undefined) => value == null ? "—" : metric === "STOCK_QTY" ? value.toLocaleString("en-US")
  : value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + (metric === "FOOD_COST_PERCENT" ? "%" : "");

export default function RecipeImportModal({ open, onClose, onImported }: { open: boolean; onClose: () => void; onImported: (menuSku: string) => void }) {
  const { t, lang } = useI18n();
  const [run, { loading }] = useMutation(M_IMPORT);
  // On a phone the fix goes under the problem; a fourth column would be off screen.
  const narrow = Grid.useBreakpoint().sm === false;
  const [fileName, setFileName] = useState("");
  const [cells, setCells] = useState<RecipeWorkbookCell[]>([]);
  const [result, setResult] = useState<Result | null>(null);
  const [fileIssue, setFileIssue] = useState<RecipeWorkbookIssue | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [changed, setChanged] = useState(false);
  const [saving, setSaving] = useState(false);
  const [useFileCost, setUseFileCost] = useState<string[]>([]);
  const [acknowledged, setAcknowledged] = useState(false);
  // Only the newest request may answer: a slow preview must not replace a later file or choice.
  const request = useRef(0);

  const reset = () => {
    request.current++;
    setFileName(""); setCells([]); setResult(null); setFileIssue(null); setFailure(null); setChanged(false); setUseFileCost([]); setAcknowledged(false);
  };
  const send = async (nextCells: RecipeWorkbookCell[], costs: string[], commit: boolean) => {
    const id = ++request.current;
    setFailure(null); setSaving(commit);
    try {
      const response = await run({ variables: { cells: nextCells, commit, updateCostSkus: costs, acknowledgeWarnings: acknowledged,
        previewToken: commit ? result?.previewToken : null } });
      if (id !== request.current) return;
      const next: Result = response.data.bmsImportRecipeWorkbook;
      setResult(next); setChanged(next.status === "CHANGED"); setAcknowledged(false);
      if (next.status === "IMPORTED" && next.menuSku) onImported(next.menuSku);
    } catch (error) {
      if (id === request.current) setFailure(operatorMessage(error, t));
    } finally {
      if (id === request.current) setSaving(false);
    }
  };
  const readFile = async (file: File) => {
    reset();
    setFileName(file.name);
    const id = request.current;
    try {
      if (file.size > RECIPE_WORKBOOK_MAX_BYTES) throw new RecipeWorkbookFileError("FILE_TOO_LARGE");
      const XLSX = await import("xlsx");
      let workbook;
      try { workbook = XLSX.read(await file.arrayBuffer(), RECIPE_WORKBOOK_READ_OPTIONS); }
      catch { throw new RecipeWorkbookFileError("FILE_UNREADABLE"); }
      const next = readRecipeWorkbookCells(workbook);
      if (id !== request.current) return;
      setCells(next);
      await send(next, [], false);
    } catch (error) {
      if (id !== request.current) return;
      if (error instanceof RecipeWorkbookFileError) setFileIssue({ level: "ERROR", code: error.code, cell: null, found: file.name, params: {} });
      else setFailure(operatorMessage(error, t));
    }
  };

  const done = result?.status === "IMPORTED" || result?.status === "UNCHANGED";
  const issues = fileIssue ? [fileIssue] : result?.issues ?? [];
  const errors = issues.filter((issue) => issue.level === "ERROR"), warnings = issues.filter((issue) => issue.level === "WARNING");
  const canConfirm = !!result && !done && errors.length === 0 && (warnings.length === 0 || acknowledged);
  const issueTable = (rows: RecipeWorkbookIssue[], color: string) => <Table size="small" pagination={false} scroll={narrow ? undefined : { x: 640 }}
    rowKey={(row) => `${row.code}-${row.cell}-${row.found}`} dataSource={rows} columns={[
      { title: t("recipe_import.col_where"), width: narrow ? 72 : 90, render: (_, row) => row.cell ? <Tag color={color}>{row.cell}</Tag> : t(fileIssue ? "recipe_import.whole_file" : "recipe_import.shop_setting") },
      { title: t("recipe_import.col_found"), width: narrow ? 84 : 130, render: (_, row) => row.found ?? t("recipe_import.empty") },
      { title: t("recipe_import.col_problem"), render: (_, row) => {
        const { problem, fix } = recipeWorkbookIssueText(row, lang);
        return <><div>{problem}</div>{narrow && <Typography.Text type="secondary">{fix}</Typography.Text>}</>;
      } },
      ...(narrow ? [] : [{ title: t("recipe_import.col_fix"), render: (_: unknown, row: RecipeWorkbookIssue) => recipeWorkbookIssueText(row, lang).fix }]),
    ]} />;

  return <Modal title={t("recipe_import.title")} open={open} width={920} maskClosable={false} closable={!loading} keyboard={!loading}
    onCancel={() => { reset(); onClose(); }}
    footer={<Space wrap>
      {(result || fileIssue) && !done && <Button disabled={loading} onClick={reset}>{t("recipe_import.other_file")}</Button>}
      {result && !done && errors.length === 0 && <Button type="primary" disabled={!canConfirm || loading} onClick={() => send(cells, useFileCost, true)}>{t(saving ? "recipe_import.saving" : "recipe_import.confirm")}</Button>}
      {(done || (!result && !fileIssue)) && <Button disabled={loading} type={done ? "primary" : "default"} onClick={() => { reset(); onClose(); }}>{t(done ? "recipe_import.done" : "recipe_import.close")}</Button>}
    </Space>}>
    <Space direction="vertical" size={16} style={{ width: "100%" }}>
      {failure && <Alert closable onClose={() => setFailure(null)} type="error" showIcon message={failure} />}
      {!result && !fileIssue && <>
        <Typography.Text>{t("recipe_import.intro", { sheet: RECIPE_WORKBOOK_SHEET })}</Typography.Text>
        <Button icon={<DownloadOutlined />} href={FOOD_COST_WORKBOOK} download>{t("recipe_import.download")}</Button>
        <Upload.Dragger accept=".xlsx" multiple={false} showUploadList={false} disabled={loading} beforeUpload={(file) => { void readFile(file); return false; }}>
          <p className="ant-upload-drag-icon"><InboxOutlined /></p>
          <p className="ant-upload-text">{t(loading ? "recipe_import.checking" : "recipe_import.drop")}</p>
          <p className="ant-upload-hint">{t("recipe_import.drop_hint")}</p>
        </Upload.Dragger>
      </>}
      {fileName && (result || fileIssue) && <Typography.Text type="secondary">{fileName}</Typography.Text>}
      {changed && <Alert closable onClose={() => setChanged(false)} type="warning" showIcon message={t("recipe_import.changed")} />}
      {errors.length > 0 && <>
        <Alert closable type="error" showIcon message={t("recipe_import.errors", { count: errors.length })} description={t("recipe_import.errors_hint")} />
        {issueTable(errors, "red")}
      </>}
      {result?.status === "IMPORTED" && <Alert closable type="success" showIcon message={t("recipe_import.imported", { sku: result.menuSku ?? "", version: result.recipeVersion ?? "" })}
        description={t(result.recipeActive ? "recipe_import.imported_active" : "recipe_import.imported_inactive")} />}
      {result?.status === "UNCHANGED" && <Alert closable type="info" showIcon message={t("recipe_import.unchanged", { version: result.recipeVersion ?? "" })} />}
      {!!result?.comparison.length && <div>
        <Typography.Title level={5}>{t("recipe_import.compare_title")}</Typography.Title>
        <Table size="small" pagination={false} scroll={{ x: 520 }} rowKey="cell" dataSource={result.comparison} columns={[
          { title: t("recipe_import.col_item"), render: (_, row) => row.name ? t("recipe_import.metric_STOCK_QTY", { name: row.name }) : t(`recipe_import.metric_${row.metric}`) },
          { title: t("recipe_import.col_file"), align: "right", render: (_, row) => amount(row.metric, row.file) },
          { title: t("recipe_import.col_bms"), align: "right", render: (_, row) => amount(row.metric, row.bms) },
          { title: t("recipe_import.col_result"), width: 100, render: (_, row) => <Tag color={row.matches ? "green" : "red"}>{t(row.matches ? "recipe_import.same" : "recipe_import.different")}</Tag> },
        ]} />
      </div>}
      {errors.length === 0 && result?.shop && <div>
        <Typography.Title level={5}>{t("recipe_import.shop_title")}</Typography.Title>
        <Typography.Paragraph type="secondary">{t("recipe_import.shop_hint", { price: amount("PRICE", result.shop.price), vat: t(`recipe_import.vat_${result.shop.vatMode}`, { percent: result.shop.vatPercent }) })}</Typography.Paragraph>
        <Space wrap size={[24, 8]}>{SHOP_METRICS.map(([metric, key]) => <span key={metric}><Typography.Text type="secondary">{t(`recipe_import.metric_${metric}`)}</Typography.Text>{" "}
          <Typography.Text strong>{amount(metric, result.shop![key])}</Typography.Text></span>)}</Space>
      </div>}
      {errors.length === 0 && !!result?.items.length && <div>
        <Typography.Title level={5}>{t(done ? "recipe_import.items_done" : "recipe_import.items_title")}</Typography.Title>
        <Table size="small" pagination={false} scroll={{ x: 640 }} rowKey="sku" dataSource={result.items} columns={[
          { title: t("recipe_import.col_sku"), dataIndex: "sku" },
          { title: t("recipe_import.col_name"), dataIndex: "name" },
          { title: t("recipe_import.col_action"), render: (_, row) => t(`recipe_import.action_${row.action}`) },
          { title: t("recipe_import.col_cost"), render: (_, row) => {
            if (row.role === "MENU" || row.fileCost == null) return "—";
            if (row.action === "CREATE") return amount("COST", row.fileCost);
            if (row.shopCost === row.fileCost) return amount("COST", row.shopCost);
            const text = t("recipe_import.use_file_cost", { shop: amount("COST", row.shopCost), file: amount("COST", row.fileCost) });
            return done ? text : <Checkbox disabled={loading} checked={useFileCost.includes(row.sku)} onChange={(event) => {
              const next = event.target.checked ? [...useFileCost, row.sku] : useFileCost.filter((sku) => sku !== row.sku);
              setUseFileCost(next); void send(cells, next, false);
            }}>{text}</Checkbox>;
          } },
        ]} />
      </div>}
      {warnings.length > 0 && !done && <>
        <Alert closable type="warning" showIcon message={t("recipe_import.warnings", { count: warnings.length })} />
        {issueTable(warnings, "orange")}
        {errors.length === 0 && <Checkbox checked={acknowledged} disabled={loading} onChange={(event) => setAcknowledged(event.target.checked)}>{t("recipe_import.acknowledge")}</Checkbox>}
      </>}
    </Space>
  </Modal>;
}
