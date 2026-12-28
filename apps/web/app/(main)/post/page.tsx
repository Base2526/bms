"use client";

import { gql, useQuery } from "@apollo/client";
import { Alert, Input, List, Typography } from "antd";
import Link from "next/link";
import { useState } from "react";
import { useI18n } from "@/lib/i18nContext";

const POSTS = gql`
  query PublicPosts($q: String, $offset: Int!, $limit: Int!) {
    postsPaged(search: $q, offset: $offset, limit: $limit) {
      total
      items { id title }
    }
  }
`;
const pageSize = 20;

export default function Page() {
  const en = useI18n().lang === "en";
  const [q, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const { data, error, loading } = useQuery(POSTS, {
    variables: { q, offset: (page - 1) * pageSize, limit: pageSize },
  });
  return (
    <>
      <Typography.Title level={2}>{en ? "Public posts" : "โพสต์สาธารณะ"}</Typography.Title>
      <Input.Search allowClear aria-label={en ? "Search posts" : "ค้นหาโพสต์"}
        placeholder={en ? "Search posts" : "ค้นหาโพสต์"}
        onSearch={value => { setPage(1); setQuery(value.trim()); }} />
      {error ? <Alert type="error" message={en ? "Unable to load posts" : "โหลดโพสต์ไม่สำเร็จ"} /> :
        <List<{ id: string; title?: string }> loading={loading} dataSource={data?.postsPaged.items ?? []}
          pagination={{ current: page, pageSize, total: data?.postsPaged.total ?? 0, onChange: setPage, showSizeChanger: false }}
          renderItem={item => <List.Item><Link href={`/post/${item.id}`}>{item.title || (en ? "View post" : "ดูโพสต์")}</Link></List.Item>} />}
    </>
  );
}
