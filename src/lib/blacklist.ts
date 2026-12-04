import { supabase } from './supabase'

export interface BlacklistEntry {
  phone: string
  name: string
  isGroup: boolean
  addedAt: string
}

export async function addToInstanceBlacklist(
  instanceId: string,
  currentSettings: Record<string, unknown>,
  entry: BlacklistEntry,
): Promise<void> {
  const current = (currentSettings.blacklist ?? []) as BlacklistEntry[]
  if (current.some((e) => e.phone === entry.phone)) return
  const next = [...current, entry]
  const { error } = await supabase
    .from('instances')
    .update({ settings: { ...currentSettings, blacklist: next } })
    .eq('id', instanceId)
  if (error) throw error
}

export async function removeFromInstanceBlacklist(
  instanceId: string,
  currentSettings: Record<string, unknown>,
  phone: string,
): Promise<void> {
  const current = (currentSettings.blacklist ?? []) as BlacklistEntry[]
  const next = current.filter((e) => e.phone !== phone)
  const { error } = await supabase
    .from('instances')
    .update({ settings: { ...currentSettings, blacklist: next } })
    .eq('id', instanceId)
  if (error) throw error
}
