export type OpeningHandoff = { host: HTMLDivElement; dismiss: () => void }
export type OpeningOptions = {
  onStart?: (stage: OpeningHandoff) => void | Promise<void>
  onBypass?: () => void
  onError?: (error: unknown) => void
  mode?: 'intro' | 'welcome'
  appRoot?: HTMLElement | null
  force?: boolean
}
export type OpeningControl = {
  ready: Promise<boolean>
  destroy: () => void
  skip: () => void
  replay: () => void
}
export declare function mountOpening(options?: OpeningOptions): OpeningControl
export declare const INTRO_LENGTH: number
export declare function skipsWelcome(): boolean
export declare function setSkipWelcome(value: boolean): boolean
