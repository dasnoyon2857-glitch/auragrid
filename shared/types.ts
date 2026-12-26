export type UserAgentCategory = 'Firefox' | 'Android' | 'iPhone' | 'Samsung' | 'Desktop';
export type UserRole = 'admin' | 'user';
export type UserStatus = 'active' | 'blocked' | 'banned';
export type ActivationKeyStatus = 'unused' | 'redeemed' | 'revoked';
export type PricingDurationUnit = 'minutes' | 'hours' | 'days';
export type PaymentMethod = 'bkash' | 'nagad';
export type OrderStatus = 'pending' | 'approved' | 'rejected';

export interface PricingPlan {
  id: string;
  label: string;
  durationValue: number;
  durationUnit: PricingDurationUnit;
  price: number;
  currency: string;
}

export interface DiscountTier {
  minDays: number;
  percentOff: number;
}

export interface PaymentNumbers {
  bkash: string;
  nagad: string;
  note: string;
}

export interface ContactLinks {
  telegramChannelUrl: string;
  telegramUsername: string;
  whatsappNumber: string;
  whatsappChannelUrl: string;
}

export interface PaymentOrderRecord {
  id: string;
  user_id: string;
  user_email?: string | null;
  user_name?: string | null;
  plan_label: string;
  duration_value: number;
  duration_unit: PricingDurationUnit;
  duration_hours: number;
  base_price: number;
  discount_percent: number;
  discount_amount: number;
  final_price: number;
  currency: string;
  payment_method: PaymentMethod;
  sender_number: string;
  trx_id: string;
  status: OrderStatus;
  admin_note: string | null;
  generated_key_id?: string | null;
  generated_key_code?: string | null;
  key_popup_seen?: number;
  created_at: number;
  reviewed_at: number | null;
}

export interface ReferralInviteItem {
  id: string;
  name: string;
  maskedEmail: string;
  joinedAt: number;
  qualified: boolean;
  bonusHours: number;
}

export interface AdminReferralRecord {
  referredUserId: string;
  referredName: string;
  referredEmail: string;
  referredDeviceId: string | null;
  referredSignupIp: string | null;
  referredJoinedAt: number;
  referrerUserId: string;
  referrerName: string;
  referrerEmail: string;
  referrerCode: string | null;
  orderCount: number;
  approvedOrderCount: number;
  latestOrderStatus: OrderStatus | null;
  latestKeyCode: string | null;
  bonusAwardedHours: number;
  bonusAwardedAt: number | null;
}

export interface ReferralSummary {
  referralCode: string;
  totalInvited: number;
  qualifiedCount: number;
  bonusAvailable: number;
  bonusClaimedTotal: number;
  invitedUsers: ReferralInviteItem[];
}

export interface PublicSiteConfig {
  pricingPlans: PricingPlan[];
  discountTiers: DiscountTier[];
  paymentNumbers: PaymentNumbers;
  contactLinks: ContactLinks;
  referralsEnabled: boolean;
}

export interface AuditLogRecord {
  id: string;
  actor_user_id: string | null;
  actor_email: string | null;
  action: string;
  target_type: string | null;
  target_id: string | null;
  details: string | null;
  ip: string | null;
  created_at: number;
}

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  status: UserStatus;
  deviceId: string | null;
  deviceFingerprint?: string | null;
  signupIp?: string | null;
  lastIp?: string | null;
  mismatchAttempts?: number;
  referralCode?: string | null;
  referredByUserId?: string | null;
  referralBonusAvailable?: number;
  referralBonusClaimed?: number;
  licenseExpiresAt: number | null;
  activeKeyCode?: string | null;
  clearCount: number;
  cookieCopyCount: number;
  lastSeenAt: number;
  createdAt: number;
}

export interface AdminUserSummary extends AuthUser {
  tabCount: number;
  liveTabCount: number;
  licenseActive: boolean;
  referredCount: number;
}

export interface ActivationKeyRecord {
  id: string;
  code: string;
  duration_days: number;
  duration_hours?: number | null;
  duration_minutes?: number | null;
  duration_unit?: PricingDurationUnit;
  status: ActivationKeyStatus;
  note: string | null;
  created_by_user_id: string | null;
  target_user_id?: string | null;
  target_user_email?: string | null;
  order_id?: string | null;
  redeemed_by_user_id: string | null;
  redeemed_by_email?: string | null;
  redeemed_at: number | null;
  expires_at: number | null;
  bound_device_id?: string | null;
  bound_device_fingerprint?: string | null;
  mismatch_attempts?: number;
  last_mismatch_at?: number | null;
  last_seen_at?: number | null;
  clear_count?: number;
  cookie_copy_count?: number;
  created_at: number;
}

export interface BrowserFingerprint {
  deviceLabel: string;
  category: UserAgentCategory;
  userAgent: string;
  shortUa: string;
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
  locale: string;
  timezoneId: string;
  rotationCount: number;
}

export interface UserAgentPreset {
  id: string;
  label: string;
  category: UserAgentCategory;
  shortUa: string;
  userAgent: string;
  platform: string;
  isMobile: boolean;
}

export interface UserAgentPoolRecord {
  id: string;
  user_agent: string;
  short_ua: string;
  platform: string;
  category?: string;
  assigned_count: number;
  status: 'ready' | 'active';
  created_at: number;
}

export interface BrowserTabRecord {
  id: string;
  owner_user_id: string | null;
  slot_index: number;
  label: string;
  url: string;
  proxy_url: string | null;
  resolved_ip: string | null;
  resolved_country: string | null;
  resolved_country_code: string | null;
  preferred_country: string;
  user_agent: string;
  fingerprint_json: string;
  fingerprint?: BrowserFingerprint;
  profile_dir: string;
  hibernated: number;
  alive?: boolean;
  auto_rotate_ua: number;
  created_at: number;
  updated_at: number;
}

export interface ProxyPoolRecord {
  id: string;
  raw_url: string;
  protocol: string;
  host: string;
  port: string;
  username: string | null;
  label: string | null;
  last_ip: string | null;
  last_country: string | null;
  country_code: string | null;
  status: 'ready' | 'active' | 'error';
  https_verified?: number;
  assigned_count: number;
  created_at: number;
}

export interface BrowserFileChooserPayload {
  id: string;
  multiple: boolean;
  accept?: string;
  ts: number;
}

export interface WorkspaceSettings {
  defaultStartUrl: string;
  defaultCountry: string;
  autoRotateUaOnRefresh: boolean;
  autoRotateProxyOnRefresh: boolean;
  autoAssignProxy: boolean;
  globalProxyUrl: string | null;
  backendUrl?: string | null;
  userPortalUrl: string;
  pricingPlans: PricingPlan[];
  discountTiers: DiscountTier[];
  paymentNumbers: PaymentNumbers;
  contactLinks: ContactLinks;
  referralsEnabled: boolean;
}

export interface WorkspaceSnapshot {
  user: AuthUser;
  tabs: BrowserTabRecord[];
  proxies: ProxyPoolRecord[];
  userAgentPool: UserAgentPoolRecord[];
  userAgentPoolCount: number;
  userAgentPresets: UserAgentPreset[];
  settings: WorkspaceSettings;
  adminUsers?: AdminUserSummary[];
  activationKeys?: ActivationKeyRecord[];
  orders?: PaymentOrderRecord[];
  issuedKeyOrders?: PaymentOrderRecord[];
  referrals?: AdminReferralRecord[];
  auditLogs?: AuditLogRecord[];
  serverTime?: number;
  serverIpInfo?: { ip: string | null; country: string | null; countryCode: string | null };
}
