import type {
  ConversationListItemUpdate,
  ParsedConversationPayload,
  StreamTurnPayload,
} from './types';

export const WINDOW_BRIDGE_SOURCE = 'CHATVAULT_MAIN_WORLD_BRIDGE_V1';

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
      type: 'DB_UPDATED';
      payload: {
        conversationId?: string;
        syncedAt: number;
      };
    };
