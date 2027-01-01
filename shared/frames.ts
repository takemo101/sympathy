// フレームの境界の検査。形と上限は protocol.ts。

import { type Fields, isFields } from './json.ts';
import {
  ACTIVITIES,
  type Choice,
  CLI_PROJECT,
  type ClientFrame,
  type ErrorCode,
  type FileRef,
  type HistoryEntry,
  isAgentKind,
  isFileName,
  isName,
  isRotateDays,
  LIMITS,
  type Message,
  OWNER,
  type Peer,
  type ProjectInfo,
  type ProjectStatus,
  parseAddress,
  type ServerFrame,
  type WorkspaceRules,
} from './protocol.ts';

const ID = /^[A-Za-z0-9_-]{1,64}$/;
const VERSION = /^[0-9A-Za-z.+-]{1,32}$/;

function fields(text: string): Fields | null {
  if (text.length > LIMITS.frame) return null;
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  return isFields(value) ? value : null;
}

const isDescription = (v: unknown): v is string => typeof v === 'string' && v.length <= LIMITS.description;
const isId = (v: unknown): v is string => typeof v === 'string' && ID.test(v);

/** 添えるファイルの ID の並び */
function parseFileIds(v: unknown): string[] | null {
  if (!Array.isArray(v) || v.length > LIMITS.files) return null;
  const ids: string[] = [];
  for (const item of v as readonly unknown[]) {
    if (!isId(item)) return null;
    ids.push(item);
  }
  return ids;
}

function parseFileRefs(v: unknown): FileRef[] | null {
  if (!Array.isArray(v) || v.length > LIMITS.files) return null;
  const files: FileRef[] = [];
  for (const item of v as readonly unknown[]) {
    if (!isFields(item)) return null;
    const { id, name, size, type, version } = item;
    if (!isId(id) || !isFileName(name) || typeof size !== 'number' || typeof type !== 'string') return null;
    if (version !== undefined && !(typeof version === 'number' && Number.isInteger(version) && version > 0))
      return null;
    files.push({ id, name, size, type, ...(version === undefined ? {} : { version }) });
  }
  return files;
}

function parseProject(v: unknown): ProjectInfo | null {
  if (!isFields(v)) return null;
  const { name, agent, access, description } = v;
  if (!isName(name) || !isAgentKind(agent) || (access !== 'read' && access !== 'write')) return null;
  if (!isDescription(description)) return null;
  return { name, agent, access, description };
}

function parseStatus(v: unknown): ProjectStatus | null {
  if (!isFields(v)) return null;
  const { name, running, queued, since, error } = v;
  const activity = v.activity === null ? null : ACTIVITIES.find((a) => a === v.activity);
  if (activity === undefined) return null;
  if (!isName(name) || typeof running !== 'boolean') return null;
  if (typeof queued !== 'number' || !Number.isInteger(queued) || queued < 0) return null;
  if (since !== null && typeof since !== 'number') return null;
  if (error !== null && (typeof error !== 'string' || error.length > LIMITS.statusError)) return null;
  return { name, running, queued, since, error, activity };
}

const isChoice = (v: unknown): v is string => typeof v === 'string' && v.length <= LIMITS.choice;

function parseChoices(v: unknown): Choice[] | null {
  if (!Array.isArray(v) || v.length > LIMITS.choices) return null;
  const choices: Choice[] = [];
  for (const item of v as readonly unknown[]) {
    if (!isFields(item)) return null;
    const { value, name } = item;
    if (!isChoice(value) || value === '' || !isChoice(name)) return null;
    choices.push({ value, name });
  }
  return choices;
}

const isKeyHash = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{64}$/.test(v);

/** 常駐からのフレーム（ハブの境界）。形が違えば null。本文の大きさは、ハブが `too_large` で断る */
export function parseClientFrame(text: string): ClientFrame | null {
  const f = fields(text);
  if (f === null) return null;
  if (f.type === 'register') {
    if (!Array.isArray(f.projects) || f.projects.length > LIMITS.projects) return null;
    if (!Array.isArray(f.active) || f.active.length > LIMITS.active) return null;
    const projects: ProjectInfo[] = [];
    const names = new Set<string>();
    for (const item of f.projects as readonly unknown[]) {
      const project = parseProject(item);
      if (project === null || names.has(project.name)) return null;
      names.add(project.name);
      projects.push(project);
    }
    const active: string[] = [];
    for (const item of f.active as readonly unknown[]) {
      if (!isId(item)) return null;
      active.push(item);
    }
    const { version } = f;
    if (typeof version !== 'string' || !VERSION.test(version)) return null;
    return { type: 'register', version, projects, active };
  }
  if (f.type === 'status') {
    if (!Array.isArray(f.projects) || f.projects.length > LIMITS.projects) return null;
    const projects: ProjectStatus[] = [];
    for (const item of f.projects as readonly unknown[]) {
      const status = parseStatus(item);
      if (status === null) return null;
      projects.push(status);
    }
    return { type: 'status', projects };
  }
  if (f.type === 'options') {
    const { project, options } = f;
    if (!isName(project) || !isFields(options)) return null;
    const models = parseChoices(options.models);
    const efforts = parseChoices(options.efforts);
    return models === null || efforts === null ? null : { type: 'options', project, options: { models, efforts } };
  }
  if (f.type === 'send') {
    const { ref, from, to, body, cause } = f;
    if (!isId(ref) || typeof to !== 'string' || typeof body !== 'string') return null;
    if (typeof from !== 'string' || (from !== CLI_PROJECT && !isName(from))) return null;
    if (cause !== null && !isId(cause)) return null;
    const files = parseFileIds(f.files);
    const session = f.session ?? null;
    if (files === null || (session !== null && !isId(session))) return null;
    return { type: 'send', ref, from, to, body, cause, files, session, ...(f.later === true ? { later: true } : {}) };
  }
  if (f.type === 'peers') return isId(f.ref) ? { type: 'peers', ref: f.ref } : null;
  if (f.type === 'rotate') return isKeyHash(f.hash) ? { type: 'rotate', hash: f.hash } : null;
  if (f.type === 'start') return isId(f.id) ? { type: 'start', id: f.id } : null;
  if (f.type === 'done') {
    const { id, ok, body } = f;
    if (!isId(id) || typeof ok !== 'boolean' || typeof body !== 'string') return null;
    const files = parseFileIds(f.files);
    if (files === null) return null;
    return { type: 'done', id, ok, body, files };
  }
  return null;
}

