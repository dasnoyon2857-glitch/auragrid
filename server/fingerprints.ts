import crypto from 'node:crypto';
import type { BrowserFingerprint, UserAgentCategory, UserAgentPreset } from '../shared/types.ts';
import { pickNextPoolUserAgent } from './db.ts';

interface FingerprintTemplate {
  deviceLabel: string;
  category: UserAgentCategory;
  shortUa: string;
  userAgent: string;
  platform: string;
  secChUa: string;
  secChUaPlatform: string;
  secChUaMobile: boolean;
  isMobile: boolean;
  vendor: string;
  hardwareConcurrency: number;
  deviceMemory: number;
  screenWidth: number;
  screenHeight: number;
  viewportWidth: number;
  viewportHeight: number;
}

const FINGERPRINT_TEMPLATES: FingerprintTemplate[] = [
  // Mozilla Firefox
  {
    deviceLabel: 'Firefox 136 · Windows 11',
    category: 'Firefox',
    shortUa: 'Firefox 136 · Win11',
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:136.0) Gecko/20100101 Firefox/136.0',
    platform: 'Win32',
    secChUa: '',
    secChUaPlatform: '"Windows"',
    secChUaMobile: false,
    isMobile: false,
    vendor: '',
    hardwareConcurrency: 8,
    deviceMemory: 8,
    screenWidth: 1920,
    screenHeight: 1080,
    viewportWidth: 1280,
    viewportHeight: 800,
  },
  {
    deviceLabel: 'Firefox 135 · macOS Sequoia',
    category: 'Firefox',
    shortUa: 'Firefox 135 · macOS',
    userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14.7; rv:135.0) Gecko/20100101 Firefox/135.0',
    platform: 'MacIntel',
    secChUa: '',
    secChUaPlatform: '"macOS"',
    secChUaMobile: false,
    isMobile: false,
    vendor: '',
    hardwareConcurrency: 8,
    deviceMemory: 16,
    screenWidth: 1512,
    screenHeight: 982,
    viewportWidth: 1280,
    viewportHeight: 800,
  },
  {
    deviceLabel: 'Firefox 136 · Ubuntu Linux',
    category: 'Firefox',
    shortUa: 'Firefox 136 · Linux',
    userAgent: 'Mozilla/5.0 (X11; Ubuntu; Linux x86_64; rv:136.0) Gecko/20100101 Firefox/136.0',
    platform: 'Linux x86_64',
    secChUa: '',
    secChUaPlatform: '"Linux"',
    secChUaMobile: false,
    isMobile: false,
    vendor: '',
    hardwareConcurrency: 8,
    deviceMemory: 16,
    screenWidth: 1920,
    screenHeight: 1080,
    viewportWidth: 1280,
    viewportHeight: 800,
  },
  {
    deviceLabel: 'Firefox 136 · Android Mobile',
    category: 'Firefox',
    shortUa: 'Firefox 136 · Android',
    userAgent: 'Mozilla/5.0 (Android 14; Mobile; rv:136.0) Gecko/136.0 Firefox/136.0',
    platform: 'Linux armv8l',
    secChUa: '',
    secChUaPlatform: '"Android"',
    secChUaMobile: true,
    isMobile: true,
    vendor: '',
    hardwareConcurrency: 8,
    deviceMemory: 8,
    screenWidth: 360,
    screenHeight: 640,
    viewportWidth: 360,
    viewportHeight: 640,
  },

  // Android
  {
    deviceLabel: 'Android 15 · Pixel 9 Pro (Chrome 136)',
    category: 'Android',
    shortUa: 'Chrome 136 · Pixel 9',
    userAgent: 'Mozilla/5.0 (Linux; Android 15; Pixel 9 Pro) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.7103.60 Mobile Safari/537.36',
    platform: 'Linux armv8l',
    secChUa: '"Chromium";v="136", "Google Chrome";v="136", "Not.A/Brand";v="99"',
    secChUaPlatform: '"Android"',
    secChUaMobile: true,
    isMobile: true,
    vendor: 'Google Inc.',
    hardwareConcurrency: 8,
    deviceMemory: 8,
    screenWidth: 360,
    screenHeight: 640,
    viewportWidth: 360,
    viewportHeight: 640,
  },
  {
    deviceLabel: 'Android 14 · Pixel 8 (Chrome 135)',
    category: 'Android',
    shortUa: 'Chrome 135 · Pixel 8',
    userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/135.0.7049.100 Mobile Safari/537.36',
    platform: 'Linux armv8l',
    secChUa: '"Google Chrome";v="135", "Not-A.Brand";v="8", "Chromium";v="135"',
    secChUaPlatform: '"Android"',
    secChUaMobile: true,
    isMobile: true,
    vendor: 'Google Inc.',
    hardwareConcurrency: 8,
    deviceMemory: 8,
    screenWidth: 360,
    screenHeight: 640,
    viewportWidth: 360,
    viewportHeight: 640,
  },
  {
    deviceLabel: 'Android 14 · OnePlus 12 (Chrome 134)',
    category: 'Android',
    shortUa: 'Chrome 134 · OnePlus',
    userAgent: 'Mozilla/5.0 (Linux; Android 14; CPH2581) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.6998.135 Mobile Safari/537.36',
    platform: 'Linux armv8l',
    secChUa: '"Chromium";v="134", "Not:A-Brand";v="24", "Google Chrome";v="134"',
    secChUaPlatform: '"Android"',
    secChUaMobile: true,
    isMobile: true,
    vendor: 'Google Inc.',
    hardwareConcurrency: 8,
    deviceMemory: 12,
    screenWidth: 360,
    screenHeight: 640,
    viewportWidth: 360,
    viewportHeight: 640,
  },
  {
    deviceLabel: 'Android 14 · Pixel 7a (Chrome 135)',
    category: 'Android',
    shortUa: 'Chrome 135 · Pixel 7a',
    userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 7a) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/135.0.7049.111 Mobile Safari/537.36',
    platform: 'Linux armv8l',
    secChUa: '"Google Chrome";v="135", "Not-A.Brand";v="8", "Chromium";v="135"',
    secChUaPlatform: '"Android"',
    secChUaMobile: true,
    isMobile: true,
    vendor: 'Google Inc.',
    hardwareConcurrency: 8,
    deviceMemory: 8,
    screenWidth: 360,
    screenHeight: 640,
    viewportWidth: 360,
    viewportHeight: 640,
  },
  {
    deviceLabel: 'Android 14 · Xiaomi 14 (Chrome 134)',
    category: 'Android',
    shortUa: 'Chrome 134 · Xiaomi 14',
    userAgent: 'Mozilla/5.0 (Linux; Android 14; 23127PN0CG) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.6998.108 Mobile Safari/537.36',
    platform: 'Linux armv8l',
    secChUa: '"Chromium";v="134", "Not:A-Brand";v="24", "Google Chrome";v="134"',
    secChUaPlatform: '"Android"',
    secChUaMobile: true,
    isMobile: true,
    vendor: 'Google Inc.',
    hardwareConcurrency: 8,
    deviceMemory: 12,
    screenWidth: 360,
    screenHeight: 640,
    viewportWidth: 360,
    viewportHeight: 640,
  },
  {
    deviceLabel: 'Android 13 · Moto G Power (Chrome 133)',
    category: 'Android',
    shortUa: 'Chrome 133 · Moto G',
    userAgent: 'Mozilla/5.0 (Linux; Android 13; moto g power (2022)) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.6943.137 Mobile Safari/537.36',
    platform: 'Linux armv8l',
    secChUa: '"Chromium";v="133", "Not(A:Brand";v="99", "Google Chrome";v="133"',
    secChUaPlatform: '"Android"',
    secChUaMobile: true,
    isMobile: true,
    vendor: 'Google Inc.',
    hardwareConcurrency: 8,
    deviceMemory: 4,
    screenWidth: 360,
    screenHeight: 640,
    viewportWidth: 360,
    viewportHeight: 640,
  },

  // iPhone (iOS Safari)
  {
    deviceLabel: 'iPhone 16 Pro · iOS 18.3 Safari',
    category: 'iPhone',
    shortUa: 'Safari 18 · iPhone 16',
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_3 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.3 Mobile/15E148 Safari/604.1',
    platform: 'iPhone',
    secChUa: '',
    secChUaPlatform: '"iOS"',
    secChUaMobile: true,
    isMobile: true,
    vendor: 'Apple Computer, Inc.',
    hardwareConcurrency: 6,
    deviceMemory: 8,
    screenWidth: 360,
    screenHeight: 640,
    viewportWidth: 360,
    viewportHeight: 640,
  },
  {
    deviceLabel: 'iPhone 15 · iOS 17.6 Safari',
    category: 'iPhone',
    shortUa: 'Safari 17 · iPhone 15',
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.6 Mobile/15E148 Safari/604.1',
    platform: 'iPhone',
    secChUa: '',
    secChUaPlatform: '"iOS"',
    secChUaMobile: true,
    isMobile: true,
    vendor: 'Apple Computer, Inc.',
    hardwareConcurrency: 6,
    deviceMemory: 6,
    screenWidth: 360,
    screenHeight: 640,
    viewportWidth: 360,
    viewportHeight: 640,
  },
  {
    deviceLabel: 'iPhone 16 Pro Max · Chrome iOS 136',
    category: 'iPhone',
    shortUa: 'CriOS 136 · iPhone 16',
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_3 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/136.0.7103.56 Mobile/15E148 Safari/604.1',
    platform: 'iPhone',
    secChUa: '',
    secChUaPlatform: '"iOS"',
    secChUaMobile: true,
    isMobile: true,
    vendor: 'Apple Computer, Inc.',
    hardwareConcurrency: 6,
    deviceMemory: 8,
    screenWidth: 360,
    screenHeight: 640,
    viewportWidth: 360,
    viewportHeight: 640,
  },

  // Samsung
  {
    deviceLabel: 'Samsung Galaxy S24 Ultra · Samsung Internet 27',
    category: 'Samsung',
    shortUa: 'Samsung 27 · S24 Ultra',
    userAgent: 'Mozilla/5.0 (Linux; Android 14; SM-S928B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/27.0 Chrome/125.0.0.0 Mobile Safari/537.36',
    platform: 'Linux armv8l',
    secChUa: '"Samsung Internet";v="27", "Chromium";v="125", "Not.A/Brand";v="24"',
    secChUaPlatform: '"Android"',
    secChUaMobile: true,
    isMobile: true,
    vendor: 'Google Inc.',
    hardwareConcurrency: 8,
    deviceMemory: 12,
    screenWidth: 360,
    screenHeight: 640,
    viewportWidth: 360,
    viewportHeight: 640,
  },
  {
    deviceLabel: 'Samsung Galaxy S24 · Chrome 136',
    category: 'Samsung',
    shortUa: 'Chrome 136 · S24',
    userAgent: 'Mozilla/5.0 (Linux; Android 14; SM-S921B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.7103.60 Mobile Safari/537.36',
    platform: 'Linux armv8l',
    secChUa: '"Chromium";v="136", "Google Chrome";v="136", "Not.A/Brand";v="99"',
    secChUaPlatform: '"Android"',
    secChUaMobile: true,
    isMobile: true,
    vendor: 'Google Inc.',
    hardwareConcurrency: 8,
    deviceMemory: 8,
    screenWidth: 360,
    screenHeight: 640,
    viewportWidth: 360,
    viewportHeight: 640,
  },
  {
    deviceLabel: 'Samsung Galaxy A55 · Samsung Internet 26',
    category: 'Samsung',
    shortUa: 'Samsung 26 · A55',
    userAgent: 'Mozilla/5.0 (Linux; Android 14; SM-A556B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/26.0 Chrome/122.0.0.0 Mobile Safari/537.36',
    platform: 'Linux armv8l',
    secChUa: '"Samsung Internet";v="26", "Chromium";v="122", "Not.A/Brand";v="24"',
    secChUaPlatform: '"Android"',
    secChUaMobile: true,
    isMobile: true,
    vendor: 'Google Inc.',
    hardwareConcurrency: 8,
    deviceMemory: 8,
    screenWidth: 360,
    screenHeight: 640,
    viewportWidth: 360,
    viewportHeight: 640,
  },

  // Desktop Chrome & Edge
  {
    deviceLabel: 'Chrome 136 · Windows 11',
    category: 'Desktop',
    shortUa: 'Chrome 136 · Win11',
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36',
    platform: 'Win32',
    secChUa: '"Chromium";v="136", "Google Chrome";v="136", "Not.A/Brand";v="99"',
    secChUaPlatform: '"Windows"',
    secChUaMobile: false,
    isMobile: false,
    vendor: 'Google Inc.',
    hardwareConcurrency: 12,
    deviceMemory: 16,
    screenWidth: 1920,
    screenHeight: 1080,
    viewportWidth: 1280,
    viewportHeight: 800,
  },
  {
    deviceLabel: 'Chrome 136 · macOS M3',
    category: 'Desktop',
    shortUa: 'Chrome 136 · macOS',
    userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36',
    platform: 'MacIntel',
    secChUa: '"Chromium";v="136", "Google Chrome";v="136", "Not.A/Brand";v="99"',
    secChUaPlatform: '"macOS"',
    secChUaMobile: false,
    isMobile: false,
    vendor: 'Google Inc.',
    hardwareConcurrency: 8,
    deviceMemory: 16,
    screenWidth: 1728,
    screenHeight: 1117,
    viewportWidth: 1280,
    viewportHeight: 800,
  },
  {
    deviceLabel: 'Edge 135 · Windows 11',
    category: 'Desktop',
    shortUa: 'Edge 135 · Win11',
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/135.0.0.0 Safari/537.36 Edg/135.0.0.0',
    platform: 'Win32',
    secChUa: '"Microsoft Edge";v="135", "Not-A.Brand";v="8", "Chromium";v="135"',
    secChUaPlatform: '"Windows"',
    secChUaMobile: false,
    isMobile: false,
    vendor: 'Google Inc.',
    hardwareConcurrency: 12,
    deviceMemory: 16,
    screenWidth: 1920,
    screenHeight: 1080,
    viewportWidth: 1280,
    viewportHeight: 800,
  },
  {
    deviceLabel: 'Chrome 136 · Ubuntu Linux',
    category: 'Desktop',
    shortUa: 'Chrome 136 · Linux',
    userAgent: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36',
    platform: 'Linux x86_64',
    secChUa: '"Chromium";v="136", "Google Chrome";v="136", "Not.A/Brand";v="99"',
    secChUaPlatform: '"Linux"',
    secChUaMobile: false,
    isMobile: false,
    vendor: 'Google Inc.',
    hardwareConcurrency: 8,
    deviceMemory: 16,
    screenWidth: 1920,
    screenHeight: 1080,
    viewportWidth: 1280,
    viewportHeight: 800,
  },
];

