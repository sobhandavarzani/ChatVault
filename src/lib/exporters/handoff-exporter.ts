import type { AppLocale, ConversationBundle } from '../types';
import { reconstructActiveThread } from '../tree';

export interface HandoffOptions {
  /** Prompt language for the handoff instruction header */
  promptLocale: AppLocale;
  /** Optional limit to keep only the last N messages (0 or undefined = full thread) */
  maxMessages?: number;
  /** Custom user note appended to the handoff instruction */
  customInstruction?: string;
  /** Active leaf ID if user selected a specific branch */
  activeLeafId?: string | null;
}

const HANDOFF_PREAMBLE: Record<AppLocale, string> = {
  en: `You are continuing a previous ChatGPT conversation from another account.
Below is the complete transcript of our earlier discussion. Please:
1. Read the full context carefully, including any decisions, code, constraints, and open items.
2. Briefly confirm you are up to speed in 3–5 bullet points (no need to repeat everything).
3. Ask me how I would like to proceed from the last message.`,
  fa: `این فایل سابقه کامل گفتگوی قبلی ما در یک اکانت دیگر ChatGPT است. لطفاً:
۱. کل متن گفتگو، تصمیم‌ها، کدها و نکات توافق‌شده را با دقت بخوان و در جریان کامل پروژه قرار بگیر.
۲. خیلی خلاصه در ۳ تا ۵ مورد تأیید کن که وضعیت فعلی کار را متوجه شدی (نیازی به تکرار کل گفتگو نیست).
۳. آماده ادامه کار از آخرین پیام باش و از من بپرس قدم بعدی چیست.`,
};

/**
 * Generates a ready-to-upload / ready-to-paste "Context Handoff" Markdown package
 * so the user can seamlessly resume any backed-up conversation in a new ChatGPT account.
 */
export function generateContextHandoff(
  bundle: ConversationBundle,
  options: HandoffOptions
): string {
  const { conversation, messages } = bundle;
  const fullThread = reconstructActiveThread(
    messages,
    options.activeLeafId ?? conversation.currentNodeId
  ).map((item) => item.node);

  const selectedNodes =
    options.maxMessages && options.maxMessages > 0 && fullThread.length > options.maxMessages
      ? fullThread.slice(-options.maxMessages)
      : fullThread;

  const trimmedCount = fullThread.length - selectedNodes.length;
  const lines: string[] = [];

  lines.push(HANDOFF_PREAMBLE[options.promptLocale]);
  if (options.customInstruction?.trim()) {
    lines.push('', options.customInstruction.trim());
  }

  lines.push('', '---', '');
  lines.push(`# Context Handoff: ${conversation.title}`);
  lines.push(`- **Original Conversation ID:** \`${conversation.id}\``);
  if (conversation.modelSlug) {
    lines.push(`- **Previous Model:** \`${conversation.modelSlug}\``);
  }
  lines.push(`- **Last Updated:** ${new Date(conversation.updatedAt).toISOString()}`);
  lines.push(`- **Messages Included:** ${selectedNodes.length} / ${fullThread.length}`);
  if (trimmedCount > 0) {
    lines.push(`- _Note: ${trimmedCount} earlier message(s) omitted to stay within context budget._`);
  }
  lines.push('', '---', '');

  for (let i = 0; i < selectedNodes.length; i++) {
    const node = selectedNodes[i];
    const speaker = node.role === 'user' ? 'User' : node.role === 'assistant' ? 'Assistant' : node.role;
    lines.push(`### [${i + 1}] ${speaker}`);
    lines.push(node.content.trim(), '');
  }

  return lines.join('\n').trimEnd() + '\n';
}
