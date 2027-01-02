/** Serves the interface from `dram://app/`, and nothing from outside the folders that are named here. */
import type { Protocol } from 'electron';
import fs from 'fs/promises';
import path from 'path';

const TYPES: Record<string, string> = {
  '.html': 'text/html',
  '.js': 'application/javascript',
  '.mjs': 'application/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.mp4': 'video/mp4'
};

export const typeOf = (file: string): string => TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream';

interface AppFiles {
  rendererDir: string;
  /** More folders, by the first part of their address. */
  otherDirs: Record<string, string>;
  themeCss(isStart: boolean): Promise<string>;
  /** Completes the page of the interface. */
  fillPage?(html: string): string;
}

export function serveApp(protocol: Protocol, { rendererDir, otherDirs, themeCss, fillPage }: AppFiles): void {
  protocol.handle('dram', async (request) => {
    const urlPath = request.url.replace('dram://app/', '').split('?')[0] || 'index.html';
    const normalizedUrlPath = urlPath.replace(/^\/+/, '') || 'index.html';
    if (normalizedUrlPath === 'theme.css') {
      return new Response(await themeCss(!request.url.includes('?')), { headers: { 'Content-Type': 'text/css', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });
    }
    const [, otherDir = '', otherPath = ''] = /^([^/]+)\/(.*)$/.exec(normalizedUrlPath) || [];
    const isOther = Object.hasOwn(otherDirs, otherDir);
    const baseDir = isOther ? otherDirs[otherDir] : rendererDir;
    const relativePath = isOther ? otherPath : normalizedUrlPath;

    try {
      // Security: Prevent path traversal
      const resolvedPath = path.resolve(path.join(baseDir, relativePath));
      if (!resolvedPath.startsWith(`${baseDir}${path.sep}`) && resolvedPath !== baseDir) {
        console.error(`[Protocol] Traversal attempt blocked: ${urlPath}`);
        return new Response('Access Denied', { status: 403 });
      }

      let data;
      try {
        data = await fs.readFile(resolvedPath);
      } catch (readErr) {
        // Fallback for modules if not found in root (legacy support)
        if (isOther || relativePath.includes('/') || relativePath.includes('\\')) throw readErr;
        data = await fs.readFile(path.join(rendererDir, 'modules', urlPath)).catch(() => { throw readErr; });
      }
      if (fillPage && !isOther && relativePath === 'index.html') data = fillPage(data.toString('utf8'));
      return new Response(data, { status: 200, headers: { 'Content-Type': typeOf(resolvedPath), 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' } });
    } catch (err) {
      console.error(`[Protocol] Failed to load ${urlPath}:`, err.message);
      return new Response('Not Found', { status: 404 });
    }
  });
}
