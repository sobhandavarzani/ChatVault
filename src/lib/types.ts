export type MessageRole = 'user' | 'assistant' | 'system' | 'tool';

export type MessageContentType = 'text' | 'code' | 'multimodal_text';

export interface MessageCitation {
  title: string;
  url: string;
}

export interface MessageAttachment {
  name: string;
  mimeType: string;
  size?: number;
}

export interface MessageMetadata {
  modelSlug?: string;
  finishReason?: string;
  citations?: MessageCitation[];
  attachments?: MessageAttachment[];
  isHidden?: boolean;
}

export interface MessageNode {
  id: string;
  conversationId: string;
  parentId: string | null;
  childrenIds: string[];
  role: MessageRole;
  content: string;
  contentType: MessageContentType;
  createdAt: number;
  metadata?: MessageMetadata;
}

export interface Conversation {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  lastSyncedAt: number;
  currentNodeId: string;
  modelSlug?: string;
  isArchived: boolean;
  tags: string[];
  messageCount: number;
}

export interface AppSetting<T = unknown> {
  key: string;
  value: T;
}

export type AppLocale = 'en' | 'fa';
export type AppTheme = 'system' | 'light' | 'dark';
export type AutoBackupSchedule = 'off' | 'daily' | 'weekly';

export interface ExtensionSettings {
  locale: AppLocale;
  theme: AppTheme;
  autoBackupSchedule: AutoBackupSchedule;
  lastExportAt: number | null;
  lastSyncAt: number | null;
  captureEnabled: boolean;
}

export const DEFAULT_SETTINGS: ExtensionSettings = {
  locale: 'en',
  theme: 'system',
  autoBackupSchedule: 'off',
  lastExportAt: null,
  lastSyncAt: null,
  captureEnabled: true,
};

export interface ParsedConversationPayload {
  conversation: Omit<Conversation, 'tags' | 'lastSyncedAt'> & {
    tags?: string[];
    lastSyncedAt?: number;
  };
  messages: MessageNode[];
}

export interface StreamTurnPayload {
  conversationId: string;
  title?: string;
  modelSlug?: string;
  userMessage?: MessageNode;
  assistantMessage?: MessageNode;
  currentNodeId?: string;
  updatedAt: number;
}

export interface ConversationListItemUpdate {
  id: string;
  title?: string;
  updatedAt?: number;
  createdAt?: number;
  isArchived?: boolean;
}

export interface ConversationBundle {
  conversation: Conversation;
  messages: MessageNode[];
}

export interface BackupExportEnvelope {
  schemaVersion: 1;
  exportedAt: string;
  generator: string;
  conversationCount: number;
  conversations: ConversationBundle[];
}

export type TextDirection = 'rtl' | 'ltr';
