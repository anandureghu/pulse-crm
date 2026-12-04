import { useMemo } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { useTenantStore, selectActiveInstance } from '../store/tenantStore'
import { addToInstanceBlacklist, removeFromInstanceBlacklist, type BlacklistEntry } from '../lib/blacklist'
import { reloadInstancesForOrgs } from '../lib/tenant'

export type { BlacklistEntry }

export function useBlacklist() {
  const crmInstance = useTenantStore(selectActiveInstance)
  const orgIds = useTenantStore(useShallow((s) => s.organizations.map((o) => o.id)))

  const blacklist = useMemo<BlacklistEntry[]>(() => {
    if (!crmInstance) return []
    return (crmInstance.settings.blacklist ?? []) as BlacklistEntry[]
  }, [crmInstance])

  const blacklistedPhones = useMemo(() => new Set(blacklist.map((e) => e.phone)), [blacklist])

  const addEntry = async (entry: BlacklistEntry) => {
    if (!crmInstance) throw new Error('No active instance')
    await addToInstanceBlacklist(crmInstance.id, crmInstance.settings, entry)
    await reloadInstancesForOrgs(orgIds)
  }

  const removeEntry = async (phone: string) => {
    if (!crmInstance) throw new Error('No active instance')
    await removeFromInstanceBlacklist(crmInstance.id, crmInstance.settings, phone)
    await reloadInstancesForOrgs(orgIds)
  }

  return { blacklist, blacklistedPhones, addEntry, removeEntry }
}
