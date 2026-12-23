export type IntroProps = {
  /** Ignore visit history. Use only for an intentional replay. */
  force?: boolean
  /** Do not update the first-visit flag. */
  replayOnly?: boolean
  /** Optional real drop-zone element, used as the transition target. */
  target?: () => HTMLElement | null
  onFinish?: (reason: string) => void
}
export const INTRO_LENGTH:number
export function mountIntro(options?:IntroProps):null | {
  destroy():void
  skip():void
  ready:Promise<void>
}
