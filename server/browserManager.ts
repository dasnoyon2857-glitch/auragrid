import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { chromium, type Browser, type BrowserContext, type CDPSession, type FileChooser, type Page } from 'playwright';
import type { BrowserFingerprint, BrowserTabRecord, UserAgentCategory } from '../shared/types.ts';
import { config } from './config.ts';
import {
  addBulkProxies,
  db,
  deleteBrowserTabRow,
  getBrowserTab,
  getProxyById,
  getSettings,
  listBrowserTabs,
  listProxies,
  normalizeBrowserInputUrl,
  normalizeCountryCode,
  normalizePublicHttpUrl,
  pickNextUnusedProxy,
  pickRandomDifferentProxy,
  SUPPORTED_COUNTRY_LABELS,
  upsertBrowserTab,
} from './db.ts';
import { eventBus } from './events.ts';
import { buildFingerprintFromCustomUa, pickRotatedFingerprint } from './fingerprints.ts';

const COUNTRY_LOCALE_MAP: Record<string, { locale: string; timezoneId: string }> = {
  US: { locale: 'en-US', timezoneId: 'America/New_York' },
  GB: { locale: 'en-GB', timezoneId: 'Europe/London' },
  CA: { locale: 'en-CA', timezoneId: 'America/Toronto' },
  DE: { locale: 'de-DE', timezoneId: 'Europe/Berlin' },
  FR: { locale: 'fr-FR', timezoneId: 'Europe/Paris' },
  NL: { locale: 'nl-NL', timezoneId: 'Europe/Amsterdam' },
  SG: { locale: 'en-SG', timezoneId: 'Asia/Singapore' },
  JP: { locale: 'ja-JP', timezoneId: 'Asia/Tokyo' },
  AU: { locale: 'en-AU', timezoneId: 'Australia/Sydney' },
  IN: { locale: 'en-IN', timezoneId: 'Asia/Kolkata' },
  BD: { locale: 'bn-BD', timezoneId: 'Asia/Dhaka' },
  BR: { locale: 'pt-BR', timezoneId: 'America/Sao_Paulo' },
  KR: { locale: 'ko-KR', timezoneId: 'Asia/Seoul' },
  IT: { locale: 'it-IT', timezoneId: 'Europe/Rome' },
  ES: { locale: 'es-ES', timezoneId: 'Europe/Madrid' },
  SE: { locale: 'sv-SE', timezoneId: 'Europe/Stockholm' },
};

export interface ParsedProxyConfig {
  server: string;
  username?: string;
  password?: string;
}

export function parseProxyUrl(raw?: string | null): ParsedProxyConfig | null {
  const trimmed = (raw || '').trim();
  if (!trimmed) return null;

  if (!trimmed.includes('://') && trimmed.split(':').length === 4) {
    const [host, port, user, pass] = trimmed.split(':').map((s) => s.trim());
    if (host && /^\d+$/.test(port)) {
      return {
        server: `http://${host}:${port}`,
        username: user || undefined,
        password: pass || undefined,
      };
    }
  }

  const withScheme = /^[a-z0-9+.-]+:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`;
  let parsed: URL;
  try {
    parsed = new URL(withScheme);
  } catch {
    throw new Error('Invalid proxy URL format. Use ip:port:user:pass, http://user:pass@ip:port or socks5://ip:port');
  }
  const proto = parsed.protocol.toLowerCase();
  if (!['http:', 'https:', 'socks5:', 'socks4:'].includes(proto)) {
    throw new Error('Proxy protocol must be http, https, socks4, or socks5.');
  }
  if (!parsed.hostname || !parsed.port) {
    throw new Error('Proxy URL must include host and port.');
  }
  return {
    server: `${proto}//${parsed.hostname}:${parsed.port}`,
    username: parsed.username ? decodeURIComponent(parsed.username) : undefined,
    password: parsed.password ? decodeURIComponent(parsed.password) : undefined,
  };
}

export interface BrowserHandle {
  id: string;
  ownerUserId: string | null;
  profileDir: string;
  fingerprint: BrowserFingerprint;
  proxyUrl: string | null;
  context: BrowserContext;
  page: Page;
  cdp: CDPSession | null;
  initScriptId: string | null;
  lastFrameBase64: string | null;
  lastUrl: string;
  screencastActive: boolean;
  fallbackTimer: NodeJS.Timeout | null;
  lastFrameEmitAt: number;
}

export interface RemoteInputEvent {
  type: 'click' | 'move' | 'down' | 'up' | 'wheel' | 'keydown' | 'keyup' | 'type';
  x?: number;
  y?: number;
  nx?: number;
  ny?: number;
  button?: 'left' | 'right' | 'middle';
  deltaX?: number;
  deltaY?: number;
  key?: string;
  text?: string;
}

function parseSecChUaBrands(secChUa: string): Array<{ brand: string; version: string }> {
  if (!secChUa) return [];
  const brands: Array<{ brand: string; version: string }> = [];
  const regex = /"([^"]+)";v="([^"]+)"/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(secChUa)) !== null) {
    brands.push({ brand: match[1], version: match[2] });
  }
  return brands;
}

