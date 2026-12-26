import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  ContactLinks,
  DiscountTier,
  PaymentNumbers,
  PricingPlan,
  WorkspaceSettings,
} from '../shared/types.ts';

export const DEFAULT_PRICING_PLANS: PricingPlan[] = [
  { id: 'plan_10h', label: '10 Hours', durationValue: 10, durationUnit: 'hours', price: 50, currency: '৳' },
  { id: 'plan_1d', label: '24 Hours (1 Day)', durationValue: 1, durationUnit: 'days', price: 100, currency: '৳' },
  { id: 'plan_7d', label: '7 Days', durationValue: 7, durationUnit: 'days', price: 400, currency: '৳' },
  { id: 'plan_15d', label: '15 Days', durationValue: 15, durationUnit: 'days', price: 750, currency: '৳' },
  { id: 'plan_30d', label: '30 Days (1 Month)', durationValue: 30, durationUnit: 'days', price: 1200, currency: '৳' },
];

export const DEFAULT_DISCOUNT_TIERS: DiscountTier[] = [
  { minDays: 3, percentOff: 5 },
  { minDays: 7, percentOff: 10 },
  { minDays: 15, percentOff: 15 },
  { minDays: 30, percentOff: 20 },
];

export const DEFAULT_PAYMENT_NUMBERS: PaymentNumbers = {
  bkash: '',
  nagad: '',
  note: 'Send Money to the selected number, then enter your sender number and Transaction ID (TrxID).',
};

export const DEFAULT_CONTACT_LINKS: ContactLinks = {
  telegramChannelUrl: 'https://t.me/Sell_for_helping',
  telegramUsername: '@Rud_Admin',
  whatsappNumber: '',
  whatsappChannelUrl: '',
};

export const DEFAULT_WORKSPACE_SETTINGS: WorkspaceSettings = {
  defaultStartUrl: 'https://www.instagram.com/',
  defaultCountry: 'RANDOM',
  autoRotateUaOnRefresh: true,
  autoRotateProxyOnRefresh: false,
  autoAssignProxy: false,
  globalProxyUrl: null,
  userPortalUrl: 'https://www.instagram.com/',
  pricingPlans: DEFAULT_PRICING_PLANS,
  discountTiers: DEFAULT_DISCOUNT_TIERS,
  paymentNumbers: DEFAULT_PAYMENT_NUMBERS,
  contactLinks: DEFAULT_CONTACT_LINKS,
  referralsEnabled: false,
};

const resolvedDataDir = path.resolve(process.env.DATA_DIR || './data');
const resolvedProfilesDir = path.resolve(resolvedDataDir, 'profiles');
const resolvedUploadsDir = path.resolve(resolvedDataDir, 'uploads');

for (const dir of [resolvedDataDir, resolvedProfilesDir, resolvedUploadsDir]) {
  fs.mkdirSync(dir, { recursive: true });
}

function loadOrCreateSessionSecret(): string {
  const fromEnv = (process.env.SESSION_SECRET || '').trim();
  if (fromEnv) return fromEnv;
  const secretPath = path.join(resolvedDataDir, '.session_secret');
  try {
    if (fs.existsSync(secretPath)) {
      const existing = fs.readFileSync(secretPath, 'utf8').trim();
      if (existing.length >= 32) return existing;
    }
  } catch {
    // fall through to create
  }
  const generated = crypto.randomBytes(32).toString('hex');
  try {
    fs.writeFileSync(secretPath, generated, { mode: 0o600 });
  } catch {
    // ignore if read-only
  }
  return generated;
}

export const config = {
  port: Number(process.env.PORT || 3000),
  dataDir: resolvedDataDir,
  profilesDir: resolvedProfilesDir,
  uploadsDir: resolvedUploadsDir,
  adminEmail: (process.env.ADMIN_EMAIL || '').trim().toLowerCase(),
  adminPassword: process.env.ADMIN_PASSWORD || '',
  sessionSecret: loadOrCreateSessionSecret(),
};
