import nodemailer from 'nodemailer';
import type { ServerEnv } from './server-env';

/**
 * Outgoing account email (T1.03). SERVER-ONLY. Locally every message lands in the
 * Mailpit inbox (http://127.0.0.1:8025); nothing leaves the machine. A hosted mail
 * provider must use TLS: hosted, that is Brevo's HTTPS API (Railway blocks SMTP below Pro).
 *
 * Links in these emails are bearer secrets: they are never logged.
 */
export type AccountEmail = { to: string; subject: string; text: string; html: string };

export const BREVO_SEND_URL = 'https://api.brevo.com/v3/smtp/email';

/** "Name <a@b.c>" or "a@b.c" → Brevo's sender object. */
export function parseFrom(from: string): { name?: string; email: string } {
  const m = /^\s*(.*?)\s*<([^<>\s]+@[^<>\s]+)>\s*$/.exec(from);
  const name = m?.[1]?.replace(/^"|"$/g, '');
  const email = m?.[2];
  if (!email) return { email: from.trim() };
  return name ? { name, email } : { email };
}

/**
 * Brevo's own reason ("Key not found", "unrecognised IP address", "sender not valid"),
 * short, with email addresses and URLs blanked: never the recipient or a link.
 */
async function brevoReason(res: Response): Promise<string> {
  try {
    const body = (await res.json()) as { code?: unknown; message?: unknown };
    const text = [body.code, body.message]
      .filter((v): v is string => typeof v === 'string')
      .join(': ')
      .replace(/\S+@\S+/g, '<email>')
      .replace(/https?:\/\/\S+/g, '<url>')
      .slice(0, 200);
    return text ? ` (${text})` : '';
  } catch {
    return '';
  }
}

export function createBrevoMailer(apiKey: string, from: string, fetchImpl: typeof fetch = fetch) {
  const sender = parseFrom(from);
  return {
    async send(message: AccountEmail): Promise<void> {
      const res = await fetchImpl(BREVO_SEND_URL, {
        method: 'POST',
        headers: {
          'api-key': apiKey,
          'content-type': 'application/json',
          accept: 'application/json',
        },
        body: JSON.stringify({
          sender,
          to: [{ email: message.to }],
          subject: message.subject,
          htmlContent: message.html,
          textContent: message.text,
        }),
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) {
        throw new Error(`Brevo send failed: HTTP ${res.status}${await brevoReason(res)}`);
      }
    },
  };
}

export function createMailer(mail: ServerEnv['mail']) {
  if (mail.brevoApiKey) return createBrevoMailer(mail.brevoApiKey, mail.from);
  const transport = nodemailer.createTransport({
    host: mail.host,
    port: mail.port,
    secure: false,
    // Mailpit speaks plain SMTP on loopback; any non-local server must upgrade to TLS.
    ignoreTLS: mail.local,
    requireTLS: !mail.local,
    ...(mail.user && mail.password ? { auth: { user: mail.user, pass: mail.password } } : {}),
    connectionTimeout: 5_000,
    socketTimeout: 10_000,
  });
  return {
    async send(message: AccountEmail): Promise<void> {
      await transport.sendMail({ from: mail.from, ...message });
    },
  };
}

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

function layout(heading: string, intro: string, url: string, button: string, outro: string) {
  const safeUrl = escapeHtml(url);
  return `<!doctype html><html><body style="font-family:system-ui,sans-serif;line-height:1.5;color:#1d1d1f">
<h1 style="font-size:20px">${escapeHtml(heading)}</h1>
<p>${escapeHtml(intro)}</p>
<p><a href="${safeUrl}" style="display:inline-block;padding:10px 16px;background:#5b3fd6;color:#fff;border-radius:6px;text-decoration:none">${escapeHtml(button)}</a></p>
<p style="font-size:13px;color:#555">${escapeHtml(outro)}</p>
</body></html>`;
}

export function verificationEmail(name: string, url: string): Omit<AccountEmail, 'to'> {
  const intro = `Hi ${name}, confirm this email address to finish setting up your Dice & Daggers account.`;
  const outro = 'If you did not create an account, you can ignore this email.';
  return {
    subject: 'Confirm your Dice & Daggers email',
    text: `${intro}\n\n${url}\n\n${outro}\n`,
    html: layout('Confirm your email', intro, url, 'Confirm email', outro),
  };
}

export function passwordResetEmail(name: string, url: string): Omit<AccountEmail, 'to'> {
  const intro = `Hi ${name}, use the link below to choose a new password. It expires in 1 hour.`;
  const outro =
    'If you did not ask for a password reset, you can ignore this email; your password stays the same.';
  return {
    subject: 'Reset your Dice & Daggers password',
    text: `${intro}\n\n${url}\n\n${outro}\n`,
    html: layout('Reset your password', intro, url, 'Choose a new password', outro),
  };
}
