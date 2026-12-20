import type {
  ConversationListItemUpdate,
  MessageAttachment,
  MessageCitation,
  MessageContentType,
  MessageMetadata,
  MessageNode,
  MessageRole,
  ParsedConversationPayload,
  StreamTurnPayload,
} from '../types';
import { countDisplayableMessages } from '../tree';
import { DeltaEncodingAssembler, parseSseEvents } from './sse-decoder';

/**
 * Modular parser for ChatGPT's internal JSON and SSE API payloads.
 * Kept completely isolated from browser extension plumbing so API changes
 * from OpenAI can be patched in one place.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyRecord = Record<string, any>;

const VALID_ROLES = new Set<MessageRole>(['user', 'assistant', 'system', 'tool']);

function toMillis(ts: unknown, fallback = Date.now()): number {
  if (typeof ts === 'number' && Number.isFinite(ts) && ts > 0) {
    // OpenAI timestamps are typically Unix seconds (e.g. 1710000000.123)
    return ts < 1e12 ? Math.round(ts * 1000) : Math.round(ts);
  }
  if (typeof ts === 'string') {
    const parsed = Date.parse(ts);
    if (!Number.isNaN(parsed)) return parsed;
  }
  return fallback;
}

function normalizeRole(rawRole: unknown): MessageRole {
  if (typeof rawRole === 'string' && VALID_ROLES.has(rawRole as MessageRole)) {
    return rawRole as MessageRole;
  }
  return 'assistant';
}

function normalizeContentType(rawType: unknown): MessageContentType {
  if (rawType === 'code') return 'code';
  if (rawType === 'multimodal_text') return 'multimodal_text';
  return 'text';
}

function extractCitations(rawMeta: AnyRecord | undefined): MessageCitation[] | undefined {
  if (!rawMeta) return undefined;
  const citations: MessageCitation[] = [];
  const seen = new Set<string>();

  const pushCitation = (title: unknown, url: unknown) => {
    if (typeof url !== 'string' || !url.startsWith('http')) return;
    if (seen.has(url)) return;
    seen.add(url);
    citations.push({
      title: typeof title === 'string' && title.trim() ? title.trim() : url,
      url,
    });
  };

  if (Array.isArray(rawMeta.citations)) {
    for (const c of rawMeta.citations) {
      pushCitation(c?.metadata?.title ?? c?.title, c?.metadata?.url ?? c?.url);
    }
  }

  if (Array.isArray(rawMeta.content_references)) {
    for (const ref of rawMeta.content_references) {
      if (Array.isArray(ref?.items)) {
        for (const item of ref.items) {
          pushCitation(item?.title, item?.url);
        }
      } else {
        pushCitation(ref?.title, ref?.url);
      }
    }
  }

  return citations.length > 0 ? citations : undefined;
}

function extractAttachments(
  rawMeta: AnyRecord | undefined,
  rawParts: unknown[] | undefined
): MessageAttachment[] | undefined {
  const attachments: MessageAttachment[] = [];
  const seen = new Set<string>();

  if (Array.isArray(rawMeta?.attachments)) {
    for (const att of rawMeta.attachments) {
      const name = typeof att?.name === 'string' ? att.name : 'attachment';
      const mimeType = typeof att?.mimeType === 'string'
        ? att.mimeType
        : typeof att?.mime_type === 'string'
          ? att.mime_type
          : 'application/octet-stream';
      const key = `${name}:${mimeType}`;
      if (seen.has(key)) continue;
      seen.add(key);
      attachments.push({
        name,
        mimeType,
        size: typeof att?.size === 'number' ? att.size : undefined,
      });
    }
  }

  if (Array.isArray(rawParts)) {
    for (const part of rawParts) {
      if (part && typeof part === 'object') {
        const p = part as AnyRecord;
        if (p.content_type === 'image_asset_pointer') {
          const name = typeof p.asset_pointer === 'string' ? p.asset_pointer : 'image';
          const key = `img:${name}`;
          if (!seen.has(key)) {
            seen.add(key);
            attachments.push({
              name: 'Image',
              mimeType: 'image/*',
              size: typeof p.size_bytes === 'number' ? p.size_bytes : undefined,
            });
          }
        }
      }
    }
  }

  return attachments.length > 0 ? attachments : undefined;
}

function extractMessageContent(rawMessage: AnyRecord | undefined): {
  content: string;
  contentType: MessageContentType;
} {
  const contentObj = rawMessage?.content;
  if (!contentObj || typeof contentObj !== 'object') {
    return { content: '', contentType: 'text' };
  }

  const contentType = normalizeContentType(contentObj.content_type);

  // Code execution / reasoning text field
  if (typeof contentObj.text === 'string') {
    const lang = typeof contentObj.language === 'string' && contentObj.language !== 'unknown'
      ? contentObj.language
      : '';
    if (contentObj.content_type === 'code') {
      return {
        content: `\`\`\`${lang}\n${contentObj.text}\n\`\`\``,
        contentType: 'code',
      };
    }
    return { content: contentObj.text, contentType };
  }

  // Standard parts array (text & multimodal_text)
  if (Array.isArray(contentObj.parts)) {
    const pieces: string[] = [];
    for (const part of contentObj.parts) {
      if (typeof part === 'string') {
        pieces.push(part);
      } else if (part && typeof part === 'object') {
        const p = part as AnyRecord;
        if (typeof p.text === 'string') {
          pieces.push(p.text);
        } else if (p.content_type === 'image_asset_pointer') {
          pieces.push('_[Attached Image]_');
        } else if (typeof p.result === 'string') {
          pieces.push(p.result);
        }
      }
    }
    return {
      content: pieces.join('\n').trim(),
      contentType,
    };
  }

  return { content: '', contentType };
}

function parseSingleRawMessage(
  rawMessage: AnyRecord,
  conversationId: string,
  nodeId: string,
  parentId: string | null,
  childrenIds: string[],
  fallbackTime: number
): MessageNode {
  const role = normalizeRole(rawMessage?.author?.role);
  const { content, contentType } = extractMessageContent(rawMessage);
  const rawMeta = rawMessage?.metadata as AnyRecord | undefined;

  const isVisuallyHidden =
    rawMeta?.is_visually_hidden_from_conversation === true ||
    rawMessage?.recipient === 'all' && role === 'tool' && !content ||
    rawMessage?.content?.content_type === 'user_editable_context' ||
    rawMessage?.content?.content_type === 'model_editable_context' ||
    rawMessage?.content?.content_type === 'thoughts';

  const metadata: MessageMetadata = {};
  if (typeof rawMeta?.model_slug === 'string') {
    metadata.modelSlug = rawMeta.model_slug;
  } else if (typeof rawMeta?.default_model_slug === 'string') {
    metadata.modelSlug = rawMeta.default_model_slug;
  }
  if (typeof rawMeta?.finish_details?.type === 'string') {
    metadata.finishReason = rawMeta.finish_details.type;
  }
  const citations = extractCitations(rawMeta);
  if (citations) metadata.citations = citations;

  const attachments = extractAttachments(rawMeta, rawMessage?.content?.parts);
  if (attachments) metadata.attachments = attachments;

  if (isVisuallyHidden) {
    metadata.isHidden = true;
  }

  return {
    id: nodeId,
    conversationId,
    parentId,
    childrenIds,
    role,
    content,
    contentType,
    createdAt: toMillis(rawMessage?.create_time, fallbackTime),
    metadata: Object.keys(metadata).length > 0 ? metadata : undefined,
  };
}

/**
 * Parses a full conversation response from `GET /backend-api/conversation/<uuid>`.
 */
