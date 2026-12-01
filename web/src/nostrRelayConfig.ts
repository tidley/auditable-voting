export const DEFAULT_NOSTR_PUBLIC_RELAYS = [
  "wss://vm-1734.lnvps.cloud/",
  "wss://relay.nostr.net",
  "wss://relay.nostr.info",
  "wss://relay.nos.social",
  "wss://nostr.bitcoiner.social",
  "wss://relay.primal.net",
  "wss://relay.damus.io",
];

export const DEFAULT_NOSTR_DM_RELAYS = [
  // Writes work on all of these; reads (kind 1059 `#p`) must be served WITHOUT
  // NIP-42, because an inbox subscription that needs auth leaves a voter stuck
  // on "credential pending" forever. vm-1734 fails TLS and relay.nostr.net
  // rejects the inbox read with `auth-required`, so neither can carry a
  // credential back to a voter on its own.
  "wss://vm-1734.lnvps.cloud/",
  "wss://relay.nostr.net",
  "wss://relay.primal.net",
  "wss://nostr.bitcoiner.social",
  "wss://relay.nos.social",
];

export const NOSTR_PUBLIC_PUBLISH_MAX_WAIT_MS = 1500;
export const NOSTR_PUBLIC_SUBSCRIPTION_MAX_WAIT_MS = 1500;
export const NOSTR_PUBLIC_PUBLISH_STAGGER_MS = 300;
export const NOSTR_PUBLIC_MIN_PUBLISH_INTERVAL_MS = 500;