function buildDeviceEmulationScript(fp: BrowserFingerprint): string {
  const brands = parseSecChUaBrands(fp.secChUa);
  const platformName = fp.secChUaPlatform.replace(/"/g, '') || 'Windows';
  const payload = {
    userAgent: fp.userAgent,
    appVersion: fp.userAgent.replace(/^Mozilla\//, ''),
    platform: fp.platform,
    vendor: fp.vendor,
    hardwareConcurrency: fp.hardwareConcurrency,
    deviceMemory: fp.deviceMemory,
    screenWidth: fp.screenWidth,
    screenHeight: fp.screenHeight,
    brands,
    platformName,
    mobile: fp.secChUaMobile,
    hasClientHints: brands.length > 0,
  };

  return `(function(cfg) {
    try {
      var navProto = Object.getPrototypeOf(navigator);
      var defNav = function(prop, val) {
        try {
          Object.defineProperty(navProto, prop, { get: function() { return val; }, configurable: true });
        } catch (e) {}
      };
      defNav('userAgent', cfg.userAgent);
      defNav('appVersion', cfg.appVersion);
      defNav('platform', cfg.platform);
      defNav('vendor', cfg.vendor);
      defNav('hardwareConcurrency', cfg.hardwareConcurrency);
      defNav('deviceMemory', cfg.deviceMemory);

      if (cfg.hasClientHints) {
        var uaDataObj = {
          brands: cfg.brands,
          mobile: cfg.mobile,
          platform: cfg.platformName,
          getHighEntropyValues: function() {
            return Promise.resolve({
              brands: cfg.brands,
              mobile: cfg.mobile,
              platform: cfg.platformName,
              platformVersion: cfg.platform === 'Win32' ? '15.0.0' : (cfg.platform === 'MacIntel' ? '14.7.4' : '14.0.0'),
              architecture: cfg.mobile ? 'arm' : (cfg.platformName === 'macOS' ? 'arm' : 'x86'),
              bitness: '64',
              model: '',
              uaFullVersion: (cfg.brands[0] && cfg.brands[0].version) ? cfg.brands[0].version + '.0.0.0' : '136.0.0.0',
              fullVersionList: cfg.brands.map(function(b) { return { brand: b.brand, version: b.version + '.0.0.0' }; })
            });
          },
          toJSON: function() {
            return { brands: cfg.brands, mobile: cfg.mobile, platform: cfg.platformName };
          }
        };
        defNav('userAgentData', uaDataObj);
      }

      var scrProto = Object.getPrototypeOf(window.screen);
      Object.defineProperty(scrProto, 'width', { get: function() { return cfg.screenWidth; }, configurable: true });
      Object.defineProperty(scrProto, 'height', { get: function() { return cfg.screenHeight; }, configurable: true });
      Object.defineProperty(scrProto, 'availWidth', { get: function() { return cfg.screenWidth; }, configurable: true });
      Object.defineProperty(scrProto, 'availHeight', { get: function() { return cfg.screenHeight; }, configurable: true });
    } catch (e) {}
  })(${JSON.stringify(payload)});`;
}

class BrowserManager {
  private handles = new Map<string, BrowserHandle>();
  private launching = new Map<string, Promise<BrowserHandle>>();
  private inputQueues = new Map<string, Promise<void>>();
  private pointerPositions = new Map<string, { x: number; y: number }>();
  private pendingFileChoosers = new Map<
    string,
    { chooser: FileChooser; createdAt: number; multiple: boolean }
  >();

  private focusedIds = new Set<string>();
  private boostUntil = new Map<string, number>();
  private activeLaunches = 0;
  private launchWaitQueue: Array<() => void> = [];
  private readonly maxConcurrentLaunches = 3;

  setFocusedBrowsers(ids: string[]) {
    this.focusedIds = new Set(ids.filter(Boolean));
  }

  boostBrowserFocus(id: string, durationMs = 15000) {
    this.boostUntil.set(id, Date.now() + durationMs);
  }

  private isBrowserHighRate(id: string): boolean {
    if (this.focusedIds.has(id)) return true;
    const until = this.boostUntil.get(id) || 0;
    if (until > Date.now()) return true;
    if (this.handles.size <= 2) return true;
    return false;
  }

  private async acquireLaunchSlot(): Promise<void> {
    if (this.activeLaunches < this.maxConcurrentLaunches) {
      this.activeLaunches++;
      return;
    }
    await new Promise<void>((resolve) => {
      this.launchWaitQueue.push(() => {
        this.activeLaunches++;
        resolve();
      });
    });
  }

  private releaseLaunchSlot() {
    this.activeLaunches = Math.max(0, this.activeLaunches - 1);
    const next = this.launchWaitQueue.shift();
    if (next) next();
  }

  isBrowserAlive(id: string): boolean {
    const h = this.handles.get(id);
    if (!h) return false;
    try {
      return !h.page.isClosed();
    } catch {
      return false;
    }
  }

  getCurrentUrl(id: string): string {
    const h = this.handles.get(id);
    if (h) {
      try {
        return h.page.url() || h.lastUrl;
      } catch {
        return h.lastUrl;
      }
    }
    return getBrowserTab(id)?.url || getSettings().defaultStartUrl;
  }

  getLastFrame(id: string): string | null {
    return this.handles.get(id)?.lastFrameBase64 ?? null;
  }

  getViewportSize(id: string): { width: number; height: number } {
    const h = this.handles.get(id);
    if (h?.fingerprint?.isMobile) {
      return {
        width: 360,
        height: 640,
      };
    }
    return { width: 1280, height: 800 };
  }

  private clearStaleSingletonLocks(profileDir: string) {
    for (const lockName of ['SingletonLock', 'SingletonSocket', 'SingletonCookie']) {
      const p = path.join(profileDir, lockName);
      if (fs.existsSync(p)) {
        try {
          fs.unlinkSync(p);
        } catch {
          // ignore
        }
      }
    }
  }

  private resolveChromiumExecutable(): string | undefined {
    const candidates: string[] = [];
    if (process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH) {
      candidates.push(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH);
    }

    for (const rootDir of ['/ms-playwright', '/root/.cache/ms-playwright']) {
      if (!fs.existsSync(rootDir)) continue;
      try {
        const entries = fs.readdirSync(rootDir);
        for (const entry of entries) {
          if (entry.startsWith('chromium-')) {
            candidates.push(path.join(rootDir, entry, 'chrome-linux64', 'chrome'));
            candidates.push(path.join(rootDir, entry, 'chrome-linux', 'chrome'));
          }
        }
        for (const entry of entries) {
          if (entry.startsWith('chromium_headless_shell-')) {
            candidates.push(
              path.join(rootDir, entry, 'chrome-headless-shell-linux64', 'chrome-headless-shell')
            );
          }
        }
      } catch {
        // ignore
      }
    }

    candidates.push('/ms-playwright/chrome-headless-shell-linux64/chrome-headless-shell');
    try {
      const defaultPath = chromium.executablePath();
      if (defaultPath) candidates.push(defaultPath);
    } catch {
      // ignore
    }

    return candidates.find((c) => Boolean(c) && fs.existsSync(c));
  }

  private getActiveUserAgents(excludeId?: string): Set<string> {
    const set = new Set<string>();
    for (const t of listBrowserTabs()) {
      if (t.id !== excludeId && t.user_agent) {
        set.add(t.user_agent);
      }
    }
    return set;
  }

  private getAssignedProxyUrls(excludeId?: string): Set<string> {
    const set = new Set<string>();
    for (const t of listBrowserTabs()) {
      if (t.id !== excludeId && t.proxy_url) {
        set.add(t.proxy_url);
      }
    }
    return set;
  }

  async createTab(options?: {
    ownerUserId?: string | null;
    slotIndex?: number;
    url?: string;
    proxyUrl?: string | null;
    userAgent?: string | null;
    category?: UserAgentCategory | 'Random';
    preferredCountry?: string | null;
    label?: string;
    useProxyPool?: boolean;
    hibernated?: boolean;
    autoLaunch?: boolean;
  }): Promise<BrowserTabRecord> {
    const settings = getSettings();
    const existingTabs = listBrowserTabs(options?.ownerUserId || undefined);
    const tabNumber = options?.slotIndex ?? existingTabs.length + 1;
    const id = `tab_${crypto.randomBytes(5).toString('hex')}`;
    const profileDir = path.join(config.profilesDir, id);
    fs.mkdirSync(profileDir, { recursive: true });

    let startUrl = settings.defaultStartUrl || 'https://www.instagram.com/';
    if (options?.url && options.url.trim()) {
      try {
        startUrl = normalizeBrowserInputUrl(options.url);
      } catch {
        startUrl = settings.defaultStartUrl;
      }
    }

    const wantedCountry = normalizeCountryCode(
      options?.preferredCountry ?? settings.defaultCountry ?? 'RANDOM'
    );

    let chosenProxy: string | null = null;
    if (options?.proxyUrl && options.proxyUrl.trim()) {
      parseProxyUrl(options.proxyUrl);
      chosenProxy = options.proxyUrl.trim();
    } else if (settings.globalProxyUrl && settings.globalProxyUrl.trim()) {
      chosenProxy = settings.globalProxyUrl.trim();
    } else if (
      options?.useProxyPool !== false &&
      (settings.autoAssignProxy || wantedCountry !== 'RANDOM')
    ) {
      const picked = pickNextUnusedProxy(this.getAssignedProxyUrls(), wantedCountry);
      if (picked) {
        chosenProxy = picked.raw_url;
      }
    }

    const localeTz =
      wantedCountry !== 'RANDOM' ? COUNTRY_LOCALE_MAP[wantedCountry] : undefined;

    const fp =
      options?.userAgent && options.userAgent.trim()
        ? buildFingerprintFromCustomUa(options.userAgent.trim(), localeTz || null)
        : pickRotatedFingerprint({
            avoidUserAgents: this.getActiveUserAgents(),
            previousRotationCount: 0,
            category: options?.category,
            keepLocaleTimezone: localeTz,
          });

    const record = upsertBrowserTab({
      id,
      ownerUserId: options?.ownerUserId ?? null,
      slotIndex: tabNumber,
      label: options?.label?.trim() || `Browser ${tabNumber}`,
      url: startUrl,
      proxyUrl: chosenProxy,
      resolvedIp: null,
      resolvedCountry: null,
      resolvedCountryCode: null,
      preferredCountry: wantedCountry,
      userAgent: fp.userAgent,
      fingerprint: fp,
      profileDir,
      hibernated: Boolean(options?.hibernated),
      autoRotateUa: true,
    });

    this.boostBrowserFocus(id, 15000);

    if (!options?.hibernated && options?.autoLaunch !== false) {
      await this.ensureTabLaunched(id).catch((err) => {
        console.warn(`[BrowserManager] Launch warning for ${id}:`, err?.message);
      });
      setTimeout(() => {
        this.checkTabIp(id).catch(() => null);
      }, 1500);
    }

    eventBus.emitEvent({
      type: 'snapshot:update',
      payload: { reason: 'tab_created', id, ownerUserId: options?.ownerUserId ?? null },
    });
    return {
      ...(getBrowserTab(id) || record),
      alive: this.isBrowserAlive(id),
    };
  }

  async ensureUserTwoTabs(userId: string, autoLaunch = true): Promise<BrowserTabRecord[]> {
    const settings = getSettings();
    const targetUrl = settings.userPortalUrl || 'https://www.instagram.com/';
    const existing = listBrowserTabs(userId);
    const tabsBySlot = new Map<number, BrowserTabRecord>();
    for (const t of existing) {
      tabsBySlot.set(t.slot_index || 1, t);
    }

    const ensured: BrowserTabRecord[] = [];
    for (const slot of [1, 2]) {
      let tab = tabsBySlot.get(slot);
      if (!tab) {
        tab = await this.createTab({
          ownerUserId: userId,
          slotIndex: slot,
          label: `Browser ${slot}`,
          url: targetUrl,
          category: 'Random',
          proxyUrl: settings.globalProxyUrl || null,
          useProxyPool: !settings.globalProxyUrl,
          autoLaunch: false,
        });
      }
      ensured.push(tab);
    }

    if (autoLaunch) {
      await Promise.allSettled(
        ensured.map(async (tab) => {
          // Ensure existing tabs inherit the latest global proxy if admin set one
          if (settings.globalProxyUrl && tab.proxy_url !== settings.globalProxyUrl) {
            db.prepare('UPDATE browser_tabs SET proxy_url = ?, updated_at = ? WHERE id = ?').run(
              settings.globalProxyUrl,
              Date.now(),
              tab.id
            );
            await this.closeHandleOnly(tab.id);
          }
          if (!this.isBrowserAlive(tab.id)) {
            await this.ensureTabLaunched(tab.id).catch((err) => {
              console.warn(`[BrowserManager] Launch failed for ${tab.id}:`, err?.message);
            });
          }
        })
      );
    }

    return ensured.map((tab) => ({
      ...(getBrowserTab(tab.id) || tab),
      alive: this.isBrowserAlive(tab.id),
      url: this.isBrowserAlive(tab.id) ? this.getCurrentUrl(tab.id) : tab.url,
    }));
  }

  async applyGlobalProxyToAllTabs(proxyUrl: string | null): Promise<number> {
    const trimmed = (proxyUrl || '').trim();
    if (trimmed) {
      parseProxyUrl(trimmed);
    }
    const cleanProxy = trimmed || null;
    const allTabs = listBrowserTabs();
    const now = Date.now();
    for (const tab of allTabs) {
      db.prepare(
        'UPDATE browser_tabs SET proxy_url = ?, resolved_ip = NULL, resolved_country = NULL, resolved_country_code = NULL, updated_at = ? WHERE id = ?'
      ).run(cleanProxy, now, tab.id);
      if (this.isBrowserAlive(tab.id)) {
        await this.closeHandleOnly(tab.id);
        await this.ensureTabLaunched(tab.id).catch(() => null);
        setTimeout(() => {
          this.checkTabIp(tab.id).catch(() => null);
        }, 1200);
      }
    }
    eventBus.emitEvent({ type: 'snapshot:update', payload: { reason: 'global_proxy_applied' } });
    return allTabs.length;
  }

  async checkServerNativeIp(): Promise<{
    ip: string | null;
    country: string | null;
    countryCode: string | null;
  }> {
    try {
      const res = await fetch('https://ipwho.is/', { signal: AbortSignal.timeout(5000) });
      if (!res.ok) return { ip: null, country: null, countryCode: null };
      const json = (await res.json()) as {
        ip?: string;
        country?: string;
        country_code?: string;
      };
      return {
        ip: json.ip || null,
        country: json.country || null,
        countryCode: json.country_code?.toUpperCase() || null,
      };
    } catch {
      return { ip: null, country: null, countryCode: null };
    }
  }

  async createBatchTabs(
    count: number,
    options?: {
      url?: string;
      useProxyPool?: boolean;
      category?: UserAgentCategory | 'Random';
      preferredCountry?: string | null;
    }
  ): Promise<BrowserTabRecord[]> {
    const safeCount = Math.max(1, Math.min(8, Math.floor(count)));
    const created: BrowserTabRecord[] = [];
    for (let i = 0; i < safeCount; i++) {
      const tab = await this.createTab({
        url: options?.url,
        useProxyPool: options?.useProxyPool ?? true,
        category: options?.category,
        preferredCountry: options?.preferredCountry,
        hibernated: false,
        autoLaunch: i < 4,
      });
      created.push(tab);
    }
    return created;
  }

  async ensureTabLaunched(id: string): Promise<BrowserHandle> {
    const existing = this.handles.get(id);
    if (existing && !existing.page.isClosed()) {
      return existing;
    }
    const inFlight = this.launching.get(id);
    if (inFlight) return inFlight;

    const tab = getBrowserTab(id);
    if (!tab) throw new Error(`Tab ${id} not found.`);

    const fp =
      tab.fingerprint ||
      pickRotatedFingerprint({
        previousUserAgent: tab.user_agent,
        avoidUserAgents: this.getActiveUserAgents(id),
        previousRotationCount: 0,
      });

    if (tab.hibernated) {
      upsertBrowserTab({
        id: tab.id,
        label: tab.label,
        url: tab.url,
        proxyUrl: tab.proxy_url,
        resolvedIp: tab.resolved_ip,
        resolvedCountry: tab.resolved_country,
        resolvedCountryCode: tab.resolved_country_code,
        userAgent: fp.userAgent,
        fingerprint: fp,
        profileDir: tab.profile_dir,
        hibernated: false,
        autoRotateUa: tab.auto_rotate_ua !== 0,
        createdAt: tab.created_at,
      });
    }

    const promise = this.launchHandle({
      id: tab.id,
      ownerUserId: tab.owner_user_id ?? null,
      profileDir: tab.profile_dir,
      fingerprint: fp,
      proxyUrl: tab.proxy_url,
      startUrl: tab.url || getSettings().defaultStartUrl,
    });
    this.launching.set(id, promise);
    try {
      return await promise;
    } finally {
      this.launching.delete(id);
    }
  }

  private async applyFingerprintToHandle(handle: BrowserHandle, fp: BrowserFingerprint) {
    handle.fingerprint = fp;
    if (!handle.cdp) {
      try {
        handle.cdp = await handle.context.newCDPSession(handle.page);
      } catch {
        return;
      }
    }
    const cdp = handle.cdp;
    const brands = parseSecChUaBrands(fp.secChUa);
    const platformName = fp.secChUaPlatform.replace(/"/g, '') || 'Windows';

    const uaParams: Record<string, unknown> = {
      userAgent: fp.userAgent,
      acceptLanguage: fp.locale || 'en-US',
      platform: fp.platform,
    };

    if (brands.length > 0) {
      uaParams.userAgentMetadata = {
        brands,
        fullVersionList: brands.map((b) => ({ brand: b.brand, version: `${b.version}.0.0.0` })),
        platform: platformName,
        platformVersion:
          fp.platform === 'Win32' ? '15.0.0' : fp.platform === 'MacIntel' ? '14.7.4' : '14.0.0',
        architecture: fp.isMobile ? 'arm' : platformName === 'macOS' ? 'arm' : 'x86',
        model: '',
        mobile: fp.secChUaMobile,
        bitness: '64',
        wow64: false,
      };
    }

    try {
      await cdp.send('Emulation.setUserAgentOverride', uaParams as any);
    } catch {
      await cdp
        .send('Network.setUserAgentOverride', {
          userAgent: fp.userAgent,
          acceptLanguage: fp.locale || 'en-US',
          platform: fp.platform,
        })
        .catch(() => null);
    }

    const viewW = fp.isMobile ? 360 : 1280;
    const viewH = fp.isMobile ? 640 : 800;
    await cdp
      .send('Emulation.setDeviceMetricsOverride', {
        width: viewW,
        height: viewH,
        deviceScaleFactor: fp.isMobile ? 2 : 1,
        mobile: fp.isMobile,
      })
      .catch(() => null);

    if (handle.initScriptId) {
      await cdp
        .send('Page.removeScriptToEvaluateOnNewDocument', { identifier: handle.initScriptId })
        .catch(() => null);
      handle.initScriptId = null;
    }
    try {
      const added = await cdp.send('Page.addScriptToEvaluateOnNewDocument', {
        source: buildDeviceEmulationScript(fp),
      });
      handle.initScriptId = added.identifier;
    } catch {
      // ignore
    }
  }

  private async launchHandle(params: {
    id: string;
    ownerUserId: string | null;
    profileDir: string;
    fingerprint: BrowserFingerprint;
    proxyUrl: string | null;
    startUrl: string;
  }): Promise<BrowserHandle> {
    await this.acquireLaunchSlot();
    try {
      fs.mkdirSync(params.profileDir, { recursive: true });
      this.clearStaleSingletonLocks(params.profileDir);
      const executablePath = this.resolveChromiumExecutable();

      let parsedProxy: ParsedProxyConfig | null = null;
      if (params.proxyUrl) {
        try {
          parsedProxy = parseProxyUrl(params.proxyUrl);
        } catch (err) {
          console.warn(`[BrowserManager] Invalid proxy on ${params.id}:`, err);
        }
      }

      const fp = params.fingerprint;
      const viewW = fp.isMobile ? 360 : 1280;
      const viewH = fp.isMobile ? 640 : 800;

      const context = await chromium.launchPersistentContext(params.profileDir, {
        headless: true,
        ...(executablePath ? { executablePath } : {}),
        ...(parsedProxy
          ? {
              proxy: {
                server: parsedProxy.server,
                ...(parsedProxy.username ? { username: parsedProxy.username } : {}),
                ...(parsedProxy.password ? { password: parsedProxy.password } : {}),
              },
            }
          : {}),
        acceptDownloads: true,
        viewport: { width: viewW, height: viewH },
        deviceScaleFactor: fp.isMobile ? 2 : 1,
        isMobile: Boolean(fp.isMobile),
        hasTouch: Boolean(fp.isMobile),
        userAgent: fp.userAgent,
        locale: fp.locale || 'en-US',
        timezoneId: fp.timezoneId || 'America/New_York',
        args: [
          '--no-sandbox',
          '--disable-setuid-sandbox',
          '--disable-dev-shm-usage',
          '--disable-background-timer-throttling',
          '--disable-backgrounding-occluded-windows',
          '--disable-renderer-backgrounding',
          '--disable-gpu-vsync',
          '--no-first-run',
          '--no-default-browser-check',
          '--mute-audio',
          '--js-flags=--max-old-space-size=256',
          `--window-size=${viewW},${viewH}`,
          '--lang=en-US,en',
        ],
      });

      const pages = context.pages();
      const page = pages.length > 0 ? pages[0] : await context.newPage();

      const handle: BrowserHandle = {
        id: params.id,
        ownerUserId: params.ownerUserId,
        profileDir: params.profileDir,
        fingerprint: fp,
        proxyUrl: parsedProxy ? params.proxyUrl : null,
        context,
        page,
        cdp: null,
        initScriptId: null,
        lastFrameBase64: null,
        lastUrl: params.startUrl,
        screencastActive: false,
        fallbackTimer: null,
        lastFrameEmitAt: 0,
      };

      this.handles.set(params.id, handle);

      const attachPageListeners = (targetPage: Page) => {
        targetPage.on('framenavigated', (frame) => {
          if (frame === targetPage.mainFrame() && handle.page === targetPage) {
            const newUrl = frame.url();
            handle.lastUrl = newUrl;
            if (newUrl && newUrl !== 'about:blank') {
              db.prepare('UPDATE browser_tabs SET url = ?, updated_at = ? WHERE id = ?').run(
                newUrl,
                Date.now(),
                handle.id
              );
            }
            eventBus.emitEvent({
              type: 'browser:state',
              payload: { id: handle.id, url: handle.lastUrl },
            });
          }
        });

        targetPage.on('filechooser', (fileChooser) => {
          const multiple = fileChooser.isMultiple();
          this.pendingFileChoosers.set(handle.id, {
            chooser: fileChooser,
            createdAt: Date.now(),
            multiple,
          });
          eventBus.emitEvent({
            type: 'browser:filechooser',
            payload: { id: handle.id, multiple, ts: Date.now() },
          });
        });

        targetPage.on('close', () => {
          if (handle.page === targetPage) {
            const remaining = context.pages().filter((p) => !p.isClosed());
            if (remaining.length > 0) {
              handle.page = remaining[remaining.length - 1];
              handle.lastUrl = handle.page.url() || handle.lastUrl;
              this.attachScreencast(handle).catch(() => null);
              this.applyFingerprintToHandle(handle, handle.fingerprint).catch(() => null);
            } else {
              context
                .newPage()
                .then(async (freshPage) => {
                  attachPageListeners(freshPage);
                  handle.page = freshPage;
                  handle.cdp = null;
                  handle.initScriptId = null;
                  await this.attachScreencast(handle).catch(() => null);
                  await this.applyFingerprintToHandle(handle, handle.fingerprint).catch(() => null);
                  const resumeUrl =
                    handle.lastUrl && handle.lastUrl !== 'about:blank'
                      ? handle.lastUrl
                      : params.startUrl;
                  freshPage
                    .goto(resumeUrl, { waitUntil: 'domcontentloaded', timeout: 25000 })
                    .catch(() => null);
                })
                .catch(() => null);
            }
          }
        });
      };

      attachPageListeners(page);

      context.on('page', async (newPage) => {
        try {
          await newPage.waitForLoadState('domcontentloaded', { timeout: 8000 }).catch(() => null);
          attachPageListeners(newPage);
          handle.page = newPage;
          handle.lastUrl = newPage.url() || handle.lastUrl;
          if (handle.cdp) {
            await handle.cdp.detach().catch(() => null);
            handle.cdp = null;
            handle.initScriptId = null;
          }
          await this.attachScreencast(handle).catch(() => null);
          await this.applyFingerprintToHandle(handle, handle.fingerprint).catch(() => null);
          await this.captureSnapshotFrame(handle.id).catch(() => null);
          eventBus.emitEvent({
            type: 'browser:state',
            payload: { id: handle.id, url: handle.lastUrl },
          });
        } catch {
          // ignore
        }
      });

      await this.attachScreencast(handle);
      await this.applyFingerprintToHandle(handle, fp);

      page
        .goto(params.startUrl, { waitUntil: 'domcontentloaded', timeout: 25000 })
        .catch((err) => {
          console.warn(`[BrowserManager] Initial navigation warning for ${params.id}:`, err?.message);
        });

      return handle;
    } finally {
      this.releaseLaunchSlot();
    }
  }

  private async attachScreencast(handle: BrowserHandle) {
    if (handle.fallbackTimer) {
      clearInterval(handle.fallbackTimer);
      handle.fallbackTimer = null;
    }
    try {
      const cdp = await handle.context.newCDPSession(handle.page);
      handle.cdp = cdp;
      cdp.on('Page.screencastFrame', async (evt) => {
        try {
          await cdp.send('Page.screencastFrameAck', { sessionId: evt.sessionId });
        } catch {
          // ignore ack race
        }
        const now = Date.now();
        const minInterval = this.isBrowserHighRate(handle.id) ? 80 : 1200;
        handle.lastFrameBase64 = evt.data;
        if (now - handle.lastFrameEmitAt >= minInterval) {
          handle.lastFrameEmitAt = now;
          eventBus.emitEvent({
            type: 'browser:frame',
            payload: {
              id: handle.id,
              ownerUserId: handle.ownerUserId,
              url: handle.page.url() || handle.lastUrl,
              data: evt.data,
              ts: now,
            },
          });
        }
      });

      await cdp.send('Page.startScreencast', {
        format: 'jpeg',
        quality: 82,
        maxWidth: 1280,
        maxHeight: 1680,
        everyNthFrame: 1,
      });
      handle.screencastActive = true;
    } catch {
      let lastFallbackAt = 0;
      handle.fallbackTimer = setInterval(async () => {
        if (handle.page.isClosed()) {
          if (handle.fallbackTimer) clearInterval(handle.fallbackTimer);
          handle.fallbackTimer = null;
          return;
        }
        const minInterval = this.isBrowserHighRate(handle.id) ? 450 : 2000;
        if (Date.now() - lastFallbackAt < minInterval) return;
        lastFallbackAt = Date.now();
        try {
          const buf = await handle.page.screenshot({ type: 'jpeg', quality: 82 });
          const b64 = buf.toString('base64');
          handle.lastFrameBase64 = b64;
          eventBus.emitEvent({
            type: 'browser:frame',
            payload: {
              id: handle.id,
              ownerUserId: handle.ownerUserId,
              url: handle.page.url() || handle.lastUrl,
              data: b64,
              ts: Date.now(),
            },
          });
        } catch {
          // ignore
        }
      }, 450);
    }
  }

  async captureSnapshotFrame(id: string): Promise<string | null> {
    const h = this.handles.get(id);
    if (!h || h.page.isClosed()) return null;
    try {
      const buf = await h.page.screenshot({ type: 'jpeg', quality: 82 });
      const b64 = buf.toString('base64');
      h.lastFrameBase64 = b64;
      eventBus.emitEvent({
        type: 'browser:frame',
        payload: {
          id: h.id,
          ownerUserId: h.ownerUserId,
          url: h.page.url() || h.lastUrl,
          data: b64,
          ts: Date.now(),
        },
      });
      return b64;
    } catch {
      return h.lastFrameBase64;
    }
  }

  async clearTabSession(id: string, rotateUa = true): Promise<BrowserTabRecord> {
    const tab = getBrowserTab(id);
    if (!tab) throw new Error('Browser tab not found.');

    const settings = getSettings();
    const startUrl = tab.owner_user_id
      ? settings.userPortalUrl || 'https://www.instagram.com/'
      : settings.defaultStartUrl || 'https://www.instagram.com/';

    // Stop active Chromium context & clear isolated storage/profile completely
    await this.closeHandleOnly(id);
    if (tab.profile_dir && fs.existsSync(tab.profile_dir)) {
      try {
        fs.rmSync(tab.profile_dir, { recursive: true, force: true });
      } catch {
        // ignore removal error
      }
    }
    fs.mkdirSync(tab.profile_dir, { recursive: true });

    const wantedCountry = normalizeCountryCode(tab.preferred_country);
    const localeTz =
      wantedCountry !== 'RANDOM' ? COUNTRY_LOCALE_MAP[wantedCountry] : undefined;

    // Prefer global admin proxy if configured; otherwise rotate to another matching pool proxy
    let nextProxyUrl = settings.globalProxyUrl || tab.proxy_url;
    if (!settings.globalProxyUrl) {
      const rotatedProxy = pickRandomDifferentProxy(tab.proxy_url, wantedCountry);
      if (rotatedProxy) {
        nextProxyUrl = rotatedProxy.raw_url;
      }
    }

    const nextFp = rotateUa
      ? pickRotatedFingerprint({
          previousUserAgent: tab.user_agent,
          avoidUserAgents: this.getActiveUserAgents(id),
          previousRotationCount: tab.fingerprint?.rotationCount ?? 0,
          keepLocaleTimezone: localeTz,
        })
      : tab.fingerprint ||
        pickRotatedFingerprint({
          previousUserAgent: null,
          avoidUserAgents: this.getActiveUserAgents(id),
          previousRotationCount: 0,
          keepLocaleTimezone: localeTz,
        });

    const updated = upsertBrowserTab({
      id: tab.id,
      ownerUserId: tab.owner_user_id,
      slotIndex: tab.slot_index,
      label: tab.label,
      url: startUrl,
      proxyUrl: nextProxyUrl,
      resolvedIp: null,
      resolvedCountry: null,
      resolvedCountryCode: null,
      preferredCountry: wantedCountry,
      userAgent: nextFp.userAgent,
      fingerprint: nextFp,
      profileDir: tab.profile_dir,
      hibernated: false,
      autoRotateUa: tab.auto_rotate_ua !== 0,
      createdAt: tab.created_at,
    });

    this.boostBrowserFocus(id, 15000);
    await this.ensureTabLaunched(id).catch(() => null);
    setTimeout(() => {
      this.checkTabIp(id).catch(() => null);
    }, 1400);

    eventBus.emitEvent({
      type: 'browser:state',
      payload: {
        id,
        ownerUserId: tab.owner_user_id,
        url: startUrl,
        userAgent: nextFp.userAgent,
        fingerprint: nextFp,
      },
    });
    eventBus.emitEvent({
      type: 'snapshot:update',
      payload: { reason: 'session_cleared', id, ownerUserId: tab.owner_user_id },
    });
    return { ...updated, alive: this.isBrowserAlive(id) };
  }

  async getTabCookies(id: string): Promise<{
    cookies: Awaited<ReturnType<BrowserContext['cookies']>>;
    count: number;
    header: string;
    json: string;
  }> {
    const tab = getBrowserTab(id);
    if (!tab) throw new Error('Browser session not found.');
    const handle = await this.ensureTabLaunched(id);
    const currentUrl = this.getCurrentUrl(id);
    let cookies = await handle.context.cookies();

    // Prefer cookies matching the active site when available so the header matches document.cookie / browser requests
    if (currentUrl && /^https?:\/\//i.test(currentUrl)) {
      const scoped = await handle.context.cookies(currentUrl).catch(() => []);
      if (scoped.length > 0) {
        cookies = scoped;
      }
    }

    // Deduplicate by cookie name (keep latest/last entry)
    const byName = new Map<string, string>();
    for (const c of cookies) {
      if (c.name) {
        byName.set(c.name, `${c.name}=${c.value}`);
      }
    }
    const header = Array.from(byName.values()).join('; ');

    return {
      cookies,
      count: byName.size,
      header,
      json: JSON.stringify(cookies, null, 2),
    };
  }

  async setTabUserAgent(
    id: string,
    customUserAgent: string,
    reloadPage = true
  ): Promise<BrowserTabRecord> {
    const tab = getBrowserTab(id);
    if (!tab) throw new Error('Browser tab not found.');

    const nextFp = buildFingerprintFromCustomUa(customUserAgent, tab.fingerprint);
    const updated = upsertBrowserTab({
      id: tab.id,
      label: tab.label,
      url: this.getCurrentUrl(id) || tab.url,
      proxyUrl: tab.proxy_url,
      resolvedIp: tab.resolved_ip,
      resolvedCountry: tab.resolved_country,
      resolvedCountryCode: tab.resolved_country_code,
      userAgent: nextFp.userAgent,
      fingerprint: nextFp,
      profileDir: tab.profile_dir,
      hibernated: tab.hibernated === 1,
      autoRotateUa: tab.auto_rotate_ua !== 0,
      createdAt: tab.created_at,
    });

    const handle = this.handles.get(id);
    if (handle && !handle.page.isClosed()) {
      await this.applyFingerprintToHandle(handle, nextFp);
      if (reloadPage) {
        await handle.page
          .reload({ waitUntil: 'domcontentloaded', timeout: 25000 })
          .catch(() => null);
        if (!handle.screencastActive) {
          await this.captureSnapshotFrame(id).catch(() => null);
        }
      }
    }

    eventBus.emitEvent({
      type: 'browser:state',
      payload: {
        id,
        url: this.getCurrentUrl(id),
        userAgent: nextFp.userAgent,
        fingerprint: nextFp,
      },
    });
    eventBus.emitEvent({ type: 'snapshot:update', payload: { reason: 'ua_manual_set', id } });
    return { ...updated, alive: this.isBrowserAlive(id) };
  }

  async rotateTabUserAgent(
    id: string,
    reloadPage = true,
    category?: UserAgentCategory | 'Random'
  ): Promise<BrowserTabRecord> {
    const tab = getBrowserTab(id);
    if (!tab) throw new Error('Browser tab not found.');

    const nextFp = pickRotatedFingerprint({
      previousUserAgent: tab.user_agent,
      avoidUserAgents: this.getActiveUserAgents(id),
      previousRotationCount: tab.fingerprint?.rotationCount ?? 1,
      category,
      keepLocaleTimezone: tab.fingerprint
        ? { locale: tab.fingerprint.locale, timezoneId: tab.fingerprint.timezoneId }
        : undefined,
    });

    const updated = upsertBrowserTab({
      id: tab.id,
      label: tab.label,
      url: this.getCurrentUrl(id) || tab.url,
      proxyUrl: tab.proxy_url,
      resolvedIp: tab.resolved_ip,
      resolvedCountry: tab.resolved_country,
      resolvedCountryCode: tab.resolved_country_code,
      userAgent: nextFp.userAgent,
      fingerprint: nextFp,
      profileDir: tab.profile_dir,
      hibernated: tab.hibernated === 1,
      autoRotateUa: tab.auto_rotate_ua !== 0,
      createdAt: tab.created_at,
    });

    const handle = this.handles.get(id);
    if (handle && !handle.page.isClosed()) {
      await this.applyFingerprintToHandle(handle, nextFp);
      if (reloadPage) {
        await handle.page
          .reload({ waitUntil: 'domcontentloaded', timeout: 25000 })
          .catch(() => null);
        if (!handle.screencastActive) {
          await this.captureSnapshotFrame(id).catch(() => null);
        }
      }
    }

    eventBus.emitEvent({
      type: 'browser:state',
      payload: {
        id,
        url: this.getCurrentUrl(id),
        userAgent: nextFp.userAgent,
        fingerprint: nextFp,
      },
    });
    eventBus.emitEvent({ type: 'snapshot:update', payload: { reason: 'ua_rotated', id } });
    return { ...updated, alive: this.isBrowserAlive(id) };
  }

  async rotateTabProxy(
    id: string,
    countryOverride?: string | null
  ): Promise<BrowserTabRecord | null> {
    const tab = getBrowserTab(id);
    if (!tab) return null;

    const wantedCountry = normalizeCountryCode(
      countryOverride !== undefined ? countryOverride : tab.preferred_country
    );
    const nextProxy = pickRandomDifferentProxy(tab.proxy_url, wantedCountry);
    if (!nextProxy) {
      return null;
    }

    const currentUrl = this.getCurrentUrl(id) || tab.url;
    const nextFp = tab.fingerprint
      ? {
          ...tab.fingerprint,
          ...(nextProxy.country_code && COUNTRY_LOCALE_MAP[nextProxy.country_code]
            ? COUNTRY_LOCALE_MAP[nextProxy.country_code]
            : {}),
        }
      : undefined;

    db.prepare(
      'UPDATE browser_tabs SET proxy_url = ?, preferred_country = ?, resolved_ip = NULL, resolved_country = NULL, resolved_country_code = NULL, fingerprint_json = ?, url = ?, updated_at = ? WHERE id = ?'
    ).run(
      nextProxy.raw_url,
      wantedCountry,
      nextFp ? JSON.stringify(nextFp) : tab.fingerprint_json,
      currentUrl,
      Date.now(),
      id
    );

    if (this.isBrowserAlive(id)) {
      await this.closeHandleOnly(id);
      await this.ensureTabLaunched(id);
    }

    setTimeout(() => {
      this.checkTabIp(id).catch(() => null);
    }, 1000);

    eventBus.emitEvent({ type: 'snapshot:update', payload: { reason: 'proxy_rotated', id } });
    const updated = getBrowserTab(id);
    return updated ? { ...updated, alive: this.isBrowserAlive(id) } : null;
  }

  async navigate(
    id: string,
    action: 'goto' | 'back' | 'forward' | 'reload' | 'home',
    url?: string
  ): Promise<string> {
    this.boostBrowserFocus(id, 15000);
    const handle = await this.ensureTabLaunched(id);
    const page = handle.page;
    const settings = getSettings();
    const tab = getBrowserTab(id);

    if (action === 'back') {
      await page.goBack({ waitUntil: 'domcontentloaded', timeout: 15000 }).catch(() => null);
    } else if (action === 'forward') {
      await page.goForward({ waitUntil: 'domcontentloaded', timeout: 15000 }).catch(() => null);
    } else if (action === 'reload') {
      const shouldRotateUa =
        (tab ? tab.auto_rotate_ua !== 0 : true) && settings.autoRotateUaOnRefresh;
      if (shouldRotateUa) {
        await this.rotateTabUserAgent(id, false);
      }
      let proxySwapped = false;
      if (settings.autoRotateProxyOnRefresh) {
        const rotated = await this.rotateTabProxy(id).catch(() => null);
        if (rotated && rotated.proxy_url !== tab?.proxy_url) {
          proxySwapped = true;
        }
      }
      if (!proxySwapped) {
        await page.reload({ waitUntil: 'domcontentloaded', timeout: 25000 }).catch(() => null);
      }
    } else if (action === 'home') {
      const homeUrl = normalizePublicHttpUrl(
        settings.defaultStartUrl || 'https://browserleaks.com/ip'
      );
      await page.goto(homeUrl, { waitUntil: 'domcontentloaded', timeout: 25000 }).catch(() => null);
    } else if (action === 'goto' && url) {
      const target = normalizeBrowserInputUrl(url);
      await page.goto(target, { waitUntil: 'domcontentloaded', timeout: 25000 }).catch(() => null);
    }

    handle.lastUrl = page.url() || handle.lastUrl;
    if (handle.lastUrl && handle.lastUrl !== 'about:blank') {
      db.prepare('UPDATE browser_tabs SET url = ?, updated_at = ? WHERE id = ?').run(
        handle.lastUrl,
        Date.now(),
        id
      );
    }
    if (!handle.screencastActive) {
      await this.captureSnapshotFrame(id).catch(() => null);
    }
    eventBus.emitEvent({
      type: 'browser:state',
      payload: { id, url: handle.lastUrl },
    });
    return handle.lastUrl;
  }

  async checkTabIp(id: string): Promise<{
    ip: string | null;
    country: string | null;
    countryCode: string | null;
    proxyUrl: string | null;
  }> {
    const tab = getBrowserTab(id);
    if (!tab) throw new Error('Browser tab not found.');
    const handle = await this.ensureTabLaunched(id);

    let ip: string | null = null;
    let country: string | null = null;
    let countryCode: string | null = null;

    // Primary lookup with country info via ipwho.is
    try {
      const res = await handle.context.request.get('https://ipwho.is/', { timeout: 8000 });
      if (res.ok()) {
        const json = (await res.json()) as {
          success?: boolean;
          ip?: string;
          country?: string;
          country_code?: string;
        };
        if (json.ip) ip = json.ip.trim();
        if (json.country) country = json.country.trim();
        if (json.country_code) countryCode = json.country_code.trim().toUpperCase();
      }
    } catch {
      // fallback below
    }

    // Fallback: api.ipify.org + ipapi.co
    if (!ip) {
      try {
        const res = await handle.context.request.get('https://api.ipify.org?format=json', {
          timeout: 8000,
        });
        if (res.ok()) {
          const json = (await res.json()) as { ip?: string };
          if (json.ip) ip = json.ip.trim();
        }
      } catch {
        // ignore
      }
    }

    if (ip && !country) {
      try {
        const res = await handle.context.request.get(`https://ipapi.co/${encodeURIComponent(ip)}/json/`, {
          timeout: 6000,
        });
        if (res.ok()) {
          const json = (await res.json()) as { country_name?: string; country_code?: string };
          if (json.country_name) country = json.country_name.trim();
          if (json.country_code) countryCode = json.country_code.trim().toUpperCase();
        }
      } catch {
        // ignore
      }
    }

    if (ip) {
      db.prepare(
        'UPDATE browser_tabs SET resolved_ip = ?, resolved_country = ?, resolved_country_code = ?, updated_at = ? WHERE id = ?'
      ).run(ip, country, countryCode, Date.now(), id);
      if (tab.proxy_url) {
        const countryLabel = countryCode && country ? `${countryCode} · ${country}` : country || null;
        db.prepare(
          "UPDATE proxy_pool SET last_ip = ?, last_country = ?, country_code = COALESCE(?, country_code), status = 'active' WHERE raw_url = ?"
        ).run(ip, countryLabel, countryCode, tab.proxy_url);
      }
      eventBus.emitEvent({ type: 'snapshot:update', payload: { reason: 'ip_checked', id } });
    }
    return { ip, country, countryCode, proxyUrl: tab.proxy_url };
  }

  private friendlyProxyError(rawErr: unknown): string {
    const msg = rawErr instanceof Error ? rawErr.message : String(rawErr || 'Proxy unreachable');
    if (/ERR_CERT_AUTHORITY_INVALID|ERR_CERT_|certificate has expired|unable to verify/i.test(msg)) {
      return 'This proxy intercepted the HTTPS certificate (unsafe/MITM proxy). Try another proxy from the pool or use a private HTTPS proxy.';
    }
    if (/ERR_CONNECTION_CLOSED|ERR_EMPTY_RESPONSE/i.test(msg)) {
      return 'Proxy closed the connection (wrong protocol HTTP/SOCKS5 or proxy does not support HTTPS sites).';
    }
    if (/ERR_CONNECTION_REFUSED|ERR_CONNECTION_FAILED|ERR_PROXY_CONNECTION_FAILED/i.test(msg)) {
      return 'Proxy connection failed (server is offline, blocked, or wrong IP:Port).';
    }
    if (/Timeout|timed out/i.test(msg)) {
      return 'Proxy timed out — this public server is too slow or offline. Try another proxy.';
    }
    return msg.split('\n')[0].slice(0, 180);
  }

  private isSafePublicProxyHost(serverUrl: string): boolean {
    try {
      const u = new URL(serverUrl);
      const host = u.hostname.toLowerCase();
      if (
        !host ||
        host === 'localhost' ||
        host === '0.0.0.0' ||
        host === '::1' ||
        /^127\./.test(host) ||
        /^10\./.test(host) ||
        /^169\.254\./.test(host) ||
        /^192\.168\./.test(host) ||
        /^172\.(1[6-9]|2\d|3[01])\./.test(host)
      ) {
        return false;
      }
      return true;
    } catch {
      return false;
    }
  }

  private tcpCheckProxy(host: string, port: number, timeoutMs = 1200): Promise<boolean> {
    return new Promise((resolve) => {
      const socket = new net.Socket();
      let settled = false;
      const done = (ok: boolean) => {
        if (settled) return;
        settled = true;
        try {
          socket.destroy();
        } catch {
          // ignore
        }
        resolve(ok);
      };
      socket.setTimeout(timeoutMs);
      socket.once('connect', () => done(true));
      socket.once('timeout', () => done(false));
      socket.once('error', () => done(false));
      try {
        socket.connect(port, host);
      } catch {
        done(false);
      }
    });
  }

  private curlStrictHttpsCheck(
    serverUrl: string,
    username?: string,
    password?: string,
    timeoutSec = 5
  ): Promise<{ ok: boolean; ip: string | null; error?: string }> {
    return new Promise((resolve) => {
      const curlProxy = serverUrl.startsWith('socks5://')
        ? serverUrl.replace(/^socks5:\/\//, 'socks5h://')
        : serverUrl;
      const args = [
        '-sS',
        '-m',
        String(timeoutSec),
        '--connect-timeout',
        '3',
        '--proxy',
        curlProxy,
      ];
      if (username) {
        args.push('--proxy-user', `${username}:${password || ''}`);
      }
      // STRICT TLS: NEVER pass -k / --insecure so MITM proxies are rejected immediately
      args.push('https://api.ipify.org?format=json');

      execFile('curl', args, { timeout: (timeoutSec + 2) * 1000 }, (err, stdout, stderr) => {
        if (err) {
          const msg = (stderr || err.message || 'TLS/proxy check failed').trim().slice(0, 180);
          resolve({ ok: false, ip: null, error: msg });
          return;
        }
        try {
          const parsed = JSON.parse(String(stdout || '{}')) as { ip?: string };
          if (parsed.ip && typeof parsed.ip === 'string' && parsed.ip.trim()) {
            resolve({ ok: true, ip: parsed.ip.trim() });
            return;
          }
          resolve({ ok: false, ip: null, error: 'Proxy returned unexpected response.' });
        } catch {
          resolve({ ok: false, ip: null, error: 'Proxy returned invalid JSON.' });
        }
      });
    });
  }

  private async enrichIpGeo(ip: string): Promise<{ country: string | null; countryCode: string | null }> {
    try {
      const geoRes = await fetch(`http://ip-api.com/json/${encodeURIComponent(ip)}`, {
        signal: AbortSignal.timeout(4000),
      });
      if (geoRes.ok) {
        const geo = (await geoRes.json()) as { country?: string; countryCode?: string };
        return {
          country: geo.country ? geo.country.trim() : null,
          countryCode: geo.countryCode ? geo.countryCode.trim().toUpperCase() : null,
        };
      }
    } catch {
      // optional metadata enrichment
    }
    return { country: null, countryCode: null };
  }

  private buildCandidateServers(parsed: ParsedProxyConfig): string[] {
    const candidates = [parsed.server];
    if (!parsed.username && !parsed.password) {
      if (parsed.server.startsWith('http://')) {
        candidates.push(parsed.server.replace(/^http:\/\//, 'socks5://'));
      } else if (parsed.server.startsWith('socks5://')) {
        candidates.push(parsed.server.replace(/^socks5:\/\//, 'http://'));
      }
    }
    return candidates;
  }

  private async verifyWithChromiumPage(
    browser: Browser,
    server: string,
    parsed: ParsedProxyConfig
  ): Promise<boolean> {
    let ctx: BrowserContext | null = null;
    let tlsPage: Page | null = null;
    try {
      ctx = await browser.newContext({
        proxy: {
          server,
          ...(parsed.username ? { username: parsed.username } : {}),
          ...(parsed.password ? { password: parsed.password } : {}),
        },
      });
      tlsPage = await ctx.newPage();
      await tlsPage.goto('https://browserleaks.com/ip', {
        waitUntil: 'commit',
        timeout: 9000,
      });
      return true;
    } catch {
      return false;
    } finally {
      if (tlsPage) await tlsPage.close().catch(() => null);
      if (ctx) await ctx.close().catch(() => null);
    }
  }

  private async fastVerifyProxyCandidate(
    parsed: ParsedProxyConfig
  ): Promise<{ ok: boolean; server: string | null; ip: string | null; error?: string }> {
    let host = '';
    let port = 0;
    try {
      const u = new URL(parsed.server);
      host = u.hostname;
      port = Number(u.port || (u.protocol === 'https:' ? 443 : 80));
    } catch {
      return { ok: false, server: null, ip: null, error: 'Invalid proxy URL.' };
    }
    if (!host || !Number.isFinite(port) || port <= 0) {
      return { ok: false, server: null, ip: null, error: 'Invalid proxy host or port.' };
    }

    // Stage 1: Fast TCP reachability check (1.2s)
    const tcpAlive = await this.tcpCheckProxy(host, port, 1200);
    if (!tcpAlive) {
      return { ok: false, server: null, ip: null, error: 'TCP connection timed out (proxy offline).' };
    }

    // Stage 2: Fast strict TLS HTTPS check via curl (no -k, rejects MITM immediately)
    let lastError = 'Proxy failed strict HTTPS verification.';
    for (const server of this.buildCandidateServers(parsed)) {
      const curlRes = await this.curlStrictHttpsCheck(server, parsed.username, parsed.password, 5);
      if (curlRes.ok && curlRes.ip) {
        return { ok: true, server, ip: curlRes.ip };
      }
      if (curlRes.error) {
        lastError = curlRes.error;
      }
    }
    return { ok: false, server: null, ip: null, error: lastError };
  }

  private markProxyVerified(
    pxId: string,
    originalRawUrl: string,
    originalProto: string,
    parsed: ParsedProxyConfig,
    verifiedServer: string,
    ip: string,
    country: string | null,
    countryCode: string | null
  ): { country: string | null; countryCode: string | null; rawUrl: string } {
    const finalCountry =
      country || (countryCode ? SUPPORTED_COUNTRY_LABELS[countryCode] || countryCode : null);
    const countryLabel =
      countryCode && finalCountry ? `${countryCode} · ${finalCountry}` : finalCountry || null;
    const proto = verifiedServer.split('://')[0] || originalProto;
    const nextRawUrl =
      !parsed.username && !parsed.password && verifiedServer !== parsed.server
        ? verifiedServer
        : originalRawUrl;
    db.prepare(
      "UPDATE proxy_pool SET raw_url = ?, protocol = ?, last_ip = ?, last_country = ?, country_code = ?, status = 'active', https_verified = 1 WHERE id = ?"
    ).run(nextRawUrl, proto, ip, countryLabel, countryCode, pxId);
    return { country: finalCountry, countryCode, rawUrl: nextRawUrl };
  }

  async checkProxyHealth(proxyId: string): Promise<{
    id: string;
    ok: boolean;
    ip: string | null;
    country: string | null;
    countryCode: string | null;
    error?: string;
  }> {
    const px = getProxyById(proxyId);
    if (!px) throw new Error('Proxy not found.');
    const parsed = parseProxyUrl(px.raw_url);
    if (!parsed) throw new Error('Invalid proxy format.');
    if (!this.isSafePublicProxyHost(parsed.server)) {
      db.prepare("UPDATE proxy_pool SET status = 'error', https_verified = 0 WHERE id = ?").run(px.id);
      return {
        id: px.id,
        ok: false,
        ip: null,
        country: null,
        countryCode: null,
        error: 'Private or loopback proxy addresses are blocked.',
      };
    }

    // Stages 1 & 2: Fast TCP + strict curl HTTPS check (no Chromium launch on dead/MITM proxies!)
    const fast = await this.fastVerifyProxyCandidate(parsed);
    if (!fast.ok || !fast.server || !fast.ip) {
      db.prepare("UPDATE proxy_pool SET status = 'error', https_verified = 0 WHERE id = ?").run(px.id);
      return {
        id: px.id,
        ok: false,
        ip: null,
        country: null,
        countryCode: null,
        error: this.friendlyProxyError(fast.error || 'Proxy failed strict HTTPS verification.'),
      };
    }

    // Stage 3: Verify real Chromium TLS handshake to browserleaks.com/ip
    const executablePath = this.resolveChromiumExecutable();
    const browser = await chromium.launch({
      headless: true,
      ...(executablePath ? { executablePath } : {}),
      args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
    });
    try {
      const tlsOk = await this.verifyWithChromiumPage(browser, fast.server, parsed);
      if (!tlsOk) {
        db.prepare("UPDATE proxy_pool SET status = 'error', https_verified = 0 WHERE id = ?").run(px.id);
        return {
          id: px.id,
          ok: false,
          ip: null,
          country: null,
          countryCode: null,
          error: 'Chromium TLS check to browserleaks.com/ip failed (possible MITM or slow proxy).',
        };
      }
      const geo = await this.enrichIpGeo(fast.ip);
      const saved = this.markProxyVerified(
        px.id,
        px.raw_url,
        px.protocol,
        parsed,
        fast.server,
        fast.ip,
        geo.country,
        geo.countryCode
      );
      return { id: px.id, ok: true, ip: fast.ip, country: saved.country, countryCode: saved.countryCode };
    } finally {
      await browser.close().catch(() => null);
    }
  }

  private safeParseProxy(rawUrl: string): ParsedProxyConfig | null {
    try {
      return parseProxyUrl(rawUrl);
    } catch {
      return null;
    }
  }

  async checkAllProxies(): Promise<Array<{ id: string; ok: boolean; ip: string | null; countryCode: string | null }>> {
    const all = listProxies().slice(0, 60);
    const outMap = new Map<string, { id: string; ok: boolean; ip: string | null; countryCode: string | null }>();

    // Stage 1: Parallel TCP pre-screen
    const tcpChecked = await Promise.all(
      all.map(async (px) => {
        const parsed = this.safeParseProxy(px.raw_url);
        if (!parsed || !this.isSafePublicProxyHost(parsed.server)) {
          return { px, parsed: null as ParsedProxyConfig | null, alive: false };
        }
        try {
          const u = new URL(parsed.server);
          const port = Number(u.port || (u.protocol === 'https:' ? 443 : 80));
          const alive = await this.tcpCheckProxy(u.hostname, port, 1200);
          return { px, parsed, alive };
        } catch {
          return { px, parsed: null as ParsedProxyConfig | null, alive: false };
        }
      })
    );

    const aliveList: Array<{ px: (typeof all)[number]; parsed: ParsedProxyConfig }> = [];
    for (const item of tcpChecked) {
      if (!item.alive || !item.parsed) {
        db.prepare("UPDATE proxy_pool SET status = 'error', https_verified = 0 WHERE id = ?").run(item.px.id);
        outMap.set(item.px.id, { id: item.px.id, ok: false, ip: null, countryCode: null });
      } else {
        aliveList.push({ px: item.px, parsed: item.parsed });
      }
    }

    // Stage 2: Strict curl HTTPS check in batches of 8
    const curlPassed: Array<{ px: (typeof all)[number]; parsed: ParsedProxyConfig; server: string; ip: string }> = [];
    for (let i = 0; i < aliveList.length; i += 8) {
      const batch = aliveList.slice(i, i + 8);
      const settled = await Promise.all(
        batch.map(async (item) => {
          for (const server of this.buildCandidateServers(item.parsed)) {
            const c = await this.curlStrictHttpsCheck(server, item.parsed.username, item.parsed.password, 5);
            if (c.ok && c.ip) {
              return { ...item, ok: true as const, server, ip: c.ip };
            }
          }
          return { ...item, ok: false as const, server: null, ip: null };
        })
      );
      for (const s of settled) {
        if (s.ok && s.server && s.ip) {
          curlPassed.push({ px: s.px, parsed: s.parsed, server: s.server, ip: s.ip });
        } else {
          db.prepare("UPDATE proxy_pool SET status = 'error', https_verified = 0 WHERE id = ?").run(s.px.id);
          outMap.set(s.px.id, { id: s.px.id, ok: false, ip: null, countryCode: null });
        }
      }
    }

    // Stage 3: Single shared Chromium instance verifies all strict-curl winners
    if (curlPassed.length > 0) {
      const executablePath = this.resolveChromiumExecutable();
      const browser = await chromium.launch({
        headless: true,
        ...(executablePath ? { executablePath } : {}),
        args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
      });
      try {
        for (const item of curlPassed) {
          const tlsOk = await this.verifyWithChromiumPage(browser, item.server, item.parsed);
          if (!tlsOk) {
            db.prepare("UPDATE proxy_pool SET status = 'error', https_verified = 0 WHERE id = ?").run(item.px.id);
            outMap.set(item.px.id, { id: item.px.id, ok: false, ip: null, countryCode: null });
            continue;
          }
          const geo = await this.enrichIpGeo(item.ip);
          const saved = this.markProxyVerified(
            item.px.id,
            item.px.raw_url,
            item.px.protocol,
            item.parsed,
            item.server,
            item.ip,
            geo.country,
            geo.countryCode
          );
          outMap.set(item.px.id, {
            id: item.px.id,
            ok: true,
            ip: item.ip,
            countryCode: saved.countryCode,
          });
        }
      } finally {
        await browser.close().catch(() => null);
      }
    }

    eventBus.emitEvent({ type: 'snapshot:update', payload: { reason: 'proxies_checked' } });
    return all.map(
      (px) => outMap.get(px.id) || { id: px.id, ok: false, ip: null, countryCode: null }
    );
  }

  async findWorkingHttpsProxy(preferredCountry?: string | null): Promise<{
    ok: boolean;
    proxy: { id: string; raw_url: string; ip: string; country: string | null; countryCode: string | null } | null;
    scanned: number;
  }> {
    const want = preferredCountry ? normalizeCountryCode(preferredCountry) : 'RANDOM';
    const all = listProxies();
    const sorted = [...all].sort((a, b) => {
      const aMatch = want !== 'RANDOM' && a.country_code === want ? 0 : 1;
      const bMatch = want !== 'RANDOM' && b.country_code === want ? 0 : 1;
      if (aMatch !== bMatch) return aMatch - bMatch;
      const rank = (p: typeof a) =>
        p.https_verified === 1 ? 0 : p.status === 'ready' ? 1 : p.status === 'active' ? 2 : 3;
      return rank(a) - rank(b);
    });
    const candidates = sorted.slice(0, 100);
    let scanned = 0;

    // Stage 1: Fast parallel TCP check across up to 100 candidates
    const tcpAlive: Array<{ px: (typeof candidates)[number]; parsed: ParsedProxyConfig }> = [];
    for (let i = 0; i < candidates.length; i += 25) {
      const chunk = candidates.slice(i, i + 25);
      const checked = await Promise.all(
        chunk.map(async (px) => {
          const parsed = this.safeParseProxy(px.raw_url);
          if (!parsed || !this.isSafePublicProxyHost(parsed.server)) return null;
          try {
            const u = new URL(parsed.server);
            const port = Number(u.port || (u.protocol === 'https:' ? 443 : 80));
            const alive = await this.tcpCheckProxy(u.hostname, port, 1200);
            return alive ? { px, parsed } : null;
          } catch {
            return null;
          }
        })
      );
      for (const item of checked) {
        if (item) tcpAlive.push(item);
      }
      if (tcpAlive.length >= 24) break;
    }

    scanned = candidates.length;
    if (tcpAlive.length === 0) {
      eventBus.emitEvent({ type: 'snapshot:update', payload: { reason: 'proxies_checked' } });
      return { ok: false, proxy: null, scanned };
    }

    // Stage 2 + 3: Strict curl HTTPS check in batches of 8, verify winner with single shared Chromium instance
    const executablePath = this.resolveChromiumExecutable();
    let browser: Browser | null = null;
    try {
      for (let i = 0; i < tcpAlive.length; i += 8) {
        const batch = tcpAlive.slice(i, i + 8);
        const settled = await Promise.all(
          batch.map(async (item) => {
            for (const server of this.buildCandidateServers(item.parsed)) {
              const c = await this.curlStrictHttpsCheck(server, item.parsed.username, item.parsed.password, 5);
              if (c.ok && c.ip) {
                return { ...item, server, ip: c.ip };
              }
            }
            db.prepare("UPDATE proxy_pool SET status = 'error', https_verified = 0 WHERE id = ?").run(item.px.id);
            return null;
          })
        );
        const curlHits = settled.filter(Boolean) as Array<{
          px: (typeof candidates)[number];
          parsed: ParsedProxyConfig;
          server: string;
          ip: string;
        }>;
        if (curlHits.length === 0) continue;

        if (!browser) {
          browser = await chromium.launch({
            headless: true,
            ...(executablePath ? { executablePath } : {}),
            args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
          });
        }
        for (const hit of curlHits) {
          const tlsOk = await this.verifyWithChromiumPage(browser, hit.server, hit.parsed);
          if (!tlsOk) {
            db.prepare("UPDATE proxy_pool SET status = 'error', https_verified = 0 WHERE id = ?").run(hit.px.id);
            continue;
          }
          const geo = await this.enrichIpGeo(hit.ip);
          const saved = this.markProxyVerified(
            hit.px.id,
            hit.px.raw_url,
            hit.px.protocol,
            hit.parsed,
            hit.server,
            hit.ip,
            geo.country,
            geo.countryCode
          );
          eventBus.emitEvent({ type: 'snapshot:update', payload: { reason: 'working_proxy_found' } });
          return {
            ok: true,
            scanned,
            proxy: {
              id: hit.px.id,
              raw_url: saved.rawUrl,
              ip: hit.ip,
              country: saved.country,
              countryCode: saved.countryCode,
            },
          };
        }
      }
    } finally {
      if (browser) await browser.close().catch(() => null);
    }

    eventBus.emitEvent({ type: 'snapshot:update', payload: { reason: 'proxies_checked' } });
    return { ok: false, proxy: null, scanned };
  }

  async autoSyncAndFindWorkingProxies(
    preferredSource?: string,
    preferredCountry?: string | null
  ): Promise<{
    ok: boolean;
    foundCount: number;
    scannedSources: string[];
    testedCount: number;
    proxies: Array<{ id: string; raw_url: string; ip: string; country: string | null; countryCode: string | null }>;
  }> {
    const src = String(preferredSource || 'all').toLowerCase();
    const country = preferredCountry ? normalizeCountryCode(preferredCountry) : 'RANDOM';
    const sources: Array<{ label: string; url: string; defaultProto: string }> = [];

    if (country !== 'RANDOM' && (src === 'iplocate' || src === 'all')) {
      sources.push({
        label: `iplocate:${country}`,
        url: `https://raw.githubusercontent.com/iplocate/free-proxy-list/main/countries/${country}/proxies.txt`,
        defaultProto: 'socks5',
      });
    }
    if (src === 'monosans' || src === 'all') {
      sources.push({
        label: 'monosans:socks5',
        url: 'https://raw.githubusercontent.com/monosans/proxy-list/main/proxies/socks5.txt',
        defaultProto: 'socks5',
      });
      sources.push({
        label: 'monosans:http',
        url: 'https://raw.githubusercontent.com/monosans/proxy-list/main/proxies/http.txt',
        defaultProto: 'http',
      });
    }
    if (src === 'thespeedx' || src === 'all') {
      sources.push({
        label: 'thespeedx:socks5',
        url: 'https://raw.githubusercontent.com/TheSpeedX/PROXY-List/master/socks5.txt',
        defaultProto: 'socks5',
      });
    }
    if (src === 'iplocate' || src === 'all') {
      sources.push({
        label: 'iplocate:socks5',
        url: 'https://raw.githubusercontent.com/iplocate/free-proxy-list/main/protocols/socks5.txt',
        defaultProto: 'socks5',
      });
      sources.push({
        label: 'iplocate:https',
        url: 'https://raw.githubusercontent.com/iplocate/free-proxy-list/main/protocols/https.txt',
        defaultProto: 'http',
      });
    }
    if (sources.length === 0) {
      sources.push({
        label: 'monosans:socks5',
        url: 'https://raw.githubusercontent.com/monosans/proxy-list/main/proxies/socks5.txt',
        defaultProto: 'socks5',
      });
    }

    const scannedSources: string[] = [];
    const rawLines: string[] = [];
    const seen = new Set<string>();

    const fetchedLists = await Promise.all(
      sources.map(async (s) => {
        try {
          const res = await fetch(s.url, {
            headers: { 'User-Agent': 'AuraGrid-ProxySync' },
            signal: AbortSignal.timeout(10_000),
          });
          if (!res.ok) return null;
          const text = await res.text();
          return { s, lines: text.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#')) };
        } catch {
          return null;
        }
      })
    );

    for (const entry of fetchedLists) {
      if (!entry || entry.lines.length === 0) continue;
      scannedSources.push(entry.s.label);
      // Take top 60 entries per source for fast diverse screening
      const sample = entry.lines.slice(0, 60);
      for (const line of sample) {
        const normalized = line.includes('://') ? line : `${entry.s.defaultProto}://${line}`;
        if (!seen.has(normalized)) {
          seen.add(normalized);
          rawLines.push(normalized);
        }
      }
    }

    const candidates: Array<{ rawUrl: string; parsed: ParsedProxyConfig; host: string; port: number }> = [];
    for (const rawUrl of rawLines.slice(0, 120)) {
      const parsed = this.safeParseProxy(rawUrl);
      if (!parsed || !this.isSafePublicProxyHost(parsed.server)) continue;
      try {
        const u = new URL(parsed.server);
        const port = Number(u.port || (u.protocol === 'https:' ? 443 : 80));
        if (u.hostname && port > 0) {
          candidates.push({ rawUrl, parsed, host: u.hostname, port });
        }
      } catch {
        // skip invalid
      }
    }

    // Stage 1: Fast parallel TCP check (1.2s)
    const tcpAlive: typeof candidates = [];
    for (let i = 0; i < candidates.length; i += 30) {
      const chunk = candidates.slice(i, i + 30);
      const checked = await Promise.all(
        chunk.map(async (c) => ((await this.tcpCheckProxy(c.host, c.port, 1200)) ? c : null))
      );
      for (const item of checked) {
        if (item) tcpAlive.push(item);
      }
      if (tcpAlive.length >= 36) break;
    }

    // Stage 2: Strict curl HTTPS check (batches of 8, max 32 tested)
    const curlWinners: Array<{ rawUrl: string; parsed: ParsedProxyConfig; server: string; ip: string }> = [];
    const curlPool = tcpAlive.slice(0, 32);
    for (let i = 0; i < curlPool.length; i += 8) {
      const batch = curlPool.slice(i, i + 8);
      const settled = await Promise.all(
        batch.map(async (item) => {
          for (const server of this.buildCandidateServers(item.parsed)) {
            const c = await this.curlStrictHttpsCheck(server, item.parsed.username, item.parsed.password, 5);
            if (c.ok && c.ip) {
              return { rawUrl: item.rawUrl, parsed: item.parsed, server, ip: c.ip };
            }
          }
          return null;
        })
      );
      for (const hit of settled) {
        if (hit) curlWinners.push(hit);
      }
      if (curlWinners.length >= 5) break;
    }

    // Stage 3: Verify up to 3 clean winners with single shared Chromium instance on browserleaks.com/ip
    const verifiedProxies: Array<{
      id: string;
      raw_url: string;
      ip: string;
      country: string | null;
      countryCode: string | null;
    }> = [];

    if (curlWinners.length > 0) {
      const executablePath = this.resolveChromiumExecutable();
      const browser = await chromium.launch({
        headless: true,
        ...(executablePath ? { executablePath } : {}),
        args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
      });
      try {
        for (const win of curlWinners) {
          if (verifiedProxies.length >= 3) break;
          const tlsOk = await this.verifyWithChromiumPage(browser, win.server, win.parsed);
          if (!tlsOk) continue;
          const geo = await this.enrichIpGeo(win.ip);
          const tagCountry = country !== 'RANDOM' ? country : geo.countryCode;
          // Insert or reuse existing row in proxy_pool
          addBulkProxies(win.server, tagCountry);
          const matched = listProxies().find((p) => p.raw_url === win.server);
          if (matched) {
            const saved = this.markProxyVerified(
              matched.id,
              matched.raw_url,
              matched.protocol,
              win.parsed,
              win.server,
              win.ip,
              geo.country,
              geo.countryCode
            );
            verifiedProxies.push({
              id: matched.id,
              raw_url: saved.rawUrl,
              ip: win.ip,
              country: saved.country,
              countryCode: saved.countryCode,
            });
          }
        }
      } finally {
        await browser.close().catch(() => null);
      }
    }

    eventBus.emitEvent({ type: 'snapshot:update', payload: { reason: 'auto_proxies_found' } });
    return {
      ok: verifiedProxies.length > 0,
      foundCount: verifiedProxies.length,
      scannedSources,
      testedCount: candidates.length,
      proxies: verifiedProxies,
    };
  }

  async checkBrowserLeaksPreview(proxyUrl?: string | null): Promise<{
    ok: boolean;
    screenshot: string | null;
    ip: string | null;
    country: string | null;
    countryCode: string | null;
    usedProxy: string | null;
    error?: string;
  }> {
    const trimmed = (proxyUrl || '').trim();
    let parsedProxy: ParsedProxyConfig | null = null;
    if (trimmed) {
      parsedProxy = parseProxyUrl(trimmed);
      if (parsedProxy && !this.isSafePublicProxyHost(parsedProxy.server)) {
        throw new Error('Private or loopback proxy addresses are blocked.');
      }
    }

    const candidates: Array<ParsedProxyConfig | null> = [];
    if (parsedProxy) {
      candidates.push(parsedProxy);
      if (!parsedProxy.username && !parsedProxy.password) {
        if (parsedProxy.server.startsWith('http://')) {
          candidates.push({ server: parsedProxy.server.replace(/^http:\/\//, 'socks5://') });
        } else if (parsedProxy.server.startsWith('socks5://')) {
          candidates.push({ server: parsedProxy.server.replace(/^socks5:\/\//, 'http://') });
        }
      }
    } else {
      candidates.push(null);
    }

    await this.acquireLaunchSlot();
    const executablePath = this.resolveChromiumExecutable();
    let browser: Awaited<ReturnType<typeof chromium.launch>> | null = null;
    try {
      browser = await chromium.launch({
        headless: true,
        ...(executablePath ? { executablePath } : {}),
        args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
      });

      let lastErr: unknown = null;
      for (const candidate of candidates) {
        let ctx: BrowserContext | null = null;
        try {
          ctx = await browser.newContext({
            viewport: { width: 412, height: 820 },
            isMobile: true,
            hasTouch: true,
            userAgent:
              'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
            ...(candidate
              ? {
                  proxy: {
                    server: candidate.server,
                    ...(candidate.username ? { username: candidate.username } : {}),
                    ...(candidate.password ? { password: candidate.password } : {}),
                  },
                }
              : {}),
          });

          let ip: string | null = null;
          let country: string | null = null;
          let countryCode: string | null = null;

          try {
            const res = await ctx.request.get('https://ipwho.is/', { timeout: 8000 });
            if (res.ok()) {
              const json = (await res.json()) as {
                ip?: string;
                country?: string;
                country_code?: string;
              };
              if (json.ip) ip = json.ip.trim();
              if (json.country) country = json.country.trim();
              if (json.country_code) countryCode = json.country_code.trim().toUpperCase();
            }
          } catch {
            // fallback below
          }

          if (!ip) {
            try {
              const res = await ctx.request.get('https://api.ipify.org?format=json', { timeout: 7000 });
              if (res.ok()) {
                const json = (await res.json()) as { ip?: string };
                if (json.ip) ip = json.ip.trim();
              }
            } catch {
              // ignore
            }
          }

          if (ip && !countryCode) {
            try {
              const geoRes = await fetch(`http://ip-api.com/json/${encodeURIComponent(ip)}`, {
                signal: AbortSignal.timeout(4000),
              });
              if (geoRes.ok) {
                const geo = (await geoRes.json()) as { country?: string; countryCode?: string };
                if (geo.country) country = geo.country.trim();
                if (geo.countryCode) countryCode = geo.countryCode.trim().toUpperCase();
              }
            } catch {
              // ignore
            }
          }

          const page = await ctx.newPage();
          await page.goto('https://browserleaks.com/ip', {
            waitUntil: 'domcontentloaded',
            timeout: 18_000,
          });
          await page.waitForTimeout(2000);
          const buf = await page.screenshot({ type: 'jpeg', quality: 80, fullPage: false });
          return {
            ok: true,
            screenshot: buf.toString('base64'),
            ip,
            country,
            countryCode,
            usedProxy: candidate ? candidate.server : null,
          };
        } catch (err) {
          lastErr = err;
        } finally {
          if (ctx) await ctx.close().catch(() => null);
        }
      }

      return {
        ok: false,
        screenshot: null,
        ip: null,
        country: null,
        countryCode: null,
        usedProxy: parsedProxy ? parsedProxy.server : null,
        error: this.friendlyProxyError(lastErr),
      };
    } finally {
      if (browser) {
        await browser.close().catch(() => null);
      }
      this.releaseLaunchSlot();
    }
  }

  async setTabProxy(id: string, proxyUrl: string | null): Promise<{ proxyUrl: string | null }> {
    const tab = getBrowserTab(id);
    if (!tab) throw new Error('Browser tab not found.');

    const trimmed = (proxyUrl || '').trim();
    if (trimmed) {
      parseProxyUrl(trimmed);
    }
    const cleanProxy = trimmed || null;

    db.prepare(
      'UPDATE browser_tabs SET proxy_url = ?, resolved_ip = NULL, resolved_country = NULL, resolved_country_code = NULL, updated_at = ? WHERE id = ?'
    ).run(cleanProxy, Date.now(), id);

    const wasAlive = this.isBrowserAlive(id);
    if (wasAlive) {
      await this.closeHandleOnly(id);
      await this.ensureTabLaunched(id);
    }

    setTimeout(() => {
      this.checkTabIp(id).catch(() => null);
    }, 1400);

    eventBus.emitEvent({ type: 'snapshot:update', payload: { reason: 'proxy_updated', id } });
    return { proxyUrl: cleanProxy };
  }

  async updateTabMeta(
    id: string,
    patch: { label?: string; autoRotateUa?: boolean; preferredCountry?: string | null }
  ): Promise<BrowserTabRecord> {
    const tab = getBrowserTab(id);
    if (!tab) throw new Error('Browser tab not found.');

    const nextLabel = patch.label !== undefined ? patch.label.trim() || tab.label : tab.label;
    const nextAuto =
      patch.autoRotateUa !== undefined ? (patch.autoRotateUa ? 1 : 0) : tab.auto_rotate_ua;
    const nextCountry =
      patch.preferredCountry !== undefined
        ? normalizeCountryCode(patch.preferredCountry)
        : tab.preferred_country;

    let nextFpJson = tab.fingerprint_json;
    let nextFp = tab.fingerprint || null;
    if (patch.preferredCountry !== undefined && nextCountry !== 'RANDOM') {
      const localeTz = COUNTRY_LOCALE_MAP[nextCountry];
      if (localeTz && tab.fingerprint) {
        nextFp = {
          ...tab.fingerprint,
          locale: localeTz.locale,
          timezoneId: localeTz.timezoneId,
        };
        nextFpJson = JSON.stringify(nextFp);
      }
    }

    db.prepare(
      'UPDATE browser_tabs SET label = ?, auto_rotate_ua = ?, preferred_country = ?, fingerprint_json = ?, updated_at = ? WHERE id = ?'
    ).run(nextLabel, nextAuto, nextCountry, nextFpJson, Date.now(), id);

    // If a live browser handle exists and country changed, update its active locale header override
    if (patch.preferredCountry !== undefined && nextFp) {
      const handle = this.handles.get(id);
      if (handle && !handle.page.isClosed()) {
        await this.applyFingerprintToHandle(handle, nextFp).catch(() => null);
      }
      eventBus.emitEvent({
        type: 'browser:state',
        payload: { id, url: this.getCurrentUrl(id), userAgent: nextFp.userAgent, fingerprint: nextFp },
      });
    }

    eventBus.emitEvent({ type: 'snapshot:update', payload: { reason: 'tab_meta', id } });
    return { ...(getBrowserTab(id) || tab), alive: this.isBrowserAlive(id) };
  }

  async hibernateTab(id: string) {
    const tab = getBrowserTab(id);
    if (!tab) return;
    await this.closeHandleOnly(id);
    db.prepare('UPDATE browser_tabs SET hibernated = 1, updated_at = ? WHERE id = ?').run(
      Date.now(),
      id
    );
    eventBus.emitEvent({ type: 'snapshot:update', payload: { reason: 'tab_hibernated', id } });
  }

  async hibernateAllIdle(activeId?: string) {
    for (const id of Array.from(this.handles.keys())) {
      if (id !== activeId && !this.focusedIds.has(id)) {
        await this.hibernateTab(id).catch(() => null);
      }
    }
  }

  async wakeTab(id: string) {
    this.boostBrowserFocus(id, 15000);
    await this.ensureTabLaunched(id);
    eventBus.emitEvent({ type: 'snapshot:update', payload: { reason: 'tab_woken', id } });
  }

  async deleteTab(id: string) {
    const tab = getBrowserTab(id);
    await this.closeHandleOnly(id);
    deleteBrowserTabRow(id);
    if (tab?.profile_dir && fs.existsSync(tab.profile_dir)) {
      try {
        fs.rmSync(tab.profile_dir, { recursive: true, force: true });
      } catch {
        // ignore
      }
    }
    eventBus.emitEvent({ type: 'snapshot:update', payload: { reason: 'tab_deleted', id } });
  }

  async dispatchInput(
    id: string,
    evt: RemoteInputEvent,
    returnFrame = false
  ): Promise<{ frame: string | null; url: string | null }> {
    this.boostBrowserFocus(id, 10000);
    let capturedFrame: string | null = null;
    let currentUrl: string | null = null;
    const prev = this.inputQueues.get(id) ?? Promise.resolve();
    const next = prev
      .catch(() => null)
      .then(async () => {
        let handle = this.handles.get(id);
        if (!handle || handle.page.isClosed()) {
          handle = await this.ensureTabLaunched(id).catch(() => undefined);
        }
        if (!handle || handle.page.isClosed()) return;
        const page = handle.page;
        try {
          const vp = page.viewportSize() || {
            width: handle.fingerprint?.isMobile ? 360 : 1280,
            height: handle.fingerprint?.isMobile ? 640 : 800,
          };
          let tx: number | null = null;
          let ty: number | null = null;
          if (typeof evt.nx === 'number' && typeof evt.ny === 'number' && Number.isFinite(evt.nx) && Number.isFinite(evt.ny)) {
            tx = Math.max(0, Math.min(vp.width - 1, Math.round(Math.max(0, Math.min(1, evt.nx)) * vp.width)));
            ty = Math.max(0, Math.min(vp.height - 1, Math.round(Math.max(0, Math.min(1, evt.ny)) * vp.height)));
          } else if (typeof evt.x === 'number' && typeof evt.y === 'number' && Number.isFinite(evt.x) && Number.isFinite(evt.y)) {
            tx = Math.max(0, Math.min(vp.width - 1, Math.round(evt.x)));
            ty = Math.max(0, Math.min(vp.height - 1, Math.round(evt.y)));
          }

          if (evt.type === 'move' && tx !== null && ty !== null) {
            this.pointerPositions.set(id, { x: tx, y: ty });
            await page.mouse.move(tx, ty);
          } else if (evt.type === 'click' && tx !== null && ty !== null) {
            this.pointerPositions.set(id, { x: tx, y: ty });
            // Always fire reliable mouse move + click (works on inputs, buttons, links, overlays in Chromium)
            await page.mouse.move(tx, ty);
            await page.mouse.click(tx, ty, { button: evt.button || 'left', delay: 25 });
            if (handle.fingerprint?.isMobile) {
              // Brief pause for mobile SPA reaction before frame capture
              await new Promise((r) => setTimeout(r, 110));
            }
            if (returnFrame || !handle.screencastActive) {
              capturedFrame = await this.captureSnapshotFrame(id).catch(() => null);
            }
          } else if (evt.type === 'down' && tx !== null && ty !== null) {
            this.pointerPositions.set(id, { x: tx, y: ty });
            await page.mouse.move(tx, ty);
            await page.mouse.down({ button: evt.button || 'left' });
          } else if (evt.type === 'up') {
            await page.mouse.up({ button: evt.button || 'left' });
            if (returnFrame || !handle.screencastActive) {
              capturedFrame = await this.captureSnapshotFrame(id).catch(() => null);
            }
          } else if (evt.type === 'wheel') {
            const pos = this.pointerPositions.get(id);
            if (pos) {
              await page.mouse.move(pos.x, pos.y);
            }
            await page.mouse.wheel(evt.deltaX || 0, evt.deltaY || 0);
            if (returnFrame || !handle.screencastActive) {
              await new Promise((r) => setTimeout(r, 90));
              capturedFrame = await this.captureSnapshotFrame(id).catch(() => null);
            }
          } else if (evt.type === 'keydown' && evt.key) {
            await page.keyboard.down(evt.key);
          } else if (evt.type === 'keyup' && evt.key) {
            await page.keyboard.up(evt.key);
            if (returnFrame || !handle.screencastActive) {
              await new Promise((r) => setTimeout(r, 60));
              capturedFrame = await this.captureSnapshotFrame(id).catch(() => null);
            }
          } else if (evt.type === 'type' && evt.text) {
            await page.keyboard.type(evt.text, { delay: 6 });
            if (returnFrame || !handle.screencastActive) {
              await new Promise((r) => setTimeout(r, 70));
              capturedFrame = await this.captureSnapshotFrame(id).catch(() => null);
            }
          }
          currentUrl = page.url() || handle.lastUrl;
        } catch (err) {
          console.warn(`[BrowserManager] Input error on ${id}:`, err instanceof Error ? err.message : err);
        }
      });
    this.inputQueues.set(id, next);
    await next;
    return { frame: capturedFrame, url: currentUrl };
  }

  async submitPendingFileChooser(id: string, filePaths: string[]) {
    const pending = this.pendingFileChoosers.get(id);
    if (!pending) {
      throw new Error('No active file dialog in this browser tab.');
    }
    this.pendingFileChoosers.delete(id);
    const valid = filePaths.filter((p) => fs.existsSync(p));
    if (valid.length === 0) {
      throw new Error('Uploaded file not found.');
    }
    const chosen = pending.multiple ? valid : [valid[0]];
    await pending.chooser.setFiles(chosen);
    await this.captureSnapshotFrame(id).catch(() => null);
  }

  cancelPendingFileChooser(id: string) {
    this.pendingFileChoosers.delete(id);
  }

  private async closeHandleOnly(id: string) {
    const handle = this.handles.get(id);
    if (!handle) return;
    if (handle.fallbackTimer) clearInterval(handle.fallbackTimer);
    if (handle.cdp) {
      await handle.cdp.detach().catch(() => null);
    }
    this.handles.delete(id);
    await handle.context.close().catch(() => null);
  }

  async restoreTabsOnStartup() {
    const tabs = listBrowserTabs();
    if (tabs.length === 0) {
      return;
    }

    let launched = 0;
    for (const tab of tabs) {
      if (tab.hibernated === 0 && launched < 2) {
        launched++;
        await this.ensureTabLaunched(tab.id).catch(() => null);
      }
    }
    eventBus.emitEvent({ type: 'snapshot:update', payload: { reason: 'startup_restored' } });
  }

  async closeAll() {
    const ids = Array.from(this.handles.keys());
    await Promise.allSettled(ids.map((id) => this.closeHandleOnly(id)));
  }
}

export const browserManager = new BrowserManager();
