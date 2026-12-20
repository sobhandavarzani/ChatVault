import { describe, expect, it } from 'vitest';
import {
  classifyChatGptEndpoint,
  parseConversationStreamTurn,
  parseFullConversationResponse,
} from '@/lib/parser/chatgpt-parser';

describe('classifyChatGptEndpoint', () => {
  it('matches conversation detail GET', () => {
    expect(
      classifyChatGptEndpoint('https://chatgpt.com/backend-api/conversation/67b12345-1234-5678-90ab-abcdef123456', 'GET')
    ).toEqual({
      kind: 'conversation_detail',
      conversationId: '67b12345-1234-5678-90ab-abcdef123456',
    });
  });

  it('matches modern /f/conversation POST stream', () => {
    expect(
      classifyChatGptEndpoint('https://chatgpt.com/backend-api/f/conversation', 'POST')
    ).toEqual({ kind: 'conversation_stream' });
  });

  it('matches conversation list GET and PATCH', () => {
    expect(
      classifyChatGptEndpoint('https://chatgpt.com/backend-api/conversations?offset=0&limit=28', 'GET')
    ).toEqual({ kind: 'conversation_list' });

    expect(
      classifyChatGptEndpoint('https://chatgpt.com/backend-api/conversation/67b12345-1234-5678-90ab-abcdef123456', 'PATCH')
    ).toEqual({
      kind: 'conversation_patch',
      conversationId: '67b12345-1234-5678-90ab-abcdef123456',
    });

    expect(
      classifyChatGptEndpoint('https://chatgpt.com/backend-api/conversation/gen_title/67b12345-1234-5678-90ab-abcdef123456', 'POST')
    ).toEqual({
      kind: 'conversation_gen_title',
      conversationId: '67b12345-1234-5678-90ab-abcdef123456',
    });
  });

  it('ignores unrelated endpoints', () => {
    expect(classifyChatGptEndpoint('https://chatgpt.com/backend-api/me', 'GET')).toBeNull();
  });
});

describe('parseFullConversationResponse', () => {
  it('parses branching ChatGPT mapping JSON into Conversation + MessageNodes', () => {
    const sample = {
      conversation_id: 'conv-001',
      title: 'معماری اکستنشن کروم',
      create_time: 1730000000,
      update_time: 1730000500,
      current_node: 'msg-a2',
      default_model_slug: 'gpt-4o',
      is_archived: false,
      mapping: {
        'root-0': {
          id: 'root-0',
          parent: null,
          children: ['msg-u1'],
          message: null,
        },
        'msg-u1': {
          id: 'msg-u1',
          parent: 'root-0',
          children: ['msg-a1', 'msg-a2'],
          message: {
            id: 'msg-u1',
            author: { role: 'user' },
            create_time: 1730000010,
            content: { content_type: 'text', parts: ['سلام، بکاپ محلی چطور بسازم؟'] },
          },
        },
        'msg-a1': {
          id: 'msg-a1',
          parent: 'msg-u1',
          children: [],
          message: {
            id: 'msg-a1',
            author: { role: 'assistant' },
            create_time: 1730000020,
            content: { content_type: 'text', parts: ['پاسخ اول'] },
            metadata: { model_slug: 'gpt-4o', finish_details: { type: 'stop' } },
          },
        },
        'msg-a2': {
          id: 'msg-a2',
          parent: 'msg-u1',
          children: [],
          message: {
            id: 'msg-a2',
            author: { role: 'assistant' },
            create_time: 1730000050,
            content: { content_type: 'text', parts: ['پاسخ دوم (بازتولید شده)'] },
            metadata: {
              model_slug: 'gpt-4o',
              citations: [
                { metadata: { title: 'WXT Docs', url: 'https://wxt.dev' } },
              ],
            },
          },
        },
      },
    };

    const parsed = parseFullConversationResponse(sample);
    expect(parsed).not.toBeNull();
    expect(parsed!.conversation.id).toBe('conv-001');
    expect(parsed!.conversation.title).toBe('معماری اکستنشن کروم');
    expect(parsed!.conversation.messageCount).toBe(3);
    expect(parsed!.messages).toHaveLength(4);

    const a2 = parsed!.messages.find((m) => m.id === 'msg-a2');
    expect(a2?.metadata?.citations).toEqual([
      { title: 'WXT Docs', url: 'https://wxt.dev' },
    ]);
  });
});

