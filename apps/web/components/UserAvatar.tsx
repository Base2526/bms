"use client";

import { UserOutlined } from "@ant-design/icons";
import { Avatar } from "antd";
import type { AvatarProps } from "antd";
import { avatarLetter } from "@/lib/avatarLetter";

type Props = Omit<AvatarProps, "src" | "icon" | "children" | "size"> & {
  name?: string | null;
  email?: string | null;
  avatar?: string | null;
  size: number;
};

/** A person's picture, or the first letter of their name. Nothing is stored for the letter. */
export default function UserAvatar({ name, email, avatar, size, style, ...rest }: Props) {
  const letter = avatarLetter(name, email);
  return (
    <Avatar
      {...rest}
      size={size}
      src={avatar || undefined}
      icon={letter ? undefined : <UserOutlined />}
      style={{
        // Only behind the letter: a picture with transparent parts keeps its own background.
        ...(letter && !avatar
          ? { background: "linear-gradient(135deg, var(--app-primary), #22c55e)", fontSize: Math.round(size * 0.45), fontWeight: 600 }
          : {}),
        flexShrink: 0,
        ...style,
      }}
    >
      {letter ? <span aria-hidden="true">{letter}</span> : undefined}
    </Avatar>
  );
}
