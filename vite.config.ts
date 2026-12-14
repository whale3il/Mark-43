import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import { defineConfig, loadEnv, Plugin } from 'vite';

function staffPortalRoutingPlugin(): Plugin {
  const rewriteStaffUrl = (
    req: { url?: string; headers?: Record<string, string | string[] | undefined> },
    next: () => void
  ) => {
    const rawUrl = req.url || '';
    const pathname = rawUrl.split('?')[0];
    const acceptsHtml =
      typeof req.headers?.accept === 'string'
        ? req.headers.accept.includes('text/html') || req.headers.accept.includes('*/*')
        : true;

    // Only rewrite navigation requests under /staff that are NOT static files, Vite internals, or API calls
    const isStaffPath = pathname === '/staff' || pathname.startsWith('/staff/');
    const isAssetOrModule =
      pathname.startsWith('/staff-portal/') ||
      pathname.includes('.') ||
      pathname.startsWith('/@') ||
      pathname.startsWith('/api/');

    if (isStaffPath && !isAssetOrModule && acceptsHtml) {
      const queryIndex = rawUrl.indexOf('?');
      const query = queryIndex >= 0 ? rawUrl.slice(queryIndex) : '';
      req.url = `/staff.html${query}`;
    }
    next();
  };

  return {
    name: 'aureus-staff-portal-routing',
    configureServer(server) {
      server.middlewares.use((req, _res, next) => rewriteStaffUrl(req, next));
    },
    configurePreviewServer(server) {
      server.middlewares.use((req, _res, next) => rewriteStaffUrl(req, next));
    },
  };
}

function adminPortalRoutingPlugin(): Plugin {
  const rewriteAdminUrl = (
    req: { url?: string; headers?: Record<string, string | string[] | undefined> },
    next: () => void
  ) => {
    const rawUrl = req.url || '';
    const pathname = rawUrl.split('?')[0];
    const acceptsHtml =
      typeof req.headers?.accept === 'string'
        ? req.headers.accept.includes('text/html') || req.headers.accept.includes('*/*')
        : true;

    const isAdminPath = pathname === '/admin' || pathname.startsWith('/admin/');
    const isAssetOrModule =
      pathname.startsWith('/admin-portal/') ||
      pathname.includes('.') ||
      pathname.startsWith('/@') ||
      pathname.startsWith('/api/');

    if (isAdminPath && !isAssetOrModule && acceptsHtml) {
      const queryIndex = rawUrl.indexOf('?');
      const query = queryIndex >= 0 ? rawUrl.slice(queryIndex) : '';
      req.url = `/admin.html${query}`;
    }
    next();
  };

  return {
    name: 'aureus-admin-portal-routing',
    configureServer(server) {
      server.middlewares.use((req, _res, next) => rewriteAdminUrl(req, next));
    },
    configurePreviewServer(server) {
      server.middlewares.use((req, _res, next) => rewriteAdminUrl(req, next));
    },
  };
}

function iframeSafeDependenciesPlugin(): Plugin {
  const crossFetchShimPath = path.resolve(__dirname, 'src/shims/cross-fetch.ts');
  const safeGetInjectedProvider = `
const TBA_PROVIDER_IDENTIFIER = 'isCoinbaseBrowser';
export function getInjectedProvider() {
  try {
    const ownEthereum = typeof window !== 'undefined' ? window.ethereum : undefined;
    if (ownEthereum && ownEthereum[TBA_PROVIDER_IDENTIFIER]) {
      return ownEthereum;
    }
    const topEthereum = typeof window !== 'undefined' && window.top ? window.top.ethereum : undefined;
    if (topEthereum && topEthereum[TBA_PROVIDER_IDENTIFIER]) {
      return topEthereum;
    }
  } catch {
    // Ignore SecurityError when running inside a cross-origin iframe
  }
  return null;
}
`;

  return {
    name: 'whalesvault-iframe-safe-deps',
    enforce: 'pre',
    resolveId(source) {
      if (source === 'cross-fetch' || source === 'cross-fetch/polyfill') {
        return crossFetchShimPath;
      }
      return null;
    },
    transform(code, id) {
      const normalizedId = id.replace(/\\/g, '/');
      if (
        normalizedId.endsWith(
          '/@base-org/account/dist/interface/builder/core/getInjectedProvider.js'
        )
      ) {
        return {
          code: safeGetInjectedProvider,
          map: null,
        };
      }
      if (normalizedId.endsWith('/cross-fetch/dist/browser-ponyfill.js')) {
        return {
          code: `
const safeFetch = (...args) => globalThis.fetch(...args);
module.exports = Object.assign(safeFetch, {
  default: safeFetch,
  fetch: safeFetch,
  Headers: globalThis.Headers,
  Request: globalThis.Request,
  Response: globalThis.Response,
  __esModule: true,
});
`,
          map: null,
        };
      }
      return null;
    },
  };
}

