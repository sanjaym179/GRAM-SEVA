export const HIGH_ACCURACY_GEO_OPTIONS: PositionOptions = {
  enableHighAccuracy: true,
  maximumAge: 0,
  timeout: 30000,
};

export type GeolocationIssueKind =
  | 'unsupported'
  | 'insecure'
  | 'policy_blocked'
  | 'denied'
  | 'timeout'
  | 'unavailable';

export type GeolocationPermissionLevel =
  | 'granted'
  | 'prompt'
  | 'denied'
  | 'policy_blocked'
  | 'insecure'
  | 'unsupported';

export function haversineMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function isEmbeddedIframe(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

export function isGeolocationBlockedByPolicy(): boolean {
  if (typeof document === 'undefined') return false;
  try {
    const docAny = document as unknown as {
      featurePolicy?: { allowsFeature?: (name: string) => boolean };
      permissionsPolicy?: { allowsFeature?: (name: string) => boolean };
    };
    const fp = docAny.permissionsPolicy || docAny.featurePolicy;
    if (fp && typeof fp.allowsFeature === 'function') {
      return fp.allowsFeature('geolocation') === false;
    }
  } catch {
    // Ignore unsupported featurePolicy checks
  }
  return false;
}

export function logGpsDiagnostic(event: string, details?: Record<string, unknown>): void {
  if (typeof console === 'undefined') return;
  if (details) {
    console.info(`[GramSeva GPS] ${event}`, details);
  } else {
    console.info(`[GramSeva GPS] ${event}`);
  }
}

export function classifyGeolocationError(err: {
  code?: number;
  message?: string;
}): GeolocationIssueKind {
  const inIframe = isEmbeddedIframe();
  const policyBlocked = isGeolocationBlockedByPolicy();
  const rawMsg = String(err?.message || '').toLowerCase();
  const secure = typeof window !== 'undefined' ? window.isSecureContext : true;

  logGpsDiagnostic('Geolocation error received', {
    code: err?.code,
    message: err?.message || '',
    isSecureContext: secure,
    inIframe,
    policyBlocked,
  });

  if (typeof navigator === 'undefined' || !('geolocation' in navigator)) {
    return 'unsupported';
  }
  if (!secure) {
    return 'insecure';
  }
  if (err?.code === 1) {
    if (
      policyBlocked ||
      rawMsg.includes('permissions policy') ||
      rawMsg.includes('feature policy') ||
      rawMsg.includes('disabled in this document') ||
      (inIframe && rawMsg.includes('policy'))
    ) {
      return 'policy_blocked';
    }
    return 'denied';
  }
  if (err?.code === 3) {
    return 'timeout';
  }
  return 'unavailable';
}

export async function inspectGeolocationCapability(): Promise<GeolocationPermissionLevel> {
  if (typeof navigator === 'undefined' || !('geolocation' in navigator)) {
    return 'unsupported';
  }
  if (typeof window !== 'undefined' && !window.isSecureContext) {
    return 'insecure';
  }
  if (isGeolocationBlockedByPolicy()) {
    return 'policy_blocked';
  }
  if (!navigator.permissions?.query) {
    return 'prompt';
  }
  try {
    const res = await navigator.permissions.query({ name: 'geolocation' });
    return res.state as GeolocationPermissionLevel;
  } catch {
    return 'prompt';
  }
}
