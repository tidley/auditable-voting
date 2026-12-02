import { describe, expect, it } from "vitest";
import { dmInboxReadSince } from "./questionnaireOptionABlindDm";

/**
 * Regression: the email-admission credential reached the voter's relay but the
 * coordinator's polled inbox read never returned it, so no blind credential was
 * ever issued and the voter's Submit stayed disabled with
 * "anonymous ballot credential is pending receipt".
 *
 * Cause: gift-wrap events are published with `randomNow()`, which backdates
 * `created_at` by up to ONE_DAY_SECONDS. The coordinator's read window started
 * exactly ONE_DAY_SECONDS before now, so a request backdated by close to the
 * full ceiling fell BEFORE `since` and could never be returned. The live
 * subscription path in this same module already subtracts the ceiling;
 * the polled path did not.
 *
 * Measured on real relays (2026-12-02): fetch since 1796090494, voter request
 * created_at 1796017298 and 1796044893 — both older than since, both present on
 * the relay and visible to the subscription.
 */
describe("dmInboxReadSince", () => {
  const NOW = 1_800_000_000;
  const ONE_DAY = 24 * 60 * 60;

  it("starts behind the full gift-wrap backdating ceiling", () => {
    const since = dmInboxReadSince(NOW);
    // A request backdated by almost a whole day must still be inside the window.
    const mostBackdated = NOW - ONE_DAY + 1;
    expect(
      since,
      "read window must start before the oldest event randomNow() can produce",
    ).toBeLessThan(mostBackdated);
  });

  it("starts at or before now minus two days", () => {
    expect(dmInboxReadSince(NOW)).toBeLessThanOrEqual(NOW - 2 * ONE_DAY);
  });

  it("never returns a negative timestamp", () => {
    expect(dmInboxReadSince(0)).toBe(0);
    expect(dmInboxReadSince(100)).toBe(0);
  });
});
