import {
  AGENT_CHAT_KEYS,
  type AgentChatKey,
  type CrmAgentMessage,
} from "../types.js";

const AGENT_DISPLAY_NAMES: Record<AgentChatKey, string> = {
  ronald: "Ronald",
  dexter: "Dexter",
  all: "Agente Comercial",
};

export function parseAgentChatKey(raw: unknown): AgentChatKey | null {
  if (typeof raw !== "string") return null;
  const normalized = raw.trim().toLowerCase();
  if ((AGENT_CHAT_KEYS as string[]).includes(normalized)) {
    return normalized as AgentChatKey;
  }
  return null;
}

export function defaultAgentSenderName(agentKey: AgentChatKey): string {
  return AGENT_DISPLAY_NAMES[agentKey];
}

export function toAgentMessageDto(m: CrmAgentMessage) {
  return {
    id: m.id,
    agentKey: m.agent_key,
    agent_key: m.agent_key,
    senderType: m.sender_type,
    sender_type: m.sender_type,
    senderUserId: m.sender_user_id,
    sender_user_id: m.sender_user_id,
    senderName: m.sender_name,
    sender_name: m.sender_name,
    body: m.body,
    status: m.status,
    isPinned: m.is_pinned,
    is_pinned: m.is_pinned,
    replyToId: m.reply_to_id,
    reply_to_id: m.reply_to_id,
    createdAt: m.created_at,
    created_at: m.created_at,
    updatedAt: m.updated_at,
    updated_at: m.updated_at,
  };
}
