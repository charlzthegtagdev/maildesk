import { connect } from "cloudflare:sockets";
import { buildMime, prepareData, type OutgoingMail } from "./mime";

/**
 * SMTP submission over Cloudflare Workers TCP sockets.
 *
 * Cloudflare blocks outbound port 25, so mail is handed to the user's provider
 * on a submission port: 465/2465 (implicit TLS) or 587/2525/2587 (STARTTLS).
 */

export type SmtpSecurity = "tls" | "starttls" | "none";

export interface SmtpConfig {
  host: string;
  port: number;
  username: string;
  password: string;
  fromEmail: string;
  fromName?: string | null;
}

const TIMEOUT_MS = 20_000;

export function securityForPort(port: number): SmtpSecurity {
  if (port === 465 || port === 2465) return "tls";
  if (port === 587 || port === 2525 || port === 2587) return "starttls";
  return "none";
}

export function validateSmtpPort(port: number): string | null {
  if (port === 25) return "Port 25 is blocked for outbound connections on Cloudflare Workers. Use 465 (TLS) or 587 (STARTTLS).";
  if (![465, 587, 2465, 2525, 2587].includes(port)) {
    return "Use port 465 (implicit TLS) or 587 (STARTTLS). Some providers also accept 2465, 2525 or 2587.";
  }
  return null;
}

interface SmtpReply {
  code: number;
  lines: string[];
}

type SocketLike = ReturnType<typeof connect>;

class SmtpConnection {
  private socket: SocketLike;
  private writer: WritableStreamDefaultWriter<Uint8Array>;
  private reader: ReadableStreamDefaultReader<Uint8Array>;
  private buffer = "";
  private decoder = new TextDecoder();
  private encoder = new TextEncoder();
  private host: string;
  capabilities: string[] = [];

  private constructor(socket: SocketLike, host: string) {
    this.socket = socket;
    this.host = host;
    this.writer = socket.writable.getWriter();
    this.reader = socket.readable.getReader();
  }

  static async open(config: { host: string; port: number; secureType: SmtpSecurity }): Promise<SmtpConnection> {
    const options: { secureTransport: "on" | "starttls" | "off"; allowHalfOpen: boolean } = {
      secureTransport: config.secureType === "starttls" ? "starttls" : config.secureType === "tls" ? "on" : "off",
      allowHalfOpen: false,
    };
    const socket = connect({ hostname: config.host, port: config.port }, options);
    await socket.opened;
    return new SmtpConnection(socket, config.host);
  }

  private async fill(): Promise<void> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => reject(new Error(`Timed out waiting for ${this.host} after ${TIMEOUT_MS / 1000}s`)),
        TIMEOUT_MS,
      );
    });
    try {
      const { value, done } = await Promise.race([this.reader.read(), timeout]);
      if (done) throw new Error(`${this.host} closed the SMTP connection`);
      if (value) this.buffer += this.decoder.decode(value, { stream: true });
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  private async nextLine(): Promise<string> {
    while (!this.buffer.includes("\r\n")) await this.fill();
    const index = this.buffer.indexOf("\r\n");
    const line = this.buffer.slice(0, index);
    this.buffer = this.buffer.slice(index + 2);
    return line;
  }

  async readReply(): Promise<SmtpReply> {
    const lines: string[] = [];
    let code = 0;
    for (;;) {
      const line = await this.nextLine();
      lines.push(line);
      code = Number.parseInt(line.slice(0, 3), 10);
      const continued = line.length > 3 && line[3] === "-";
      if (!continued) break;
    }
    if (!Number.isFinite(code)) throw new Error(`Unexpected SMTP reply: ${lines.join(" ")}`);
    return { code, lines };
  }

  async writeLine(line: string): Promise<void> {
    await this.writer.write(this.encoder.encode(`${line}\r\n`));
  }

  async writeRaw(text: string): Promise<void> {
    await this.writer.write(this.encoder.encode(text));
  }

  async command(line: string, expect: number[]): Promise<SmtpReply> {
    await this.writeLine(line);
    const reply = await this.readReply();
    if (!expect.includes(reply.code)) {
      throw new Error(`${this.host} rejected "${line.split(" ")[0]}": ${reply.lines.join(" ")}`);
    }
    return reply;
  }

  async startTls(): Promise<void> {
    this.socket = this.socket.startTls();
    this.reader = this.socket.readable.getReader();
    this.writer = this.socket.writable.getWriter();
    this.buffer = "";
    this.decoder = new TextDecoder();
  }

  async helo(fromEmail: string): Promise<void> {
    const domain = fromEmail.split("@")[1] || "localhost";
    const reply = await this.command(`EHLO mail.${domain}`, [250]);
    this.capabilities = reply.lines;
  }

  async authenticate(username: string, password: string): Promise<void> {
    const authLine = this.capabilities.find((line) => /AUTH/i.test(line)) ?? "";
    const supportsPlain = /PLAIN/i.test(authLine);

    if (supportsPlain || !authLine) {
      const payload = btoa(`\0${username}\0${password}`);
      try {
        await this.command(`AUTH PLAIN ${payload}`, [235]);
        return;
      } catch (error) {
        // Fall back to LOGIN for servers that advertise PLAIN but only implement LOGIN.
        if (!/AUTH/i.test(authLine)) throw error;
      }
    }

    await this.command("AUTH LOGIN", [334]);
    await this.command(btoa(username), [334]);
    await this.command(btoa(password), [235]);
  }

  async quit(): Promise<void> {
    try {
      await this.writeLine("QUIT");
      await this.writer.close();
    } catch {
      // ignore
    }
    try {
      this.socket.close();
    } catch {
      // ignore
    }
  }

  close(): void {
    try {
      this.reader.releaseLock();
    } catch {
      // ignore
    }
    try {
      this.socket.close();
    } catch {
      // ignore
    }
  }
}

