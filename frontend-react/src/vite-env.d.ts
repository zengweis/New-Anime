/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_WATCH_API_BASE?: string
  readonly VITE_WATCH_WS_URL?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}
