'use client';;
import { use } from "react";
import { gql, useQuery } from "@apollo/client";
import { Card, Descriptions, Avatar, Space, Button } from "antd";
import Link from 'next/link';
import { MessageOutlined } from '@ant-design/icons';

import { useSessionCtx } from '@/lib/session-context';

import { maskEmailKeepLength } from "@/lib/maskEmail";

/** Timestamps arrive as ISO text (User) or epoch strings (older fields); accept both. */
const toDate = (value: string | number) =>
  new Date(typeof value === "number" || /^\d+$/.test(String(value)) ? Number(value) : value);

const Q = gql`
  query($id: ID!) {
    user(id: $id) {
      id
      name
      avatar
      phone
      email
      role
      created_at
    }
  }
`;

function Profile({ id }: { id: string }) {
  const { data, loading, error } = useQuery(Q, { variables: { id } });

  const { user } = useSessionCtx();

  if (loading) return <div>Loading...</div>;
  if (error)   return <div>Error: {String(error.message)}</div>;

  const u = data?.user;

  if (!u) return <div>User not found</div>;

  return (
    <div style={{ display: "grid", gap: 16 }}>
      <Card title="User Profile"
        extra={
        <Space>
         {
            user?.id !== u?.id && <Link href={`/chat?to=${u?.id}`} prefetch={false}>
                                                        <Button
                                                          type="text"
                                                          size="small"
                                                          icon={<MessageOutlined />}
                                                          title={`Chat with `}
                                                        />
                                                      </Link>
         } 
        </Space>
      }>
        <Descriptions bordered column={1}>
          <Descriptions.Item label="Avatar">
            <Avatar src={u.avatar} size={64}>
              {u.name?.[0] || "U"}
            </Avatar>
          </Descriptions.Item>
          <Descriptions.Item label="Name">{u.name}</Descriptions.Item>
          <Descriptions.Item label="Email">{maskEmailKeepLength(u.email) || "-"}</Descriptions.Item>
          <Descriptions.Item label="Phone">{u.phone || "-"}</Descriptions.Item>
          <Descriptions.Item label="Role">{u.role}</Descriptions.Item>
          <Descriptions.Item label="Joined">
            {toDate(u.created_at).toLocaleString()}
          </Descriptions.Item>
        </Descriptions>
      </Card>
    </div>
  );
}

export default function Page(props: { params: Promise<{ id: string }> }) {
  const params = use(props.params);
  return <Profile id={params.id} />;
}
