import type {
  ConversationListItemUpdate,
  ParsedConversationPayload,
  StreamTurnPayload,
} from './types';

export const WINDOW_BRIDGE_SOURCE = 'CHATVAULT_MAIN_WORLD_BRIDGE_V1';
export const WINDOW_COMMAND_SOURCE = 'CHATVAULT_ISOLATED_COMMAND_V1';

export type WindowBridgeMessage =
  | {
      source: typeof WINDOW_BRIDGE_SOURCE;
      type: 'CONVERSATION_DETAIL_CAPTURED';
      payload: {
        conversationId: string;
        rawJson: unknown;
      };
    }
  | {
      source: typeof WINDOW_BRIDGE_SOURCE;
      type: 'CONVERSATION_STREAM_CAPTURED';
      payload: {
        requestBody: string | null;
        sseText: string;
      };
    }
  | {
      source: typeof WINDOW_BRIDGE_SOURCE;
      type: 'CONVERSATION_LIST_CAPTURED';
      payload: {
        rawJson: unknown;
      };
    }
  | {
      source: typeof WINDOW_BRIDGE_SOURCE;
      type: 'CONVERSATION_PATCH_CAPTURED';
      payload: {
        conversationId: string;
        patchBody: unknown;
      };
    }
  | {
      source: typeof WINDOW_BRIDGE_SOURCE;
      type: 'CONVERSATION_DOM_CAPTURED';
      payload: ParsedConversationPayload;
    }
  | {
      source: typeof WINDOW_BRIDGE_SOURCE;
      type: 'SYNC_COMMAND_RESULT';
      requestId: string;
      payload: {
        ok: boolean;
        syncedCount: number;
        conversationId?: string;
        source?: 'api' | 'dom';
        error?: string;
      };
    };

export type WindowCommandMessage =
  | {
      source: typeof WINDOW_COMMAND_SOURCE;
      requestId: string;
      type: 'SYNC_CURRENT_CHAT';
    }
  | {
      source: typeof WINDOW_COMMAND_SOURCE;
      requestId: string;
      type: 'SYNC_RECENT_CHATS';
      limit?: number;
    };

export type RuntimeMessage =
  | {
      type: 'SAVE_FULL_CONVERSATION';
      payload: ParsedConversationPayload;
    }
  | {
      type: 'SAVE_STREAM_TURN';
      payload: StreamTurnPayload;
    }
  | {
      type: 'UPDATE_CONVERSATION_METADATA';
      payload: ConversationListItemUpdate[];
    }
  | {
      type: 'GET_STATS';
    }
  | {
      type: 'UPDATE_AUTO_BACKUP_ALARM';
      payload: { schedule: 'off' | 'daily' | 'weekly' };
    }
  | {
      type: 'TRIGGER_ZIP_BACKUP';
    }
  | {
      type: 'SYNC_TAB_CHAT';
      payload: { tabId: number; mode: 'current' | 'recent'; limit?: number };
    }
  | {
      type: 'CONTENT_PING';
    }
  | {
      type: 'CONTENT_RUN_SYNC';
      payload: { mode: 'current' | 'recent'; limit?: number };
    }
  | {
      type: 'DB_UPDATED';
      payload: {
        conversationId?: string;
        syncedAt: number;
      };
    };