function normalizeProxyTarget(raw?: string): string {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return '';
  return trimmed.replace(/\/+$/, '').replace(/\/api$/, '');
}

function createStudioApiProxy(target: string) {
  return {
    '/api': {
      target,
      changeOrigin: true,
      secure: true,
      ws: true,
      configure: (proxy: any) => {
        proxy.on('proxyReq', (proxyReq: any) => {
          // Present the proxied call as a same-backend request rather than forwarding the Studio iframe origin.
          if (typeof proxyReq.removeHeader === 'function') {
            proxyReq.removeHeader('origin');
          }
        });
        proxy.on('proxyRes', (proxyRes: any, req: any) => {
          const setCookie = proxyRes.headers?.['set-cookie'];
          if (!Array.isArray(setCookie)) return;

          const forwardedProto = String(req?.headers?.['x-forwarded-proto'] || '').toLowerCase();
          const isHttps = forwardedProto === 'https' || Boolean(req?.socket?.encrypted);

          proxyRes.headers['set-cookie'] = setCookie.map((cookie: string) => {
            let rewritten = cookie.replace(/;\s*Domain=[^;]+/gi, '');
            if (isHttps) {
              if (/;\s*SameSite=/i.test(rewritten)) {
                rewritten = rewritten.replace(/;\s*SameSite=(?:Lax|Strict|None)/gi, '; SameSite=None');
              } else {
                rewritten = `${rewritten}; SameSite=None`;
              }
              if (!/;\s*Secure\b/i.test(rewritten)) {
                rewritten = `${rewritten}; Secure`;
              }
            }
            return rewritten;
          });
        });
      },
    },
  };
}

export default defineConfig(({ mode }) => {
  const safeDepsPlugin = iframeSafeDependenciesPlugin();
  const whalesEnv = loadEnv(mode, process.cwd(), 'WHALES_');
  const whalesApiOrigin = normalizeProxyTarget(
    process.env.WHALES_API_ORIGIN || whalesEnv.WHALES_API_ORIGIN
  );
  const useStudioApiProxy = Boolean(whalesApiOrigin);
  const studioProxy = useStudioApiProxy ? createStudioApiProxy(whalesApiOrigin) : undefined;

  return {
    define: {
      'import.meta.env.VITE_STUDIO_SAME_ORIGIN_PROXY': JSON.stringify(
        useStudioApiProxy ? 'true' : 'false'
      ),
    },
    plugins: [
      safeDepsPlugin,
      react(),
      tailwindcss(),
      staffPortalRoutingPlugin(),
      adminPortalRoutingPlugin(),
    ],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
        'cross-fetch/polyfill': path.resolve(__dirname, 'src/shims/cross-fetch.ts'),
        'cross-fetch': path.resolve(__dirname, 'src/shims/cross-fetch.ts'),
      },
    },
    optimizeDeps: {
      rolldownOptions: {
        plugins: [safeDepsPlugin as any],
      },
    },
    build: {
      rollupOptions: {
        input: {
          main: path.resolve(__dirname, 'index.html'),
          staff: path.resolve(__dirname, 'staff.html'),
          admin: path.resolve(__dirname, 'admin.html'),
        },
      },
    },
    server: {
      port: 3000,
      host: '0.0.0.0',
      allowedHosts: true,
      proxy: studioProxy,
      hmr: process.env.DISABLE_HMR !== 'true',
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
    preview: {
      port: 3000,
      host: '0.0.0.0',
      allowedHosts: true,
      proxy: studioProxy,
    },
  };
});

