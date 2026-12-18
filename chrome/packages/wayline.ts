import { z } from 'zod';

const digest = z.string().regex(/^[a-f0-9]{64}$/);
const utf8 = new TextEncoder();
const label = (limit: number) =>
  z.string().refine((s) => !!s.trim() && !/\p{Cc}/u.test(s) && utf8.encode(s).length <= limit);
const node = z.object({ id: digest, name: label(512), source: label(128) }).strict();
export type NodeInfo = z.infer<typeof node>;
export const mode = z.enum(['global', 'smart', 'system']);
export type Mode = z.infer<typeof mode>;
export const modeNames = { global: '全局代理', smart: '智能分流', system: '跟随系统' } as const;
const port = z
  .number()
  .int()
  .min(1024)
  .max(65535)
  .refine((n) => n !== 18643 && n !== 18644);
export const nodePage = z
  .object({
    version: z.literal(3),
    ready: z.boolean(),
    revision: z.union([digest, z.literal('')]),
    more: z.boolean(),
    nodes: z.array(node).max(128),
  })
  .strict()
  .refine((r) =>
    r.ready
      ? !!r.revision && (!r.more || r.nodes.length === 128)
      : !r.revision && !r.nodes.length && !r.more,
  );
export const lease = z
  .object({
    version: z.literal(3),
    ready: z.boolean(),
    port: port.nullable(),
  })
  .strict()
  .refine((r) => r.ready === (r.port !== null));

const selection = z
  .object({
    mode,
    id: z.union([digest, z.literal('')]),
  })
  .strict()
  .refine((s) => (s.mode === 'system') === (s.id === ''));
export const request = z.discriminatedUnion('action', [
  z.object({ action: z.literal('read') }).strict(),
  z.object({ action: z.literal('mode'), value: mode }).strict(),
  z.object({ action: z.literal('bind'), value: selection }).strict(),
  z.object({ action: z.literal('release') }).strict(),
]);
export type Request = z.infer<typeof request>;

export const profile = z
  .object({
    mode,
    binding: z
      .object({
        mode,
        node: node.nullable(),
        port: port.nullable(),
      })
      .strict()
      .refine((b) => (b.mode === 'system') === (b.node === null))
      .nullable(),
    releasing: z.boolean(),
  })
  .strict()
  .refine((p) => !p.releasing || p.binding === null);
export type Profile = z.infer<typeof profile>;
export type Binding = NonNullable<Profile['binding']>;
export type Directory = { ready: boolean; revision: string; nodes: NodeInfo[] };
export type View = Directory & {
  version: 3;
  mode: Mode;
  enabled: boolean;
  activeMode: Mode | null;
  current: NodeInfo | null;
  port: number | null;
  active: boolean;
  blocked: boolean;
  editable: boolean;
  issue: string;
};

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
