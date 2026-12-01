'use client'

import { useCallback, useEffect, useState } from 'react'

export function useWorkspacePermissions() {
  const [permissions, setPermissions] = useState<string[]>([])
  const [loaded, setLoaded] = useState(false)

  useEffect(() => {
    let active = true
    fetch('/api/me/permissions', { cache: 'no-store' })
      .then(async (response) => {
        if (!response.ok) return { permissions: [] }
        return response.json()
      })
      .then((body) => {
        if (active) setPermissions(Array.isArray(body.permissions) ? body.permissions : [])
      })
      .catch(() => {
        if (active) setPermissions([])
      })
      .finally(() => {
        if (active) setLoaded(true)
      })
    return () => { active = false }
  }, [])

  const can = useCallback((permission: string) => permissions.includes(permission), [permissions])
  return { permissions, can, loaded }
}