describe('parseConversationStreamTurn', () => {
  it('reassembles classic SSE conversation stream', () => {
    const reqBody = JSON.stringify({
      conversation_id: 'conv-classic',
      parent_message_id: 'prev-1',
      model: 'gpt-4o',
      messages: [
        {
          id: 'user-msg-1',
          author: { role: 'user' },
          content: { content_type: 'text', parts: ['Write hello world'] },
        },
      ],
    });

    const sse = [
      'data: {"message": {"id": "asst-msg-1", "author": {"role": "assistant"}, "create_time": 1730001000, "content": {"content_type": "text", "parts": ["Hello"]}}, "conversation_id": "conv-classic"}',
      '',
      'data: {"message": {"id": "asst-msg-1", "author": {"role": "assistant"}, "create_time": 1730001000, "content": {"content_type": "text", "parts": ["Hello, world!"]}, "metadata": {"model_slug": "gpt-4o", "finish_details": {"type": "stop"}}}, "conversation_id": "conv-classic"}',
      '',
      'data: [DONE]',
      '',
    ].join('\n');

    const turn = parseConversationStreamTurn(reqBody, sse);
    expect(turn).not.toBeNull();
    expect(turn!.conversationId).toBe('conv-classic');
    expect(turn!.userMessage?.content).toBe('Write hello world');
    expect(turn!.assistantMessage?.content).toBe('Hello, world!');
    expect(turn!.assistantMessage?.parentId).toBe('user-msg-1');
    expect(turn!.userMessage?.childrenIds).toContain('asst-msg-1');
  });

  it('reassembles modern delta_encoding v1 SSE stream with title_generation', () => {
    const reqBody = JSON.stringify({
      parent_message_id: 'root-client',
      model: 'o3',
      messages: [
        {
          id: 'u-delta-1',
          author: { role: 'user' },
          content: { content_type: 'text', parts: ['Explain Dexie.js'] },
        },
      ],
    });

    const sse = [
      'event: delta_encoding',
      'data: "v1"',
      '',
      'event: delta',
      'data: {"p": "", "o": "add", "v": {"conversation_id": "conv-delta-99", "message": {"id": "a-delta-1", "author": {"role": "assistant"}, "create_time": 1730002000, "content": {"content_type": "text", "parts": [""]}, "metadata": {"model_slug": "o3"}}}}',
      '',
      'event: delta',
      'data: {"p": "/message/content/parts/0", "o": "append", "v": "Dexie.js is "}',
      '',
      'event: delta',
      'data: {"v": "a minimalist wrapper for IndexedDB."}',
      '',
      'data: {"type": "title_generation", "title": "Dexie.js Overview", "conversation_id": "conv-delta-99"}',
      '',
      'data: [DONE]',
      '',
    ].join('\n');

    const turn = parseConversationStreamTurn(reqBody, sse);
    expect(turn).not.toBeNull();
    expect(turn!.conversationId).toBe('conv-delta-99');
    expect(turn!.title).toBe('Dexie.js Overview');
    expect(turn!.assistantMessage?.id).toBe('a-delta-1');
    expect(turn!.assistantMessage?.content).toBe('Dexie.js is a minimalist wrapper for IndexedDB.');
    expect(turn!.modelSlug).toBe('o3');
  });

  it('prefers visible assistant text over reasoning thoughts in multi-message delta streams', () => {
    const reqBody = JSON.stringify({
      conversation_id: 'conv-reasoning',
      parent_message_id: 'root-r',
      model: 'o3',
      messages: [
        {
          id: 'u-r1',
          author: { role: 'user' },
          content: { content_type: 'text', parts: ['2+2?'] },
        },
      ],
    });

    const sse = [
      'event: delta_encoding',
      'data: "v1"',
      '',
      'event: delta',
      'data: {"p": "", "o": "add", "v": {"conversation_id": "conv-reasoning", "message": {"id": "a-thought", "author": {"role": "assistant"}, "content": {"content_type": "thoughts", "parts": ["Thinking..."]}}}}',
      '',
      'event: delta',
      'data: {"p": "/message/status", "o": "replace", "v": "finished_successfully"}',
      '',
      'event: delta',
      'data: {"p": "", "o": "add", "v": {"conversation_id": "conv-reasoning", "message": {"id": "a-final", "author": {"role": "assistant"}, "content": {"content_type": "text", "parts": [""]}, "metadata": {"model_slug": "o3"}}}}',
      '',
      'event: delta',
      'data: {"p": "/message/content/parts/0", "o": "append", "v": "The answer is "}',
      '',
      'event: delta',
      'data: {"p": "/message/status", "o": "replace", "v": "in_progress"}',
      '',
      'event: delta',
      'data: {"v": "4."}',
      '',
      'data: [DONE]',
      '',
    ].join('\n');

    const turn = parseConversationStreamTurn(reqBody, sse);
    expect(turn).not.toBeNull();
    expect(turn!.assistantMessage?.id).toBe('a-final');
    expect(turn!.assistantMessage?.content).toBe('The answer is 4.');
  });
});