export interface SendResult {
  ok: boolean;
  response: string;
  messageId: string;
  bytes: number;
}

export async function sendMail(config: SmtpConfig, mail: Omit<OutgoingMail, "fromEmail" | "fromName">): Promise<SendResult> {
  const secureType = securityForPort(config.port);
  const { raw, messageId } = buildMime({
    ...mail,
    fromEmail: config.fromEmail,
    fromName: config.fromName,
  });

  const connection = await SmtpConnection.open({ host: config.host, port: config.port, secureType });
  try {
    const greeting = await connection.readReply();
    if (greeting.code !== 220) {
      throw new Error(`${config.host} refused the connection: ${greeting.lines.join(" ")}`);
    }

    await connection.helo(config.fromEmail);

    if (secureType === "starttls") {
      await connection.command("STARTTLS", [220]);
      await connection.startTls();
      await connection.helo(config.fromEmail);
    }

    if (config.username) await connection.authenticate(config.username, config.password);

    await connection.command(`MAIL FROM:<${config.fromEmail}>`, [250]);
    const recipients = [...(mail.to ?? []), ...(mail.cc ?? []), ...(mail.bcc ?? [])];
    if (!recipients.length) throw new Error("Add at least one recipient");
    for (const recipient of recipients) {
      await connection.command(`RCPT TO:<${recipient}>`, [250, 251]);
    }

    await connection.command("DATA", [354]);
    await connection.writeRaw(`${prepareData(raw)}\r\n.\r\n`);
    const accepted = await connection.readReply();
    if (accepted.code !== 250) {
      throw new Error(`${config.host} rejected the message: ${accepted.lines.join(" ")}`);
    }

    await connection.quit();
    return {
      ok: true,
      response: accepted.lines.join(" "),
      messageId,
      bytes: raw.length,
    };
  } catch (error) {
    connection.close();
    throw error instanceof Error ? error : new Error(String(error));
  }
}

export async function testSmtp(config: SmtpConfig): Promise<{ ok: boolean; capabilities: string[] }> {
  const secureType = securityForPort(config.port);
  const connection = await SmtpConnection.open({ host: config.host, port: config.port, secureType });
  try {
    const greeting = await connection.readReply();
    if (greeting.code !== 220) {
      throw new Error(`${config.host} refused the connection: ${greeting.lines.join(" ")}`);
    }
    await connection.helo(config.fromEmail);
    if (secureType === "starttls") {
      await connection.command("STARTTLS", [220]);
      await connection.startTls();
      await connection.helo(config.fromEmail);
    }
    if (config.username) await connection.authenticate(config.username, config.password);
    await connection.quit();
    return { ok: true, capabilities: connection.capabilities };
  } catch (error) {
    connection.close();
    throw error instanceof Error ? error : new Error(String(error));
  }
}
