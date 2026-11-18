import { hasGrant, type ChatMessage, type ChatSendCommand } from '@vtt/shared';
import type { Queryable } from '../security/campaign-access.js';
import type { CommandSpec } from './command-pipeline.js';

/**
 * `chat.send` → `chat.message` — MVP-2. Everyone in the campaign may post, except spectators
 * without `spectator.chat_public`. A whisper goes to one ACTIVE member and is readable only by
 * its sender and recipient (the DM included only when they are one of them).
 */

export const canSeeMessage = (
  viewerProfileId: string,
  m: { fromProfileId: string; toProfileId: string | null },
) =>
  m.toProfileId === null ||
  m.fromProfileId === viewerProfileId ||
  m.toProfileId === viewerProfileId;

type Row = {
  id: string;
  sender_profile_id: string;
  sender_name: string;
  recipient_profile_id: string | null;
  recipient_name: string | null;
  body: string;
  created_at: Date;
  sender_character: string | null;
  recipient_character: string | null;
};

const toMessage = (r: Row): ChatMessage => ({
  id: r.id,
  from: {
    profileId: r.sender_profile_id,
    displayName: r.sender_name,
    characterName: r.sender_character,
  },
  to:
    r.recipient_profile_id && r.recipient_name !== null
      ? {
          profileId: r.recipient_profile_id,
          displayName: r.recipient_name,
          characterName: r.recipient_character,
        }
      : null,
  body: r.body,
  createdAt: r.created_at.toISOString(),
});

// The character each person currently plays in this campaign (their chosen one), if any.
const SELECT = `SELECT m.id, m.sender_profile_id, s.display_name AS sender_name,
       m.recipient_profile_id, r.display_name AS recipient_name, m.body, m.created_at,
       sa.name AS sender_character, ra.name AS recipient_character
  FROM chat_messages m
  JOIN profiles s ON s.id = m.sender_profile_id
  LEFT JOIN profiles r ON r.id = m.recipient_profile_id
  LEFT JOIN campaign_members sm ON sm.campaign_id = m.campaign_id AND sm.profile_id = m.sender_profile_id
  LEFT JOIN actors sa ON sa.id = sm.selected_actor_id AND sa.creation_status <> 'retired'
  LEFT JOIN campaign_members rm ON rm.campaign_id = m.campaign_id AND rm.profile_id = m.recipient_profile_id
  LEFT JOIN actors ra ON ra.id = rm.selected_actor_id AND ra.creation_status <> 'retired'`;

/** Newest first; the SQL filter is the same rule as `canSeeMessage`. */
export async function listMessages(
  db: Queryable,
  campaignId: string,
  viewerProfileId: string,
  limit = 100,
): Promise<ChatMessage[]> {
  const r = await db.query<Row>(
    `${SELECT}
      WHERE m.campaign_id = $1
        AND (m.recipient_profile_id IS NULL OR m.sender_profile_id = $2 OR m.recipient_profile_id = $2)
      ORDER BY m.created_at DESC, m.id DESC LIMIT $3`,
    [campaignId, viewerProfileId, limit],
  );
  return r.rows.map(toMessage);
}

export const chatSend: CommandSpec<ChatSendCommand, ChatMessage> = {
  type: 'chat.send',
  eventType: 'chat.message',
  allowed: (a) =>
    a.role !== 'spectator' || hasGrant(a.permissions, a.role, 'spectator.chat_public'),
  denied: {
    message: 'Spectators cannot post in this campaign’s chat.',
    targetType: 'campaign',
    targetId: (cmd) => cmd.campaignId,
  },
  async execute({ tx, cmd, access }) {
    const to = cmd.payload.toProfileId?.toLowerCase() ?? null;
    if (to !== null) {
      if (to === access.profileId) {
        return { reject: 'VALIDATION_FAILED', message: 'You cannot whisper to yourself.' };
      }
      const member = await tx.query(
        `SELECT 1 FROM campaign_members WHERE campaign_id = $1 AND profile_id = $2 AND is_active`,
        [cmd.campaignId, to],
      );
      if (!member.rowCount) {
        return { reject: 'NOT_FOUND', message: 'That person is not in this campaign.' };
      }
    }
    const id = (
      await tx.query<{ id: string }>(
        `INSERT INTO chat_messages (campaign_id, sender_profile_id, recipient_profile_id, body)
         VALUES ($1, $2, $3, $4) RETURNING id`,
        [cmd.campaignId, access.profileId, to, cmd.payload.body],
      )
    ).rows[0]?.id;
    const row = (await tx.query<Row>(`${SELECT} WHERE m.id = $1`, [id])).rows[0];
    if (!row) throw new Error('message not readable');
    // The stored event never holds the text: only the id.
    return {
      event: { sceneId: null, audience: to ? 'custom' : 'party', payload: { messageId: row.id } },
      data: toMessage(row),
    };
  },
};
