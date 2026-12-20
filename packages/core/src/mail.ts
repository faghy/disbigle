import nodemailer from 'nodemailer';

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
  /** Extra headers, such as List-Unsubscribe for the notification emails. */
  headers?: Record<string, string>;
}

/** Sends an email. Implementations: SMTP in production, a logger in development and tests. */
export interface Mailer {
  send(message: MailMessage): Promise<void>;
}

/** Keeps messages in memory (tests) and optionally prints them (development). */
export class MemoryMailer implements Mailer {
  readonly sent: MailMessage[] = [];
  constructor(private readonly print = false) {}
  async send(message: MailMessage): Promise<void> {
    this.sent.push(message);
    if (this.print) console.log(`mail to ${message.to}: ${message.subject}\n${message.text}\n`);
  }
}

/** Sends through SMTP_URL (the API server and the worker both use it). */
export class SmtpMailer implements Mailer {
  private readonly transport: ReturnType<typeof nodemailer.createTransport>;

  constructor(
    url: string,
    private readonly from: string,
  ) {
    this.transport = nodemailer.createTransport(url);
  }

  async send(message: MailMessage): Promise<void> {
    await this.transport.sendMail({ from: this.from, ...message });
  }
}
