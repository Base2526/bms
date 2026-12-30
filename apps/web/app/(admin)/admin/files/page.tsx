// apps/web/app/(admin)/admin/file/page.tsx
"use client";

import { useUiText } from "@/lib/useUiText";
import { useIsMobile } from "@/app/hooks/useMediaQuery";
import React, { useMemo, useState } from "react";
import { Input, Upload, Button, Table, Space, Modal, message, Popconfirm, Image } from "antd";
import { FileImageOutlined, FileOutlined, FilePdfOutlined, FileZipOutlined, HddOutlined, UploadOutlined } from "@ant-design/icons";
import Link from "next/link";
import { useQuery, useMutation } from "@apollo/client";
import styles from "./file-preview.module.css";
// import { Q_FILES_PAGED, M_DELETE_FILE, M_DELETE_FILES, M_RENAME_FILE } from "@/graphql/files";

// graphql/files.ts
import { gql } from '@apollo/client';

const Q_FILES_PAGED = gql`
  query($q:String, $limit:Int!, $offset:Int!){
    filesPaged(search:$q, limit:$limit, offset:$offset){
      total
      items{
        id filename original_name mimetype size created_at updated_at
        url thumb
      }
    }
  }
`;

const M_DELETE_FILE = gql`mutation($id:ID!){ deleteFile(id:$id) }`;
const M_DELETE_FILES = gql`mutation($ids:[ID!]!){ deleteFiles(ids:$ids) }`;
const M_RENAME_FILE = gql`mutation($id:ID!,$name:String!){ renameFile(id:$id, name:$name) }`;


type FileRow = {
  id: number|string;
  filename: string;
  original_name: string | null;
  mimetype: string | null;
  size: number;
  created_at: string;
  updated_at: string;
  url: string;
  thumb?: string | null;
};

function InstallerWindowIcon() {
  return (
    <svg
      aria-hidden="true"
      width="24"
      height="24"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <path d="M3 9h18M6.5 6.5h.1M9.5 6.5h.1" />
    </svg>
  );
}

function InstallerPackageIcon() {
  return (
    <svg
      aria-hidden="true"
      width="24"
      height="24"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M12 2.5 21 7.5v9l-9 5-9-5v-9zM3 7.5l9 5 9-5M12 12.5v9M7.5 5l9 5v3" />
    </svg>
  );
}

const FILE_PREVIEWS = {
  dmg: { Icon: HddOutlined, className: styles.dmg },
  exe: { Icon: InstallerWindowIcon, className: styles.exe },
  pdf: { Icon: FilePdfOutlined, className: styles.pdf },
  pkg: { Icon: InstallerPackageIcon, className: styles.pkg },
  zip: { Icon: FileZipOutlined, className: styles.zip },
};

const FILE_EXTENSION = /\.([a-z0-9]+)$/i;

// Add the detail columns after the visible area reserved for selection, preview and name.
const MOBILE_DETAIL_WIDTHS = { type: 196, size: 104, created: 152, actions: 208 };
const MOBILE_DETAILS_WIDTH = Object.values(MOBILE_DETAIL_WIDTHS).reduce((sum, width) => sum + width, 0);

type PreviewKind = "image" | "file" | keyof typeof FILE_PREVIEWS;

function getPreviewKind(file: FileRow): PreviewKind {
  const mime = file.mimetype?.split(";", 1)[0].trim().toLowerCase();
  if (file.thumb || mime?.startsWith("image/")) return "image";

  const filename = file.original_name || file.filename;
  const extension = filename.match(FILE_EXTENSION)?.[1].toLowerCase();
  // The stored name retains the installer suffix after a display-name edit.
  const installerExtension = file.filename.match(FILE_EXTENSION)?.[1].toLowerCase() ?? extension;

  switch (mime) {
    case "application/x-apple-diskimage": return "dmg";
    case "application/pdf": return "pdf";
    case "application/zip":
    case "application/x-zip-compressed": return "zip";
    case "application/vnd.apple.installer+xml": return "pkg";
    case "application/x-msdownload":
    case "application/vnd.microsoft.portable-executable":
      return installerExtension === "exe" ? "exe" : "file";
  }

  // Legacy uploads can have only an extension and a generic MIME type.
  if (!mime || mime === "application/octet-stream") {
    if (installerExtension === "exe" || installerExtension === "pkg") return installerExtension;
    if (extension === "dmg" || extension === "pdf" || extension === "zip") return extension;
    if (/\.(avif|bmp|gif|ico|jpe?g|png|svg|webp)$/i.test(filename)) return "image";
  }

  return "file";
}

