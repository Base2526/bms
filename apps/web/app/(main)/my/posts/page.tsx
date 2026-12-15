"use client";

import { gql, useMutation, useQuery } from "@apollo/client";
import { Alert, Button, Input, Modal, Space, Table, Tag, message } from "antd";
import { useState } from "react";
import { useI18n } from "@/lib/i18nContext";

const MINE = gql`
  query MyPosts($q: String) {
    myPosts(search: $q) { id title tel_numbers { id tel } status }
  }
`;
const DELETE = gql`mutation DeletePost($id: ID!) { deletePost(id: $id) }`;
type Post = { id: string; title: string | null; status: string; tel_numbers: { tel: string }[] };

export default function Page() {
  const en = useI18n().lang === "en";
  const [q, setQuery] = useState("");
  const { data, error, loading, refetch } = useQuery(MINE, { variables: { q }, fetchPolicy: "network-only" });
  const [remove] = useMutation(DELETE);
  const loadFailed = en ? "Unable to load posts" : "โหลดโพสต์ไม่สำเร็จ";
  function askDelete(post: Post) {
    Modal.confirm({
      title: en ? "Delete this post?" : "ลบโพสต์นี้หรือไม่",
      content: post.title,
      okText: en ? "Delete" : "ลบ",
      cancelText: en ? "Cancel" : "ยกเลิก",
      okButtonProps: { danger: true },
      onOk: async () => {
        const res = await remove({ variables: { id: post.id } }).catch(() => null);
        if (!res?.data?.deletePost) {
          message.error(en ? "Could not confirm deletion. Reload to check." : "ยืนยันการลบไม่ได้ โหลดหน้าใหม่เพื่อตรวจสอบ");
          return;
        }
        message.success(en ? "Deleted" : "ลบแล้ว");
        await refetch().catch(() => message.error(loadFailed));
      },
    });
  }

  const search = en ? "Search title or phone" : "ค้นหาชื่อเรื่องหรือเบอร์โทร";
  return (
    <>
      <Space wrap style={{ marginBottom: 16 }}>
        <Input.Search aria-label={search} placeholder={search} allowClear
          enterButton={en ? "Search" : "ค้นหา"} onSearch={value => setQuery(value.trim())} />
        <Button type="primary" href="/post/new">{en ? "New post" : "สร้างโพสต์"}</Button>
      </Space>
      {error ? <Alert type="error" message={loadFailed} /> :
        <Table<Post> rowKey="id" scroll={{ x: 540 }} loading={loading} dataSource={data?.myPosts ?? []}
          columns={[
            { title: en ? "Title" : "ชื่อเรื่อง", dataIndex: "title" },
            { title: en ? "Phone" : "เบอร์โทร", render: (_, post) => post.tel_numbers.map(n => n.tel).join(", ") },
            { title: en ? "Status" : "สถานะ", render: (_, post) => post.status === "public"
              ? <Tag color="green">{en ? "Public" : "สาธารณะ"}</Tag>
              : <Tag>{en ? "Unpublished" : "ไม่เผยแพร่"}</Tag> },
            { title: en ? "Actions" : "จัดการ", render: (_, post) => (
              <Space wrap>
                <a href={`/post/${post.id}/edit`}>{en ? "Edit" : "แก้ไข"}</a>
                <Button danger type="link" onClick={() => askDelete(post)}>{en ? "Delete" : "ลบ"}</Button>
                <a href={`/post/${post.id}`}>{en ? "View" : "ดู"}</a>
              </Space>
            ) },
          ]} />}
    </>
  );
}
