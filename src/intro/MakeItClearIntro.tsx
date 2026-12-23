import { useLayoutEffect, useRef } from 'react'
import { mountIntro, type IntroProps } from './mountIntro'

/** Mount once next to App in main.tsx. Do not mount per image or tab. */
export default function MakeItClearIntro(props: IntroProps) {
  const current = useRef(props)
  current.current = props
  useLayoutEffect(() => {
    const intro = mountIntro({
      force: current.current.force,
      replayOnly: current.current.replayOnly,
      target: () => current.current.target?.() ?? null,
      onFinish: (reason) => current.current.onFinish?.(reason)
    })
    return () => intro?.destroy()
  }, [])
  return null
}
