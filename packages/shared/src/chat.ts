import { z } from 'zod';

/** Campaign chat and whispers — MVP-2. */

export const CHAT_BODY_MAX = 2000;

export const ChatSendCommand = z
  .object({
    protocolVersion: z.literal(1),
    commandId: z.uuid(),
    campaignId: z.uuid(),
    payload: z
      .object({
        body: z.string().trim().min(1).max(CHAT_BODY_MAX),
        /** null = everyone; a profile id = a whisper to that member only. */
        toProfileId: z.uuid().nullable().default(null),
      })
      .strict(),
  })
  .strict();
export type ChatSendCommand = z.infer<typeof ChatSendCommand>;

const Person = z
  .object({
    profileId: z.uuid(),
    displayName: z.string(),
    /** The character they play in this campaign (owner request 2026-11-18), or null. */
    characterName: z.string().nullable(),
  })
  .strict();

export const ChatMessage = z
  .object({
    id: z.uuid(),
    from: Person,
    /** null = sent to everyone. */
    to: Person.nullable(),
    body: z.string(),
    createdAt: z.string(),
  })
  .strict();
export type ChatMessage = z.infer<typeof ChatMessage>;

export const ChatMessageEvent = z
  .object({ protocolVersion: z.literal(1), campaignId: z.uuid(), message: ChatMessage })
  .strict();
export type ChatMessageEvent = z.infer<typeof ChatMessageEvent>;
export const CHAT_EVENTS = { message: 'chat.message' } as const;

/** `GET /api/campaigns/:campaignId/chat` — newest first, only messages the caller may read. */
export const ChatListResponse = z
  .object({ data: z.array(ChatMessage), meta: z.object({ requestId: z.string() }).strict() })
  .strict();
export type ChatListResponse = z.infer<typeof ChatListResponse>;
