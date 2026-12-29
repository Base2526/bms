"use client";

import React from "react";
import { useSearchParams, useRouter } from "next/navigation";
import { gql, useQuery } from "@apollo/client";
import {
  Typography,
  Spin,
  Alert,
  Space,
  Card,
  List,
  Avatar,
  Tag,
  Empty
} from "antd";
import {
  UserOutlined,
  PhoneOutlined,
} from "@ant-design/icons";
import { useI18n } from "@/lib/i18nContext";

const { Title, Text } = Typography;

// ===== GraphQL =====
const Q_GLOBAL_SEARCH = gql`
  query GlobalSearch($q: String!) {
    globalSearch(q: $q) {
      users {
        id
        entity_id
        name
        email
        phone
        avatar
      }
    }
  }
`;

export default function SearchPage() {
  const searchParams = useSearchParams()!;
  const router = useRouter();
  const { t } = useI18n();

  const q = searchParams.get("q") || "";

  const { data, loading, error } = useQuery(Q_GLOBAL_SEARCH, {
    variables: { q },
    skip: !q,
    fetchPolicy: "cache-and-network",
  });

  const result = data?.globalSearch;
  const users = result?.users ?? [];

  const totalCount = users.length;

  // ====== click handlers ======
  const goToUser = (u: any) => {
    const id = u.entity_id || u.id;
    router.push(`/user/${encodeURIComponent(id)}`);
  };

  // ====== title helper (ถ้า 0 ให้ต่อข้อความ "ไม่พบ...") ======
  const usersTitle = (
    <span>
      <UserOutlined style={{ marginRight: 8 }} />
      {t("searchPage.users_title", { count: users.length })}
      {users.length === 0 && ` ${t("searchPage.users_none")}`}
    </span>
  );

  return (
    <div style={{ margin: "0 auto", padding: 24 }}>
      {/* Header / summary */}
      <Space
        direction="vertical"
        style={{ width: "100%", marginBottom: 24 }}
        size={8}
      >
        <Title level={3} style={{ margin: 0 }}>
          {t("searchPage.title")}
        </Title>

        {!q && <Text type="secondary">{t("searchPage.noQuery")}</Text>}

        {q && (
          <Text type="secondary">
            {t("searchPage.resultsFor")} <Text code>{q}</Text>{" "}
            {totalCount > 0 && (
              <span style={{ marginLeft: 8 }}>
                ({totalCount} result{totalCount > 1 ? "s" : ""})
              </span>
            )}
          </Text>
        )}
      </Space>

      {/* Loading */}
      {q && loading && (
        <div style={{ textAlign: "center", padding: "24px 0" }}>
          <Spin />
          <div style={{ marginTop: 8 }}>
            <Text type="secondary">{t("searchPage.loading")}</Text>
          </div>
        </div>
      )}

      {/* Error */}
      {error && (
        <Alert closable
          type="error"
          message={t("searchPage.errorTitle")}
          description={error.message}
          style={{ marginTop: 16 }}
        />
      )}

      {/* No results at all */}
      {q && !loading && !error && totalCount === 0 && (
        <div style={{ marginTop: 24 }}>
          {/* อันนี้ยังใช้ Empty กลางหน้าไว้ให้ feedback รวม ๆ */}
          <Empty description={t("searchPage.noResults")} />
        </div>
      )}

      {/* Results by section */}
      {q && !loading && !error && totalCount > 0 && (
        <Space
          direction="vertical"
          style={{ width: "100%", marginTop: 16 }}
          size={24}
        >
          {/* === Users === */}
          <Card
            title={usersTitle}
            bodyStyle={{ padding: users.length ? 16 : 0 }}
          >
            {users.length > 0 && (
              <List
                dataSource={users}
                renderItem={(user: any) => (
                  <List.Item
                    key={user.id}
                    onClick={() => goToUser(user)}
                    style={{ cursor: "pointer" }}
                  >
                    <List.Item.Meta
                      avatar={
                        <Avatar
                          src={user.avatar}
                          icon={<UserOutlined />}
                          style={{ background: "#1890ff" }}
                        />
                      }
                      title={
                        <Space>
                          <Text strong>{user.name}</Text>
                          {user.email && <Tag>{user.email}</Tag>}
                        </Space>
                      }
                      description={
                        <Space direction="vertical" size={2}>
                          {user.phone && (
                            <Text type="secondary">
                              <PhoneOutlined style={{ marginRight: 4 }} />
                              {user.phone}
                            </Text>
                          )}
                        </Space>
                      }
                    />
                  </List.Item>
                )}
              />
            )}
          </Card>
        </Space>
      )}
    </div>
  );
}
