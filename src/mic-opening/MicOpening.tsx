import { useLayoutEffect, useRef } from 'react'
import { mountOpening, type OpeningOptions } from './mountOpening'

// Mount once above the existing app. Unmount inside the completion callback only after the handoff.
export default function MicOpening(props: OpeningOptions) {
  const latest = useRef(props)
  latest.current = props
  useLayoutEffect(() => {
    const opening = mountOpening({
      ...latest.current,
      onStart: (stage) => latest.current.onStart?.(stage),
      onBypass: () => latest.current.onBypass?.(),
      onError: (cause) => latest.current.onError?.(cause),
    })
    return () => opening.destroy()
  }, [])
  return null
}