export function parseFullConversationResponse(
  rawJson: unknown,
  urlConversationId?: string
): ParsedConversationPayload | null {
  if (!rawJson || typeof rawJson !== 'object') return null;
  const data = rawJson as AnyRecord;

  const conversationId =
    typeof data.conversation_id === 'string' && data.conversation_id
      ? data.conversation_id
      : urlConversationId;

  if (!conversationId || !data.mapping || typeof data.mapping !== 'object') {
    return null;
  }

  const now = Date.now();
  const createdAt = toMillis(data.create_time, now);
  const updatedAt = toMillis(data.update_time, createdAt);
  const mapping = data.mapping as Record<string, AnyRecord>;

  const messages: MessageNode[] = [];
  let detectedModelSlug: string | undefined =
    typeof data.default_model_slug === 'string' ? data.default_model_slug : undefined;

  for (const [nodeId, rawNode] of Object.entries(mapping)) {
    if (!rawNode || typeof rawNode !== 'object') continue;

    const parentId = typeof rawNode.parent === 'string' ? rawNode.parent : null;
    const childrenIds = Array.isArray(rawNode.children)
      ? rawNode.children.filter((c): c is string => typeof c === 'string')
      : [];

    if (rawNode.message && typeof rawNode.message === 'object') {
      const parsedMsg = parseSingleRawMessage(
        rawNode.message,
        conversationId,
        nodeId,
        parentId,
        childrenIds,
        createdAt
      );
      if (!detectedModelSlug && parsedMsg.metadata?.modelSlug) {
        detectedModelSlug = parsedMsg.metadata.modelSlug;
      }
      messages.push(parsedMsg);
    } else {
      // Keep structural root/placeholder node so parentId links stay intact
      messages.push({
        id: nodeId,
        conversationId,
        parentId,
        childrenIds,
        role: 'system',
        content: '',
        contentType: 'text',
        createdAt,
        metadata: { isHidden: true },
      });
    }
  }

  const currentNodeId =
    typeof data.current_node === 'string' ? data.current_node : '';

  return {
    conversation: {
      id: conversationId,
      title: typeof data.title === 'string' && data.title.trim() ? data.title.trim() : 'Untitled Chat',
      createdAt,
      updatedAt,
      currentNodeId,
      modelSlug: detectedModelSlug,
      isArchived: Boolean(data.is_archived),
      messageCount: countDisplayableMessages(messages),
    },
    messages,
  };
}

