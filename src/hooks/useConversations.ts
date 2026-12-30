import { useCallback, useEffect, useState } from 'react'
import {
  fetchMessagesPage,
  loadOlderMessages,
  subscribeToConversations,
  subscribeToMessages,
  subscribeToUnreadTotal,
} from '../lib/db'
import { useTenantStore } from '../store/tenantStore'
import type { Conversation, Message } from '../types'

export function useConversations() {
  const organizationId = useTenantStore((s) => s.activeOrganizationId)
  const [conversations, setConversations] = useState<Conversation[]>([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    if (!organizationId) {
      setConversations([])
      setLoading(false)
      return
    }
    setLoading(true)
    const unsub = subscribeToConversations({ organizationId }, (convs) => {
      setConversations(convs)
      setLoading(false)
    })
    return unsub
  }, [organizationId])

  return { conversations, loading }
}

/** Nav badge only — does not load conversation/message bodies. */
export function useUnreadBadge() {
  const organizationId = useTenantStore((s) => s.activeOrganizationId)
  const [total, setTotal] = useState(0)

  useEffect(() => {
    if (!organizationId) {
      setTotal(0)
      return
    }
    return subscribeToUnreadTotal(organizationId, setTotal)
  }, [organizationId])

  return total
}

export function useMessages(conversationId: string | null) {
  const [messages, setMessages] = useState<Message[]>([])
  const [hasMore, setHasMore] = useState(false)
  const [loadingOlder, setLoadingOlder] = useState(false)
  const [refreshing, setRefreshing] = useState(false)

  useEffect(() => {
    if (!conversationId) {
      setMessages([])
      setHasMore(false)
      return
    }
    setMessages([])
    setHasMore(false)
    const unsub = subscribeToMessages(
      conversationId,
      setMessages,
      (meta) => setHasMore(meta.hasMore),
    )
    return unsub
  }, [conversationId])

  const loadOlder = useCallback(async () => {
    if (!conversationId || !hasMore || loadingOlder || messages.length === 0) return
    setLoadingOlder(true)
    try {
      const oldest = messages[0]?.timestamp
      if (!oldest) return
      const page = await loadOlderMessages(conversationId, oldest)
      setMessages((prev) => {
        const ids = new Set(prev.map((m) => m.id))
        const older = page.messages.filter((m) => !ids.has(m.id))
        return [...older, ...prev]
      })
      setHasMore(page.hasMore)
    } finally {
      setLoadingOlder(false)
    }
  }, [conversationId, hasMore, loadingOlder, messages])

  const refresh = useCallback(async () => {
    if (!conversationId) return
    setRefreshing(true)
    try {
      const page = await fetchMessagesPage(conversationId)
      setMessages((prev) => {
        const byId = new Map(prev.map((m) => [m.id, m]))
        for (const m of page.messages) byId.set(m.id, m)
        return Array.from(byId.values()).sort((a, b) => a.timestamp.localeCompare(b.timestamp))
      })
      setHasMore(page.hasMore)
    } finally {
      setRefreshing(false)
    }
  }, [conversationId])

  return { messages, hasMore, loadingOlder, loadOlder, refresh, refreshing }
}
