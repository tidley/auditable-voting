export const DEFAULT_NOSTR_PUBLIC_RELAYS = [
  "wss://vm-1734.lnvps.cloud/",
  "wss://relay.nostr.net",
  "wss://relay.nostr.info",
  "wss://relay.nos.social",
  "wss://nostr.bitcoiner.social",
  "wss://relay.primal.net",
  "wss://relay.damus.io",
];

// Default inboxes must support both gift-wrap writes and unauthenticated #p reads.
export const DEFAULT_NOSTR_DM_RELAYS = [
  "wss://relay.primal.net",
  "wss://relay.nos.social",
  "wss://nostr.bitcoiner.social",
];

export const NOSTR_PUBLIC_PUBLISH_MAX_WAIT_MS = 1500;
export const NOSTR_PUBLIC_SUBSCRIPTION_MAX_WAIT_MS = 1500;
export const NOSTR_PUBLIC_PUBLISH_STAGGER_MS = 300;
export const NOSTR_PUBLIC_MIN_PUBLISH_INTERVAL_MS = 500;