const LOCALE_TIMEZONE_PAIRS = [
  { locale: 'en-US', timezoneId: 'America/New_York' },
  { locale: 'en-US', timezoneId: 'America/Chicago' },
  { locale: 'en-GB', timezoneId: 'Europe/London' },
  { locale: 'en-CA', timezoneId: 'America/Toronto' },
];

export function getUserAgentPresets(): UserAgentPreset[] {
  return FINGERPRINT_TEMPLATES.map((t, idx) => ({
    id: `ua_${idx + 1}`,
    label: t.deviceLabel,
    category: t.category,
    shortUa: t.shortUa,
    userAgent: t.userAgent,
    platform: t.platform,
    isMobile: t.isMobile,
  }));
}

export function pickRotatedFingerprint(params: {
  previousUserAgent?: string | null;
  avoidUserAgents?: Set<string>;
  previousRotationCount?: number;
  category?: UserAgentCategory | 'Random';
  keepLocaleTimezone?: { locale: string; timezoneId: string };
}): BrowserFingerprint {
  // If user didn't pick a specific category and has custom MOBILE UAs in their pool, prefer pool
  if (!params.category || params.category === 'Random') {
    const poolPick = pickNextPoolUserAgent(params.previousUserAgent);
    if (poolPick && /Android|iPhone|iPad|iPod|Mobile/i.test(poolPick.user_agent)) {
      return buildFingerprintFromCustomUa(poolPick.user_agent, {
        locale: params.keepLocaleTimezone?.locale || 'en-US',
        timezoneId: params.keepLocaleTimezone?.timezoneId || 'America/New_York',
        rotationCount: params.previousRotationCount ?? 0,
      });
    }
  }

  // Default/Random mode strictly stays on Android Mobile devices — never Desktop
  let base = FINGERPRINT_TEMPLATES;
  if (params.category && params.category !== 'Random') {
    const catMatches = base.filter((t) => t.category === params.category);
    if (catMatches.length > 0) base = catMatches;
  } else {
    const androidOnly = base.filter(
      (t) =>
        t.isMobile &&
        (t.category === 'Android' || t.category === 'Samsung' || t.category === 'Firefox')
    );
    if (androidOnly.length > 0) base = androidOnly;
  }

  let candidates = base.filter((t) => t.userAgent !== params.previousUserAgent);
  if (params.avoidUserAgents && params.avoidUserAgents.size > 0) {
    const unused = candidates.filter((t) => !params.avoidUserAgents!.has(t.userAgent));
    if (unused.length > 0) {
      candidates = unused;
    }
  }
  if (candidates.length === 0) {
    candidates = base;
  }

  const tpl = candidates[crypto.randomInt(0, candidates.length)];
  const geo =
    params.keepLocaleTimezone ||
    LOCALE_TIMEZONE_PAIRS[crypto.randomInt(0, LOCALE_TIMEZONE_PAIRS.length)];

  return {
    ...tpl,
    locale: geo.locale,
    timezoneId: geo.timezoneId,
    rotationCount: (params.previousRotationCount ?? 0) + 1,
  };
}

