/**
 * The `/status` report: what this conversation is pointed at and what its
 * agent is doing, assembled by the bridge from channel state alone — no agent
 * is created to answer it, because "what would my next message do" must be
 * answerable before a first message exists.
 * @module dsh-lark-channel/status
 */

import { statusCard } from './cards.ts'
import { marked } from './clicks.ts'
import type { HostContextPressure, HostSession, HostSessionProjections, HostTokenUsage } from './host.ts'
import type { PresetOption } from './permission.ts'
import type { ConversationSubject } from './session.ts'

/** What one session's meters report, in the shape the status card takes. */
export interface SessionMeters {
  readonly context?: { readonly used: number; readonly window?: number | undefined } | undefined
  readonly usage?: {
    readonly input: number
    readonly output: number
    readonly cacheRead: number
    readonly cacheWrite: number
  } | undefined
  /**
   * The session's folded title, taken from the SAME projection snapshot the
   * meters come from — so showing it costs no extra log read. Absent for a
   * session whose title has not been folded yet.
   */
  readonly title?: string | undefined
}

/** Read one number out of an untyped projection value. */
function count(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : 0
}

/**
 * Read one live session's token meters.
 *
 * Everything here is optional by the host's own contract: a deployment may
 * compose no token meter, and a session that has not made a request yet has no
 * sample. Absent stays absent — a status row claiming zero tokens where the
 * meter simply is not there would be a lie an operator acts on.
 * @param projections - the session projection registry, when composed.
 * @param session - the live session; an unbound conversation has none.
 * @returns the meters worth showing, each present only when known.
 */
export function readMeters(
  projections: HostSessionProjections | undefined,
  session: HostSession | undefined,
): SessionMeters {
  if (projections === undefined || session === undefined) return {}
  let values: Record<string, unknown>
  try {
    values = projections.snapshot(session).values
  } catch {
    // A meter that cannot be read is a meter this report does without.
    return {}
  }
  return metersFromValues(values)
}

/**
 * Read token meters out of one projection value map.
 *
 * Two surfaces serve these values, in two shapes: the live registry serves the
 * projection's WIRE value, while the durable `sessionProjectionCache` serves the
 * folded state, where the same totals sit one level down under `totals`. One
 * reader accepts both, so `/status` reports the same numbers whether the
 * conversation is live or merely stored.
 * @param values - one projection snapshot's values, either shape.
 * @returns the meters worth showing, each present only when known.
 */
export function metersFromValues(values: Record<string, unknown>): SessionMeters {
  const pressure = values.contextPressure as HostContextPressure | undefined
  const rawUsage = values.tokenUsage as
    | (HostTokenUsage & { readonly totals?: HostTokenUsage })
    | undefined
  const totals = rawUsage === undefined
    ? undefined
    : typeof rawUsage.uncachedInputTokens === 'number' ? rawUsage : rawUsage.totals
  // The title is a projection too; the host may expose it as the folded string
  // or as the row's `{ title }` wrapper, so both shapes are accepted. Neither
  // is read from the log here — this is the snapshot already in hand.
  const rawTitle = values.title
  const title = typeof rawTitle === 'string'
    ? rawTitle
    : typeof (rawTitle as { readonly title?: unknown } | undefined)?.title === 'string'
      ? (rawTitle as { readonly title: string }).title
      : undefined
  const used = pressure?.projectedTokens ?? pressure?.pressureTokens
  const usage = totals === undefined
    ? undefined
    : {
        input: count(totals.uncachedInputTokens),
        output: count(totals.outputTokens),
        cacheRead: count(totals.cacheReadTokens),
        cacheWrite: count(totals.cacheWriteTokens),
      }
  return {
    ...used === undefined
      ? {}
      : { context: { used: count(used), window: pressure?.contextWindow } },
    ...usage === undefined || (usage.input === 0 && usage.output === 0) ? {} : { usage },
    ...title === undefined || title === '' ? {} : { title },
  }
}

/** Show this conversation's routing and activity. Channel-owned: needs no agent. */
export const STATUS_COMMAND = 'status'

/** Marks this plugin's status refresh apart from other card actions. */
export const STATUS_ACTION = 'dsh-lark-channel/status'

/** Card payload carried by a status refresh. */
export interface StatusActionValue extends ConversationSubject {
  readonly kind: typeof STATUS_ACTION
}

