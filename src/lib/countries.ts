export interface CountryOption {
  code: string;
  label: string;
}

export const COUNTRY_OPTIONS: CountryOption[] = [
  { code: 'RANDOM', label: 'Random Country' },
  { code: 'US', label: 'US · United States' },
  { code: 'GB', label: 'GB · United Kingdom' },
  { code: 'CA', label: 'CA · Canada' },
  { code: 'DE', label: 'DE · Germany' },
  { code: 'FR', label: 'FR · France' },
  { code: 'NL', label: 'NL · Netherlands' },
  { code: 'SG', label: 'SG · Singapore' },
  { code: 'JP', label: 'JP · Japan' },
  { code: 'AU', label: 'AU · Australia' },
  { code: 'IN', label: 'IN · India' },
  { code: 'BD', label: 'BD · Bangladesh' },
  { code: 'BR', label: 'BR · Brazil' },
  { code: 'KR', label: 'KR · South Korea' },
  { code: 'IT', label: 'IT · Italy' },
  { code: 'ES', label: 'ES · Spain' },
  { code: 'SE', label: 'SE · Sweden' },
];

export const FIXED_COUNTRY_OPTIONS: CountryOption[] = COUNTRY_OPTIONS.filter(
  (c) => c.code !== 'RANDOM'
);

export function formatCountryShort(code?: string | null): string {
  if (!code || code === 'RANDOM') return 'Random';
  return code;
}
