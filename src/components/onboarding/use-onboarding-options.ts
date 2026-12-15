'use client'
import { useEffect, useState } from 'react'
import { onboardingApi } from './api'
import type { Options } from './types'

export function useOnboardingOptions() {
  const [options, setOptions] = useState<Options | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    onboardingApi.getOptions().then(setOptions).catch(e => setError(e instanceof Error ? e.message : 'Could not load setup options.'))
  }, [])
  return { options, error }
}