/**
 * Narrow an arbitrary card-action value to this module's refresh payload.
 * @param value - raw button value from a card action event.
 * @returns the typed payload, or undefined for foreign card actions.
 */
export function statusActionValue(value: unknown): StatusActionValue | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const record = value as Record<string, unknown>
  if (record.kind !== STATUS_ACTION) return undefined
  if (typeof record.key !== 'string' || typeof record.chatId !== 'string') return undefined
  if (typeof record.chatType !== 'string') return undefined
  if (record.owner !== undefined && typeof record.owner !== 'string') return undefined
  return {
    kind: STATUS_ACTION,
    key: record.key,
    chatId: record.chatId,
    chatType: record.chatType,
    ...record.owner === undefined ? {} : { owner: record.owner },
  }
}

/** Everything the report states, resolved by the bridge. */
export interface StatusFields {
  /** The directory the conversation's agent runs in. */
  readonly workspace: string
  /** Whether that is the deployment default. */
  readonly workspaceIsDefault: boolean
  /** Display form of the model route. */
  readonly route: string
  /** Whether that is the deployment default. */
  readonly routeIsDefault: boolean
  /** The durable session id the conversation resolves to. */
  readonly sessionId: string
  /**
   * The session's folded title, when one has been folded. Taken from the meter
   * snapshot (no extra read); absent before the host has titled the session.
   */
  readonly title?: string | undefined
  /**
   * The last thing a person said in this chat, as this process remembers it.
   * Pure memory, so it survives no restart — it is a readability aid, not a
   * record.
   */
  readonly recent?: string | undefined
  /** Whether an agent is currently bound for the conversation. */
  readonly bound: boolean
  /** Whether this conversation has an explicit /session switch (resumed on next message). */
  readonly switched?: boolean | undefined
  /** Whether a turn is running right now. */
  readonly running: boolean
  /** Open approval cards waiting in this chat. */
  readonly pendingApprovals: number
  /** The running plugin's version; empty hides the row rather than lying. */
  readonly version: string
  /**
   * The permission preset in force, as the deployment defines it — the knobs
   * travel with the name so the row describes what the session can actually
   * do rather than what its preset happens to be called.
   */
  readonly preset?: PresetOption | undefined
  /**
   * What the next request would carry against what the model can hold. Absent
   * until a session has made one request, and absent entirely where the
   * deployment composed no token meter.
   */
  readonly context?: { readonly used: number; readonly window?: number | undefined } | undefined
  /** Whole-session token totals, when the meter is composed. */
  readonly usage?: {
    readonly input: number
    readonly output: number
    readonly cacheRead: number
    readonly cacheWrite: number
  } | undefined
}

/**
 * Render the report as a card.
 *
 * The refresh button carries the conversation rather than reading it from the
 * click, because the facets a key is built from — a thread, a sender — are not
 * in a card action at all. It is the same reason every control card here
 * carries its own subject.
 * @param fields - resolved status facts.
 * @param subject - the conversation the report is about, and where it lives.
 * @returns a card object for `send({ card })`.
 */
export function renderStatusCard(fields: StatusFields, subject: ConversationSubject): object {
  return statusCard({
    workspace: fields.workspace,
    workspaceIsDefault: fields.workspaceIsDefault,
    route: fields.route,
    routeIsDefault: fields.routeIsDefault,
    sessionId: fields.sessionId,
    ...fields.title === undefined ? {} : { title: fields.title },
    ...fields.recent === undefined ? {} : { recent: fields.recent },
    activity: fields.running ? 'running' : fields.bound ? 'idle' : fields.switched === true ? 'switched' : 'unbound',
    pendingApprovals: fields.pendingApprovals,
    version: fields.version,
    ...fields.preset === undefined ? {} : { preset: fields.preset },
    ...fields.context === undefined ? {} : { context: fields.context },
    ...fields.usage === undefined ? {} : { usage: fields.usage },
    // Marked, because a status card stays in the chat and refreshing twice is
    // the most ordinary thing to do with it.
    refresh: marked({
      kind: STATUS_ACTION,
      key: subject.key,
      chatId: subject.chatId,
      chatType: subject.chatType,
      ...subject.owner === undefined ? {} : { owner: subject.owner },
    } satisfies StatusActionValue),
  })
}