export function buildFingerprintFromCustomUa(
  rawUserAgent: string,
  prev?: Partial<BrowserFingerprint> | null
): BrowserFingerprint {
  const ua = rawUserAgent.trim();
  if (!ua) {
    throw new Error('User-Agent cannot be empty.');
  }

  const matchedTemplate = FINGERPRINT_TEMPLATES.find((t) => t.userAgent === ua);
  if (matchedTemplate) {
    return {
      ...matchedTemplate,
      locale: prev?.locale || 'en-US',
      timezoneId: prev?.timezoneId || 'America/New_York',
      rotationCount: (prev?.rotationCount ?? 0) + 1,
    };
  }

  const isSamsung = /SamsungBrowser|SM-[A-Z0-9]+/i.test(ua);
  const isIphone = /iPhone|iPad|iPod/i.test(ua);
  const isAndroid = /Android/i.test(ua);
  const isFirefox = /Firefox\/(\d+)/i.exec(ua);
  const isEdge = /Edg\/(\d+)/i.exec(ua);
  const isSamsungMatch = /SamsungBrowser\/(\d+)/i.exec(ua);
  const chromeMatch = /Chrome\/(\d+)/i.exec(ua);
  const criosMatch = /CriOS\/(\d+)/i.exec(ua);
  const isMac = /Macintosh|Mac OS X/i.test(ua) && !isIphone;
  const isLinux = /Linux|X11|Ubuntu|Fedora/i.test(ua) && !isAndroid;

  const isMobile = isIphone || isAndroid || /Mobile/i.test(ua);
  const category: UserAgentCategory = isSamsung
    ? 'Samsung'
    : isIphone
      ? 'iPhone'
      : isFirefox
        ? 'Firefox'
        : isAndroid
          ? 'Android'
          : 'Desktop';

  const osLabel = isIphone
    ? 'iOS'
    : isAndroid
      ? 'Android'
      : isMac
        ? 'macOS'
        : isLinux
          ? 'Linux'
          : 'Windows';
  const platform = isIphone
    ? 'iPhone'
    : isAndroid
      ? 'Linux armv8l'
      : isMac
        ? 'MacIntel'
        : isLinux
          ? 'Linux x86_64'
          : 'Win32';
  const secChUaPlatform = isIphone
    ? '"iOS"'
    : isAndroid
      ? '"Android"'
      : isMac
        ? '"macOS"'
        : isLinux
          ? '"Linux"'
          : '"Windows"';

  const shortBrowser = isSamsungMatch
    ? `Samsung ${isSamsungMatch[1]}`
    : isFirefox
      ? `Firefox ${isFirefox[1]}`
      : isEdge
        ? `Edge ${isEdge[1]}`
        : criosMatch
          ? `CriOS ${criosMatch[1]}`
          : chromeMatch
            ? `Chrome ${chromeMatch[1]}`
            : 'Browser';

  const ver = chromeMatch?.[1] || isEdge?.[1] || '136';
  const secChUa =
    isFirefox || isIphone
      ? ''
      : isSamsungMatch
        ? `"Samsung Internet";v="${isSamsungMatch[1]}", "Chromium";v="${ver}", "Not.A/Brand";v="24"`
        : isEdge
          ? `"Microsoft Edge";v="${ver}", "Chromium";v="${ver}", "Not.A/Brand";v="99"`
          : `"Google Chrome";v="${ver}", "Chromium";v="${ver}", "Not.A/Brand";v="99"`;

  return {
    deviceLabel: `Custom · ${shortBrowser} · ${osLabel}`,
    category,
    shortUa: `${shortBrowser} · ${osLabel}`,
    userAgent: ua,
    platform,
    secChUa,
    secChUaPlatform,
    secChUaMobile: isMobile,
    isMobile,
    vendor: isFirefox ? '' : isIphone ? 'Apple Computer, Inc.' : 'Google Inc.',
    hardwareConcurrency: isMobile ? 6 : 8,
    deviceMemory: isMobile ? 8 : 16,
    screenWidth: isMobile ? 360 : 1920,
    screenHeight: isMobile ? 640 : 1080,
    viewportWidth: isMobile ? 360 : 1280,
    viewportHeight: isMobile ? 640 : 800,
    locale: prev?.locale || 'en-US',
    timezoneId: prev?.timezoneId || 'America/New_York',
    rotationCount: (prev?.rotationCount ?? 0) + 1,
  };
}
