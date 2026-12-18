import { z } from 'zod';
export const entry = z
  .object({
    name: z
      .string()
      .min(1)
      .max(96)
      .refine((s) => s.trim() && !/\p{Cc}/u.test(s)),
    port: z
      .number()
      .int()
      .min(1024)
      .max(65535)
      .refine((p) => p !== 18643 && p !== 18644),
  })
  .strict();
export const mode = z.enum(['global', 'smart', 'system']);
export type Mode = z.infer<typeof mode>;
export const choice = z
  .object({
    mode,
    entry: entry.nullable(),
    enabled: z.boolean(),
    port: entry.shape.port.nullable(),
  })
  .strict()
  .refine((r) => !r.enabled || r.mode === 'system' || !!r.entry);
export type Choice = z.infer<typeof choice>;
export const endpoint = entry.extend({ smartPort: entry.shape.port.nullable() });
export type Endpoint = z.infer<typeof endpoint>;
export const catalog = z
  .object({
    version: z.literal(2),
    ready: z.boolean(),
    systemPort: entry.shape.port.nullable(),
    entries: z.array(endpoint).max(32),
  })
  .strict()
  .refine((r) => {
    if (!r.ready) return !r.entries.length && r.systemPort === null;
    const ports = r.entries.flatMap((e) =>
      e.smartPort === null ? [e.port] : [e.port, e.smartPort],
    );
    if (r.systemPort === null) return false;
    ports.push(r.systemPort);
    return new Set(ports).size === ports.length;
  });
export type Catalog = z.infer<typeof catalog>;
export type Entry = z.infer<typeof entry>;
export const same = (a: Entry, b: Entry) => a.port === b.port && a.name === b.name;
export const bypassList = [
  '<local>',
  'localhost',
  '*.localhost',
  '*.local',
  '*.lan',
  'home.arpa',
  '*.home.arpa',
  '*.internal',
  '0.0.0.0/8',
  '10.0.0.0/8',
  '100.64.0.0/10',
  '127.0.0.0/8',
  '169.254.0.0/16',
  '172.16.0.0/12',
  '192.168.0.0/16',
  '224.0.0.0/3',
  '[::1]',
  'fc00::/7',
  'fe80::/10',
  'ff00::/8',
];