function FileThumbnail({ src, originalSrc, errorLabel }: { src: string; originalSrc: string; errorLabel: string }) {
  const [failed, setFailed] = useState(false);

  if (!src || failed) {
    return (
      <div className={`${styles.tile} ${styles.imageError}`}>
        <FileImageOutlined aria-hidden="true" />
        <span>{errorLabel}</span>
      </div>
    );
  }

  return (
    <Image
      src={src}
      alt=""
      width={64}
      height={64}
      className={styles.thumbnail}
      preview={{ src: originalSrc || src }}
      onError={() => setFailed(true)}
    />
  );
}

function FilePreview({ file, imageErrorLabel }: { file: FileRow; imageErrorLabel: string }) {
  const kind = getPreviewKind(file);
  if (kind === "image") {
    const src = file.thumb || file.url;
    return <FileThumbnail key={src} src={src} originalSrc={file.url} errorLabel={imageErrorLabel} />;
  }

  if (kind === "file") {
    return <div className={styles.tile}><FileOutlined aria-hidden="true" /></div>;
  }

  const { Icon, className } = FILE_PREVIEWS[kind];
  return (
    <div className={`${styles.tile} ${className}`}>
      <Icon aria-hidden="true" />
      <span className={styles.extension}>{kind.toUpperCase()}</span>
    </div>
  );
}

