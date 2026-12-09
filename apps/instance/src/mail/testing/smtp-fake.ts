// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * An in-process SMTP server for the mailer's tests (#3734), and the
 * self-signed certificates it presents.
 *
 * Test support, never shipped: nothing under `src/` but a test imports it.
 *
 * ⚠️ **The certificate and its key are made at run time**, by
 * {@link selfSignedCertificate}, and never written to the repository: a
 * committed key is `REL001`'s to refuse, whatever it is for. The key never
 * leaves this process's memory.
 *
 * It speaks as much SMTP as the mailer uses (RFC 5321, RFC 3207 STARTTLS,
 * RFC 4954 `AUTH PLAIN`), and records what reached it: every TCP connection
 * it accepted, and each message's envelope and DATA bytes.
 */

import { generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import { createServer as createTcpServer, type Server, type Socket } from 'node:net';
import { createServer as createTlsServer, TLSSocket } from 'node:tls';

/** A certificate and its key, PEM, made for this process alone. */
export interface TestCertificate {
  readonly cert: string;
  readonly key: string;
}

function derLength(length: number): Buffer {
  if (length < 0x80) return Buffer.from([length]);
  const bytes: number[] = [];
  for (let rest = length; rest > 0; rest >>= 8) bytes.unshift(rest & 0xff);
  return Buffer.from([0x80 | bytes.length, ...bytes]);
}

function der(tag: number, ...parts: Buffer[]): Buffer {
  const body = Buffer.concat(parts);
  return Buffer.concat([Buffer.from([tag]), derLength(body.length), body]);
}

function objectId(dotted: string): Buffer {
  const [first = 0, second = 0, ...rest] = dotted.split('.').map(Number);
  const bytes = [first * 40 + second];
  for (const arc of rest) {
    const groups: number[] = [];
    for (let value = arc; ; value = Math.floor(value / 128)) {
      groups.unshift(value % 128);
      if (value < 128) break;
    }
    bytes.push(...groups.map((group, i) => (i < groups.length - 1 ? group | 0x80 : group)));
  }
  return der(0x06, Buffer.from(bytes));
}

const sequence = (...parts: Buffer[]) => der(0x30, ...parts);

function utcTime(at: Date): Buffer {
  const two = (n: number) => String(n).padStart(2, '0');
  const text = `${two(at.getUTCFullYear() % 100)}${two(at.getUTCMonth() + 1)}${two(at.getUTCDate())}${two(at.getUTCHours())}${two(at.getUTCMinutes())}${two(at.getUTCSeconds())}Z`;
  return der(0x17, Buffer.from(text, 'ascii'));
}

function commonName(name: string): Buffer {
  return sequence(der(0x31, sequence(objectId('2.5.4.3'), der(0x0c, Buffer.from(name, 'utf8')))));
}

const ECDSA_WITH_SHA256 = '1.2.840.10045.4.3.2';

/**
 * A self-signed P-256 certificate for `localhost` and `127.0.0.1`, valid from
 * an hour ago for a day, and its key. Each call makes a new key, so two calls
 * give two certificates that do not vouch for each other: a client that
 * trusts one refuses the other. `loopback: false` leaves `127.0.0.1` out, so
 * the certificate is for `name` alone and a client connecting to the
 * loopback address meets a certificate issued for another name.
 */
export function selfSignedCertificate(
  name = 'localhost',
  { loopback = true }: { readonly loopback?: boolean } = {},
): TestCertificate {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const now = Date.now();
  const subjectAltName = sequence(
    der(0x82, Buffer.from(name, 'ascii')),
    ...(loopback ? [der(0x87, Buffer.from([127, 0, 0, 1]))] : []),
  );
  const extensions = sequence(
    sequence(
      objectId('2.5.29.19'),
      der(0x01, Buffer.from([0xff])),
      der(0x04, sequence(der(0x01, Buffer.from([0xff])))),
    ),
    sequence(objectId('2.5.29.17'), der(0x04, subjectAltName)),
  );
  const serial = randomBytes(8);
  // Positive and with no leading zero byte: DER's INTEGER is minimal, and
  // OpenSSL refuses one padded with a zero it did not need.
  serial[0] = ((serial[0] ?? 0) & 0x7f) | 0x01;
  const tbs = sequence(
    der(0xa0, der(0x02, Buffer.from([2]))),
    der(0x02, serial),
    sequence(objectId(ECDSA_WITH_SHA256)),
    commonName(name),
    sequence(utcTime(new Date(now - 3_600_000)), utcTime(new Date(now + 86_400_000))),
    commonName(name),
    publicKey.export({ type: 'spki', format: 'der' }),
    der(0xa3, extensions),
  );
  const signature = sign('sha256', tbs, privateKey);
  const certificate = sequence(
    tbs,
    sequence(objectId(ECDSA_WITH_SHA256)),
    der(0x03, Buffer.from([0]), signature),
  );
  const body = certificate.toString('base64').replace(/(.{64})/g, '$1\n');
  return {
    cert: `-----BEGIN CERTIFICATE-----\n${body.trimEnd()}\n-----END CERTIFICATE-----\n`,
    key: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
  };
}

/** One message as it reached the server. */
export interface ReceivedMessage {
  readonly from: string;
  readonly to: readonly string[];
  /** The DATA section, dot-unstuffed, without its terminating `.` line. */
  readonly data: Buffer;
  /** Whether the session was encrypted when DATA was sent. */
  readonly encrypted: boolean;
  /** The `AUTH PLAIN` credentials given, decoded. */
  readonly auth: { readonly user: string; readonly pass: string } | undefined;
}

export interface SmtpFakeOptions {
  /**
   * `implicit`: TLS from the first byte. `starttls`: plain, offering STARTTLS.
   * `plaintext`: plain, offering no TLS at all — the server a mailer must refuse.
   */
  readonly tls: 'implicit' | 'starttls' | 'plaintext';
  /** The certificate presented: a fresh one unless the test hands its own. */
  readonly certificate?: TestCertificate;
  /** Answer `550` at this step instead of accepting. */
  readonly reject?: 'rcpt' | 'data';
  /** Accept the connection and never say anything: a mailer's timeouts. */
  readonly silent?: boolean;
  /**
   * `false`: advertise no AUTH in EHLO and refuse an AUTH command with `503`,
   * as a receiving MX server does (#3906). Default `true`.
   */
  readonly offersAuth?: boolean;
}

export interface SmtpFake {
  readonly port: number;
  /** The certificate the server presents: the one a test's client trusts. */
  readonly certificate: TestCertificate;
  /** Every TCP connection accepted, whether or not it got as far as a message. */
  connections(): number;
  /** Every command's verb the server was sent (`EHLO`, `AUTH`, `MAIL` …), in order. */
  readonly commands: string[];
  /** The name each EHLO or HELO gave, in order. */
  readonly greetedAs: string[];
  readonly messages: ReceivedMessage[];
  /** From now on, answer `550` at this step — or, `undefined`, accept again. */
  rejectAt(step: 'rcpt' | 'data' | undefined): void;
  close(): Promise<void>;
}

/** Starts the fake on a loopback port the operating system chose. */
export async function startSmtpFake(options: SmtpFakeOptions): Promise<SmtpFake> {
  const certificate = options.certificate ?? selfSignedCertificate();
  const messages: ReceivedMessage[] = [];
  const commands: string[] = [];
  const greetedAs: string[] = [];
  const sockets = new Set<Socket>();
  let connections = 0;
  let reject = options.reject;

  const converse = (initial: Socket, encryptedFromStart: boolean): void => {
    let socket: Socket = initial;
    let encrypted = encryptedFromStart;
    let buffer = Buffer.alloc(0);
    let inData = false;
    let from = '';
    let to: string[] = [];
    let auth: ReceivedMessage['auth'];
    const reply = (text: string) => {
      socket.write(`${text}\r\n`);
    };
    const ehlo = () => {
      const lines = ['250-smtp.example.org', '250-8BITMIME'];
      if (options.offersAuth !== false) lines.push('250-AUTH PLAIN');
      if (options.tls === 'starttls' && !encrypted) lines.push('250-STARTTLS');
      lines.push('250 SMTPUTF8');
      reply(lines.join('\r\n'));
    };
    const command = (line: string): void => {
      const verb = line.split(' ')[0]?.toUpperCase() ?? '';
      commands.push(verb);
      if (verb === 'EHLO' || verb === 'HELO') {
        greetedAs.push(line.slice(verb.length).trim());
        return ehlo();
      }
      if (verb === 'STARTTLS' && options.tls === 'starttls' && !encrypted) {
        reply('220 go ahead');
        socket.removeAllListeners('data');
        const upgraded = new TLSSocket(socket, {
          isServer: true,
          key: certificate.key,
          cert: certificate.cert,
        });
        upgraded.on('error', () => undefined);
        sockets.add(upgraded);
        socket = upgraded;
        encrypted = true;
        buffer = Buffer.alloc(0);
        upgraded.on('data', receive);
        return;
      }
      // A server that does not offer it says so, as a real one does.
      if (verb === 'STARTTLS') return reply('502 not offered');
      if (verb === 'AUTH' && options.offersAuth === false)
        return reply('503 5.5.1 AUTH not available');
      if (verb === 'AUTH') {
        const given = line.split(' ')[2];
        if (given !== undefined) {
          const [, user = '', pass = ''] = Buffer.from(given, 'base64')
            .toString('utf8')
            .split('\0');
          auth = { user, pass };
        }
        return reply('235 accepted');
      }
      if (verb === 'MAIL') {
        from = /<([^>]*)>/.exec(line)?.[1] ?? '';
        to = [];
        return reply('250 ok');
      }
      if (verb === 'RCPT') {
        if (reject === 'rcpt') return reply('550 no such mailbox');
        to.push(/<([^>]*)>/.exec(line)?.[1] ?? '');
        return reply('250 ok');
      }
      if (verb === 'DATA') {
        inData = true;
        return reply('354 go on');
      }
      if (verb === 'QUIT') {
        reply('221 bye');
        socket.end();
        return;
      }
      reply('250 ok');
    };
    const receive = (chunk: Buffer): void => {
      buffer = Buffer.concat([buffer, chunk]);
      for (;;) {
        if (inData) {
          const end = buffer.indexOf('\r\n.\r\n');
          if (end === -1) return;
          const raw = buffer.subarray(0, end + 2).toString('latin1');
          buffer = buffer.subarray(end + 5);
          inData = false;
          const unstuffed = raw.replace(/^\.\./gm, '.');
          if (reject === 'data') {
            reply('550 refused');
            continue;
          }
          messages.push({ from, to, data: Buffer.from(unstuffed, 'latin1'), encrypted, auth });
          reply('250 queued');
          continue;
        }
        const end = buffer.indexOf('\r\n');
        if (end === -1) return;
        const line = buffer.subarray(0, end).toString('utf8');
        buffer = buffer.subarray(end + 2);
        command(line);
        // STARTTLS replaced the socket: what is left was read in the clear and is dropped.
        if (socket !== initial && buffer.length === 0) return;
      }
    };
    socket.on('data', receive);
    socket.on('error', () => undefined);
    if (!options.silent) reply('220 smtp.example.org ESMTP');
  };

  const accept = (socket: Socket, encrypted: boolean) => {
    connections += 1;
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    converse(socket, encrypted);
  };

  const server: Server =
    options.tls === 'implicit'
      ? createTlsServer({ key: certificate.key, cert: certificate.cert }, (socket) => {
          accept(socket, true);
        })
      : createTcpServer((socket) => {
          accept(socket, false);
        });
  // A client that refuses the certificate drops the handshake: not the fake's error.
  server.on('tlsClientError', () => undefined);
  await new Promise<void>((resolve, fail) => {
    server.once('error', fail);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  const port = typeof address === 'object' && address !== null ? address.port : 0;
  return {
    port,
    certificate,
    connections: () => connections,
    commands,
    greetedAs,
    messages,
    rejectAt: (step) => {
      reject = step;
    },
    close: () =>
      new Promise<void>((resolve) => {
        for (const socket of sockets) socket.destroy();
        server.close(() => {
          resolve();
        });
      }),
  };
}
