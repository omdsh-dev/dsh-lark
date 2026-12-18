import { mkdtempSync, realpathSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import * as plugin from '../src/index.ts'
import { resolveConfig } from '../src/config.ts'
import type { HostSettings } from '../src/host.ts'
import { createFakeWorkspaces, fakeMessage, INBOUND_SUBSCRIPTIONS, mountChannel } from './harness.ts'

/** Directories these tests create, removed after each one. */
const workspaces: string[] = []

afterEach(async () => {
  for (const workspace of workspaces.splice(0)) await rm(workspace, { recursive: true, force: true })
})

/** A real, empty directory to mount as a switched workspace. */
function createWorkspace(): string {
  const workspace = realpathSync(mkdtempSync(join(tmpdir(), 'dsh-lark-dsh03-')))
  workspaces.push(workspace)
  return workspace
}

describe('DSH 0.3 settings seam', () => {
  it('marks the managed state dictionaries volatile so the host may persist them', () => {
    const fields = ['chatWorkspaces', 'chatModels', 'chatEpochs', 'chatSessions'] as const
    const dict = plugin.Config.dict as unknown as Record<(typeof fields)[number], { meta: { volatile?: boolean } }>
    for (const field of fields) {
      expect(dict[field].meta.volatile).toBe(true)
    }
  })

  it('persists /cd through settings.update(entryId, patch) when register() is absent', async () => {
    const target = createWorkspace()
    const fakeWorkspaces = createFakeWorkspaces()
    const updates: { ns: string; patch: object }[] = []
    const settings = {
      update: async (ns: string, patch: object) => {
        updates.push({ ns, patch })
      },
    } as unknown as HostSettings
    const harness = await mountChannel({}, { workspaces: fakeWorkspaces.service, settings })
    try {
      await vi.waitFor(() => { expect(harness.fake.state.subscriptions).toBe(INBOUND_SUBSCRIPTIONS) })
      await harness.fake.emitMessage(fakeMessage({ content: `/cd ${target}` }))
      await vi.waitFor(() => {
        expect(harness.fake.sent.map(message => JSON.stringify(message.input)).join('\n')).toContain('已切换到')
      })
      const text = harness.fake.sent.map(message => JSON.stringify(message.input)).join('\n')
      expect(text).not.toContain('本部署未组合 settings')
      expect(updates).toEqual([{ ns: 'lark-channel', patch: { chatWorkspaces: { oc_chat_1: target } } }])
    } finally {
      await harness.dispose()
    }
  })

  it('unwraps volatile config references when the host hands parsed schema output in', () => {
    const target = '/srv/volatile-workspace'
    const parsed = new plugin.Config({
      chatWorkspaces: { oc_chat_1: target },
      chatModels: { oc_chat_1: 'test-provider/test-model' },
      chatEpochs: { 'lark-oc_chat_1': '2' },
      chatSessions: { oc_chat_1: 'lark-oc_chat_1' },
    }) as unknown as Record<string, unknown>
    expect((parsed.chatWorkspaces as { get?: unknown }).get).toBeTypeOf('function')
    const resolved = resolveConfig(parsed as unknown as plugin.Config)
    expect(resolved.chatWorkspaces).toEqual({ oc_chat_1: target })
    expect(resolved.chatModels).toEqual({ oc_chat_1: 'test-provider/test-model' })
    expect(resolved.chatEpochs).toEqual({ 'lark-oc_chat_1': '2' })
    expect(resolved.chatSessions).toEqual({ oc_chat_1: 'lark-oc_chat_1' })
  })
})
