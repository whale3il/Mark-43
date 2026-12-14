/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_STUDIO_SAME_ORIGIN_PROXY?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
