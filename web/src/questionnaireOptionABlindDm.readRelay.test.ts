import { describe, expect, it } from "vitest";
import { isBlindDmInboxReadRelay } from "./questionnaireOptionABlindDm";

/**
 * Regression: the coordinator's polled inbox read excluded relay.primal.net and
 * relay.nostr.net, which are two of only three relays that actually return a
 * kind-1059 `#p` read. Measured 2026-12-02 with a real NIP-59 gift wrap:
 *
 *   relay.primal.net          publish ok=true   read events=1 oursBack=true
 *   nostr.bitcoiner.social    publish ok=true   read events=1 oursBack=true
 *   relay.nos.social          publish ok=true   read events=1 oursBack=true
 *   relay.nostr.net           publish ok=true   read CLOSED: auth-required
 *   vm-1734.lnvps.cloud       no connection
 *   relay.damus.io            no connection
 *   nostr.mom                 no connection
 *
 * primal.net was classified "unindexed tag" and dropped, so the inbox read
 * scanned 3 events from relays that only held the coordinator's own state
 * copies and never the voter's request.
 */
describe("isBlindDmInboxReadRelay", () => {
  it("accepts relays proven to answer a kind-1059 #p read", () => {
    expect(isBlindDmInboxReadRelay("wss://relay.primal.net")).toBe(true);
    expect(isBlindDmInboxReadRelay("wss://nostr.bitcoiner.social")).toBe(true);
    expect(isBlindDmInboxReadRelay("wss://relay.nos.social")).toBe(true);
  });

  it("rejects relays proven not to answer the read", () => {
    // Refuses writes outright.
    expect(isBlindDmInboxReadRelay("wss://relay.nostr.info")).toBe(false);
    // Signup-only.
    expect(isBlindDmInboxReadRelay("wss://nostr.wine")).toBe(false);
  });

  it("tolerates a trailing slash on the relay url", () => {
    expect(isBlindDmInboxReadRelay("wss://relay.primal.net/")).toBe(true);
  });
});
