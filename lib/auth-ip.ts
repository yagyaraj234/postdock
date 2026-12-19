import {
  findInvalidTrustedProxies,
  getIP,
} from "@better-auth/core/utils/ip";

/**
 * Forwarded addresses are ignored by default. Deployments must name the actual
 * reverse-proxy IPs/CIDRs; clients then cannot choose their own rate-limit key.
 */
export function authTrustedProxies(): string[] {
  return (process.env.AUTH_TRUSTED_PROXIES ?? "")
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean);
}

export function authIpAddressOptions() {
  const trustedProxies = authTrustedProxies();
  if (findInvalidTrustedProxies(trustedProxies).length > 0) {
    throw Error("AUTH_TRUSTED_PROXIES must contain only valid IP addresses or CIDR ranges.");
  }
  return {
    // No trusted proxy means no forwarded header is trustworthy. Remote startup
    // rejects this configuration; loopback development uses Better Auth's fallback.
    ipAddressHeaders: trustedProxies.length ? ["x-forwarded-for", "x-real-ip"] : [],
    trustedProxies,
    ipv6Subnet: 64,
  };
}

/** Use the same IP resolution for direct server-action calls and HTTP auth. */
export function authRequestIp(headers: Headers): string {
  return getIP(headers, {
    advanced: { ipAddress: authIpAddressOptions() },
  }) ?? "unresolved";
}