/**
 * Parses sidebar conversation list response (`GET /backend-api/conversations`).
 */
export function parseConversationListResponse(rawJson: unknown): ConversationListItemUpdate[] {
  if (!rawJson || typeof rawJson !== 'object') return [];
  const data = rawJson as AnyRecord;
  if (!Array.isArray(data.items)) return [];

  const updates: ConversationListItemUpdate[] = [];
  for (const item of data.items) {
    if (!item || typeof item.id !== 'string') continue;
    updates.push({
      id: item.id,
      title: typeof item.title === 'string' ? item.title : undefined,
      createdAt: item.create_time ? toMillis(item.create_time) : undefined,
      updatedAt: item.update_time ? toMillis(item.update_time) : undefined,
      isArchived: typeof item.is_archived === 'boolean' ? item.is_archived : undefined,
    });
  }
  return updates;
}

/**
 * Parses a live ChatGPT `POST /backend-api/f/conversation` (or `/backend-api/conversation`)
 * request body + completed SSE stream response into an incremental `StreamTurnPayload`.
 *
 * Handles both:
 * 1) Classic SSE chunks: `data: {"message": {...}, "conversation_id": "..."}`
 * 2) Modern `delta_encoding` v1 patch chunks (`event: delta`)
 */
export function parseConversationStreamTurn(
  requestBodyText: string | null | undefined,
  sseResponseText: string
): StreamTurnPayload | null {
  const now = Date.now();
  let reqData: AnyRecord | null = null;
  if (requestBodyText) {
    try {
      reqData = JSON.parse(requestBodyText) as AnyRecord;
    } catch {
      reqData = null;
    }
  }

  let conversationId: string | undefined =
    typeof reqData?.conversation_id === 'string' && reqData.conversation_id
      ? reqData.conversation_id
      : undefined;
  let title: string | undefined;
  let modelSlug: string | undefined =
    typeof reqData?.model === 'string' ? reqData.model : undefined;

  const events = parseSseEvents(sseResponseText);
  let usesDeltaEncoding = false;
  const assembler = new DeltaEncodingAssembler();

  let latestClassicAssistant: AnyRecord | null = null;
  let latestStreamUser: AnyRecord | null = null;

  for (const evt of events) {
    const rawData = evt.data.trim();
    if (!rawData || rawData === '[DONE]') continue;

    let parsed: unknown;
    try {
      parsed = JSON.parse(rawData);
    } catch {
      continue;
    }

    if (evt.event === 'delta_encoding' && parsed === 'v1') {
      usesDeltaEncoding = true;
      continue;
    }

    if (parsed && typeof parsed === 'object') {
      const obj = parsed as AnyRecord;

      // Capture conversation_id wherever it appears
      if (typeof obj.conversation_id === 'string' && obj.conversation_id) {
        conversationId = obj.conversation_id;
      }

      // Capture generated title events
      if (obj.type === 'title_generation' && typeof obj.title === 'string') {
        title = obj.title.trim();
        continue;
      }

      // Capture explicit user message echo in delta_encoding stream
      if (obj.type === 'input_message' && obj.input_message) {
        latestStreamUser = obj.input_message;
        continue;
      }

      if (evt.event === 'delta' || usesDeltaEncoding) {
        // Ignore non-patch metadata events in delta streams
        if (typeof obj.type === 'string' && !('v' in obj) && !('p' in obj) && !('o' in obj)) {
          if (obj.message && typeof obj.message === 'object') {
            const role = obj.message?.author?.role;
            if (role === 'user') latestStreamUser = obj.message;
            else if (role === 'assistant') latestClassicAssistant = obj.message;
          }
          continue;
        }
        assembler.apply(obj);
        if (typeof assembler.state.conversation_id === 'string') {
          conversationId = assembler.state.conversation_id;
        }
        continue;
      }

      // Classic SSE JSON chunk
      if (obj.message && typeof obj.message === 'object') {
        const role = obj.message?.author?.role;
        if (role === 'user') {
          latestStreamUser = obj.message;
        } else if (role === 'assistant') {
          const contentObj = obj.message?.content;
          // Prefer assistant message with actual text/code over empty thoughts/tool preambles
          const hasText =
            (Array.isArray(contentObj?.parts) && contentObj.parts.some((p: unknown) => typeof p === 'string' && p.length > 0)) ||
            typeof contentObj?.text === 'string';
          if (hasText || !latestClassicAssistant) {
            latestClassicAssistant = obj.message;
          }
        }
      }
    }
  }

  // Pick the best assistant message from delta_encoding snapshots (preferring visible text over thoughts/tools)
  let deltaAssistant: AnyRecord | null = null;
  for (const candidate of assembler.messagesById.values()) {
    const role = (candidate?.author as AnyRecord | undefined)?.role;
    if (role !== 'assistant') continue;
    const contentType = (candidate?.content as AnyRecord | undefined)?.content_type;
    if (contentType === 'thoughts') {
      if (!deltaAssistant) deltaAssistant = candidate;
      continue;
    }
    deltaAssistant = candidate;
  }

  const stateMsg = assembler.state.message as AnyRecord | undefined;
  const finalAssistantRaw =
    deltaAssistant ??
    (stateMsg && stateMsg?.author?.role === 'assistant' ? stateMsg : null) ??
    latestClassicAssistant;

  if (!conversationId) {
    return null;
  }

  // Extract user message from request payload or echoed stream message
  const reqUserRaw = Array.isArray(reqData?.messages) && reqData.messages.length > 0
    ? (reqData.messages[reqData.messages.length - 1] as AnyRecord)
    : null;
  const finalUserRaw = latestStreamUser ?? reqUserRaw;

  const reqParentId =
    typeof reqData?.parent_message_id === 'string' ? reqData.parent_message_id : null;

  let userMessage: MessageNode | undefined;
  if (finalUserRaw && typeof finalUserRaw.id === 'string') {
    userMessage = parseSingleRawMessage(
      finalUserRaw,
      conversationId,
      finalUserRaw.id,
      reqParentId,
      [],
      now
    );
  }

  let assistantMessage: MessageNode | undefined;
  if (finalAssistantRaw && typeof finalAssistantRaw.id === 'string') {
    const assistantParentId = userMessage?.id ?? reqParentId;
    assistantMessage = parseSingleRawMessage(
      finalAssistantRaw,
      conversationId,
      finalAssistantRaw.id,
      assistantParentId,
      [],
      now
    );
    if (assistantMessage.metadata?.modelSlug) {
      modelSlug = assistantMessage.metadata.modelSlug;
    }
    if (userMessage && !userMessage.childrenIds.includes(assistantMessage.id)) {
      userMessage.childrenIds.push(assistantMessage.id);
    }
  }

  if (!userMessage && !assistantMessage) {
    return null;
  }

  return {
    conversationId,
    title,
    modelSlug,
    userMessage,
    assistantMessage,
    currentNodeId: assistantMessage?.id ?? userMessage?.id,
    updatedAt: assistantMessage?.createdAt ?? userMessage?.createdAt ?? now,
  };
}