export default function FilesPage(){
  const uiText = useUiText();
  const isMobile = useIsMobile();
  const [q,setQ] = useState("");
  const [page,setPage] = useState(1);
  const [pageSize,setPageSize] = useState(20);

  const { data, loading, refetch } = useQuery(Q_FILES_PAGED, {
    variables: { q:'', limit: pageSize, offset: (page-1)*pageSize }
  });

  const [mutDel]      = useMutation(M_DELETE_FILE);
  const [mutDelMany]  = useMutation(M_DELETE_FILES);
  const [mutRename]   = useMutation(M_RENAME_FILE);

  const items: FileRow[] = data?.filesPaged?.items ?? [];
  const total = data?.filesPaged?.total ?? 0;
  
  const [selectedRowKeys, setSelectedRowKeys] = useState<React.Key[]>([]);
  const selectedCount = selectedRowKeys.length;

  const onSearch = (value?: string) => {
    const qq = value ?? q;
    setQ(qq);
    setPage(1);
    refetch({ q: qq, limit: pageSize, offset: 0 });
  };

  const delFile = async (r: FileRow) => {
    const res = await mutDel({ variables: { id: String(r.id) } });
    if (res.data?.deleteFile) {
      message.success(uiText("admin_ui.en_deleted_441bd"));
      refetch({ q, limit: pageSize, offset: (page-1)*pageSize });
    } else {
      message.error(uiText("admin_ui.en_delete_failed_64513"));
    }
  };

  const delFilesBulk = async () => {
    if (!selectedCount) return;
    Modal.confirm({
      title: uiText("admin_ui.en_delete_file_s_5896e", { v0: selectedCount }),
      content: uiText("admin_ui.en_this_action_cannot_be_undone_951f4"),
      okButtonProps: { danger: true },
      onOk: async () => {
        const ids = selectedRowKeys.map(String);
        const res = await mutDelMany({ variables: { ids } });
        if (res.data?.deleteFiles) {
          message.success(uiText("admin_ui.en_deleted_item_s_d41b7", { v0: selectedCount }));
          setSelectedRowKeys([]);
          refetch({ q, limit: pageSize, offset: (page-1)*pageSize });
        } else {
          message.error(uiText("admin_ui.en_delete_failed_64513"));
        }
      }
    });
  };

  const renameFile = async (r: FileRow) => {
    const name = prompt(uiText("admin_ui.en_rename_to_5942b"), r.original_name || r.filename);
    if (!name) return;
    const res = await mutRename({ variables: { id: String(r.id), name } });
    if (res.data?.renameFile) {
      message.success(uiText("admin_ui.en_renamed_e5ad1"));
      refetch({ q, limit: pageSize, offset: (page-1)*pageSize });
    } else {
      message.error(uiText("admin_ui.en_rename_failed_85aa4"));
    }
  };

  const columns = useMemo(()=>[
    {
      title: uiText("admin_ui.en_preview_f1fbb"),
      dataIndex: "thumb",
      key: "thumb",
      render: (_: unknown, file: FileRow) => (
        <FilePreview file={file} imageErrorLabel={uiText("admin_ui.file_image_load_failed")} />
      ),
      width: isMobile ? 88 : 90,
      className: isMobile ? styles.mobilePreviewColumn : undefined,
    },
    {
      title: uiText("admin_ui.en_name_709a2"),
      dataIndex: "original_name",
      key: "original_name",
      className: isMobile ? styles.mobileNameColumn : undefined,
      render: (name: string | null, file: FileRow) => name || file.filename,
    },
    {
      title: uiText("admin_ui.en_type_3deb7"),
      dataIndex: "mimetype",
      key: "mimetype",
      width: isMobile ? MOBILE_DETAIL_WIDTHS.type : undefined,
    },
    {
      title: uiText("admin_ui.en_size_b7152"),
      dataIndex: "size",
      key: "size",
      width: isMobile ? MOBILE_DETAIL_WIDTHS.size : undefined,
      render: (size: number) => (size / 1024).toFixed(1) + " KB",
    },
    {
      title: uiText("admin_ui.en_created_accf4"),
      dataIndex: "created_at",
      key: "created_at",
      width: isMobile ? MOBILE_DETAIL_WIDTHS.created : undefined,
    },
    {
      title:uiText("admin_ui.en_actions_c3cd6"),
      key:"actions",
      width: isMobile ? MOBILE_DETAIL_WIDTHS.actions : undefined,
      render: (_:any, r:FileRow)=> (
        <Space>
          <Link href={`${r.url}?mode=download`}>{uiText("admin_ui.en_download_a479c")}</Link>
          <a onClick={()=> renameFile(r)}>{uiText("admin_ui.en_rename_d3f4c")}</a>
          <Popconfirm title={uiText("admin_ui.en_delete_this_file_3cf37")} onConfirm={()=> delFile(r)}>
            <a>{uiText("admin_ui.en_delete_f6fdb")}</a>
          </Popconfirm>
        </Space>
      )
    },
  ],[uiText, isMobile]);

  const rowSelection = {
    selectedRowKeys,
    onChange: (keys: React.Key[]) => setSelectedRowKeys(keys),
    selections: [Table.SELECTION_ALL, Table.SELECTION_INVERT, Table.SELECTION_NONE],
  };

  const onUploadChange = (info:any) => {
    if (info.file.status === "done") {
      message.success(uiText("admin_ui.en_uploaded_80c49"));
      refetch({ q, limit: pageSize, offset: (page-1)*pageSize });
    } else if (info.file.status === "error") {
      message.error(uiText("admin_ui.en_upload_failed_ad0d0"));
    }
  };

  return (
    <div className="p-6">
      <Space className="mb-4" wrap>
        <Input.Search
          placeholder={uiText("admin_ui.en_search_by_name_28abc")}
          allowClear
          enterButton
          value={q}
          onChange={e=>setQ(e.target.value)}
          onSearch={()=>onSearch()}
        />
        <Upload name="file" action="/api/files" onChange={onUploadChange} showUploadList={false}>
          <Button icon={<UploadOutlined/>}>{uiText("admin_ui.en_upload_8bdf0")}</Button>
        </Upload>

        <Button danger disabled={!selectedCount} onClick={delFilesBulk}>
          {uiText("admin_ui.en_delete_selected_eec82")}{selectedCount})
        </Button>
      </Space>

      {isMobile && <p className={styles.scrollHint}>{uiText("admin_ui.file_table_scroll_hint")}</p>}
      <Table
        rowKey="id"
        loading={loading}
        columns={columns as any}
        dataSource={items}
        rowSelection={rowSelection}
        tableLayout={isMobile ? "fixed" : undefined}
        scroll={{ x: isMobile ? `calc(100% + ${MOBILE_DETAILS_WIDTH}px)` : 720 }}
        pagination={{
          current: page,
          pageSize,
          total,
          showSizeChanger: true,
          showTotal: (tot, range) =>
            uiText("admin_ui.en_of_items_9aa37", { v0: range[0], v1: range[1], v2: tot }),
          onChange: (p, ps) => {
            setPage(p);
            setPageSize(ps);
            refetch({ q, limit: ps, offset: (p-1)*ps });
            setSelectedRowKeys([]);
          }
        }}
      />
    </div>
  );
}
