/** Read test emails from the local Mailpit inbox (http://127.0.0.1:8025). */
const MAILPIT = 'http://127.0.0.1:8025';

export async function latestLinkFor(
  to: string,
  subject: string,
  timeoutMs = 10_000,
): Promise<string> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const r = await fetch(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:"${to}"`)}`);
    const { messages } = (await r.json()) as { messages: { ID: string; Subject: string }[] };
    const hit = messages.find((m) => m.Subject === subject);
    if (hit) {
      const m = (await (await fetch(`${MAILPIT}/api/v1/message/${hit.ID}`)).json()) as {
        Text: string;
      };
      const link = /https?:\/\/\S+/.exec(m.Text)?.[0];
      if (!link) throw new Error('email has no link');
      return link;
    }
    await new Promise((res) => setTimeout(res, 200));
  }
  throw new Error(`no "${subject}" email for ${to}`);
}