/**
 * Helper to match and classify ChatGPT internal API URLs.
 */
export type InterceptedEndpointKind =
  | { kind: 'conversation_detail'; conversationId: string }
  | { kind: 'conversation_stream' }
  | { kind: 'conversation_list' }
  | { kind: 'conversation_patch'; conversationId: string }
  | { kind: 'conversation_gen_title'; conversationId: string }
  | null;

const CONV_DETAIL_REGEX = /\/backend-(?:api|anon)\/conversation\/([0-9a-zA-Z_-]{8,})\/?$/i;
const CONV_STREAM_REGEX = /\/backend-(?:api|anon)\/(?:f\/)?conversation\/?$/i;
const CONV_LIST_REGEX = /\/backend-(?:api|anon)\/conversations\/?$/i;
const CONV_GEN_TITLE_REGEX = /\/backend-(?:api|anon)\/conversation\/gen_title\/([0-9a-zA-Z_-]{8,})\/?$/i;

export function classifyChatGptEndpoint(
  urlString: string,
  method = 'GET'
): InterceptedEndpointKind {
  let pathname: string;
  try {
    const u = new URL(urlString, 'https://chatgpt.com');
    pathname = u.pathname;
  } catch {
    return null;
  }

  const upperMethod = method.toUpperCase();

  if (upperMethod === 'POST' && CONV_STREAM_REGEX.test(pathname)) {
    return { kind: 'conversation_stream' };
  }

  const genTitleMatch = pathname.match(CONV_GEN_TITLE_REGEX);
  if (genTitleMatch && upperMethod === 'POST') {
    return { kind: 'conversation_gen_title', conversationId: genTitleMatch[1] };
  }

  const detailMatch = pathname.match(CONV_DETAIL_REGEX);
  if (detailMatch && detailMatch[1] !== 'gen_title' && detailMatch[1] !== 'init' && detailMatch[1] !== 'prepare') {
    if (upperMethod === 'GET') {
      return { kind: 'conversation_detail', conversationId: detailMatch[1] };
    }
    if (upperMethod === 'PATCH') {
      return { kind: 'conversation_patch', conversationId: detailMatch[1] };
    }
  }

  if (upperMethod === 'GET' && CONV_LIST_REGEX.test(pathname)) {
    return { kind: 'conversation_list' };
  }

  return null;
}
