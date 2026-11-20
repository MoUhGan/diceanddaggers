import nodemailer from 'nodemailer';
import type { ServerEnv } from './server-env';

/**
 * Outgoing account email (T1.03). SERVER-ONLY. Locally every message lands in the
 * Mailpit inbox (http://127.0.0.1:8025); nothing leaves the machine. A hosted mail
 * provider is chosen at Gate C and must use TLS.
 *
 * Links in these emails are bearer secrets: they are never logged.
 */
export type AccountEmail = { to: string; subject: string; text: string; html: string };

export function createMailer(mail: ServerEnv['mail']) {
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