function parseMessage(v: unknown): Message | null {
  if (!isFields(v)) return null;
  const { id, kind, from, to, replyTo, ok, body, hop, createdAt, session, person = null } = v;
  if (person !== null && (typeof person !== 'string' || person.length > LIMITS.description)) return null;
  if (!isId(id) || (kind !== 'request' && kind !== 'reply')) return null;
  if (!isParty(from) || !isParty(to)) return null;
  if (replyTo !== null && !isId(replyTo)) return null;
  if (typeof ok !== 'boolean' || typeof body !== 'string') return null;
  if (typeof hop !== 'number' || typeof createdAt !== 'number') return null;
  if (session !== null && !isId(session)) return null;
  const files = parseFileRefs(v.files);
  if (files === null) return null;
  return { id, kind, from, to, replyTo, ok, body, hop, createdAt, session, files, person };
}

function parseRecipients(v: unknown, max: number): string[] | null {
  if (!Array.isArray(v) || v.length > max) return null;
  const addresses: string[] = [];
  for (const item of v as readonly unknown[]) {
    if (typeof item !== 'string' || parseAddress(item) === null) return null;
    addresses.push(item);
  }
  return addresses;
}

/** 送り主・宛先になれるもの：端末の宛先か、持ち主 */
const isParty = (v: unknown): v is string => typeof v === 'string' && (v === OWNER || parseAddress(v) !== null);

function parseHistory(v: unknown): HistoryEntry[] | null {
  if (!Array.isArray(v) || v.length > LIMITS.historyItems) return null;
  const history: HistoryEntry[] = [];
  for (const item of v as readonly unknown[]) {
    if (!isFields(item)) return null;
    const { from, to, body } = item;
    if (!isParty(from) || !isParty(to) || typeof body !== 'string') return null;
    history.push({ from, to, body });
  }
  return history;
}

const isInstructions = (v: unknown): v is string => typeof v === 'string' && v.length <= LIMITS.instructions;

function parseRules(v: unknown): WorkspaceRules | null {
  if (!isFields(v)) return null;
  const { common, role, readOnly, attach, model, effort } = v;
  if (!isInstructions(common) || !isInstructions(role) || !isChoice(model) || !isChoice(effort)) return null;
  if (typeof readOnly !== 'boolean' || typeof attach !== 'boolean') return null;
  return { common, role, readOnly, attach, model, effort };
}

function parsePeer(v: unknown): Peer | null {
  if (!isFields(v)) return null;
  const { address, agent, access, description, online } = v;
  if (typeof address !== 'string' || parseAddress(address) === null || !isAgentKind(agent)) return null;
  if ((access !== 'read' && access !== 'write') || typeof online !== 'boolean') return null;
  if (!isDescription(description)) return null;
  return { address, agent, access, description, online };
}

/** ハブからのフレーム（常駐の境界）。形が違えば null */
export function parseServerFrame(text: string): ServerFrame | null {
  const f = fields(text);
  if (f === null) return null;
  if (f.type === 'welcome') {
    const { machine, rotateDays } = f;
    return isName(machine) && isRotateDays(rotateDays) ? { type: 'welcome', machine, rotateDays } : null;
  }
  if (f.type === 'policy') return isRotateDays(f.rotateDays) ? { type: 'policy', rotateDays: f.rotateDays } : null;
  if (f.type === 'deliver') {
    const message = parseMessage(f.message);
    const history = parseHistory(f.history);
    const also = parseRecipients(f.also, LIMITS.recipients - 1);
    const talk = f.talk === null ? null : parseRecipients(f.talk, LIMITS.talk);
    const rules = f.rules === null ? null : parseRules(f.rules);
    if (message === null || history === null || also === null || (talk === null && f.talk !== null)) return null;
    if (rules === null && f.rules !== null) return null;
    return { type: 'deliver', message, history, also, talk, rules };
  }
  if (f.type === 'sent') return isId(f.ref) && isId(f.id) ? { type: 'sent', ref: f.ref, id: f.id } : null;
  if (f.type === 'peers') {
    if (!isId(f.ref) || !Array.isArray(f.peers)) return null;
    const peers: Peer[] = [];
    for (const item of f.peers as readonly unknown[]) {
      const peer = parsePeer(item);
      if (peer === null) return null;
      peers.push(peer);
    }
    return { type: 'peers', ref: f.ref, peers };
  }
  if (f.type === 'done-ok') return isId(f.id) ? { type: 'done-ok', id: f.id } : null;
  if (f.type === 'rotated') return { type: 'rotated' };
  if (f.type === 'cancel') return isId(f.id) ? { type: 'cancel', id: f.id } : null;
  if (f.type === 'error') {
    const { ref, code, message } = f;
    if (ref !== null && !isId(ref)) return null;
    if (typeof code !== 'string' || typeof message !== 'string') return null;
    return { type: 'error', ref, code: code as ErrorCode, message };
  }
  return null;
}
