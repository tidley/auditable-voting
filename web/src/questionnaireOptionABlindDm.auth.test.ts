import { expect, it, vi } from "vitest";
import { generateSecretKey, getPublicKey, nip19, verifyEvent } from "nostr-tools";

// Keep the real SimplePool and its AUTH/CLOSED parser; replace only the wire.
it("authenticates the recipient and immediately reissues a rejected gift-wrap REQ", async () => {
  vi.resetModules();
  const recipientSecret = generateSecretKey();
  const recipient = getPublicKey(recipientSecret);
  const frames: string[] = [];
  let rejected = false;
  let authenticated = false;
  class AuthRelaySocket extends EventTarget {
    static CONNECTING = 0;
    static OPEN = 1;
    static CLOSED = 3;
    readyState = 0;
    onopen?: () => void;
    onmessage?: (event: { data: string }) => void;
    onclose?: (event: { message: string }) => void;
    constructor(readonly url: string) {
      super();
      queueMicrotask(() => {
        this.readyState = 1;
        this.dispatchEvent(new Event("open"));
        this.onopen?.();
      });
    }
    receive(frame: unknown[]) {
      this.onmessage?.({ data: JSON.stringify(frame) });
    }
    send(data: string) {
      const [type, value, filter] = JSON.parse(data);
      frames.push(type);
      if (type === "REQ") {
        expect(filter.kinds).toEqual([1059]);
        expect(filter["#p"]).toEqual([recipient]);
        if (!authenticated) {
          this.receive(["AUTH", "local-test-challenge"]);
          // Real relays send this exact prefix. nostr-tools only auto-auths on
          // a reason starting with "auth-required: ", so this form is the one
          // that silently retries forever in production.
          this.receive(["CLOSED", value, "ERROR: auth-required: requested filter requires authentication"]);
          rejected = true;
        } else {
          this.receive(["EOSE", value]);
        }
      } else if (type === "AUTH") {
        authenticated = value.kind === 22242 && value.pubkey === recipient
          && verifyEvent(value)
          && value.tags.some((tag: string[]) => tag[0] === "challenge" && tag[1] === "local-test-challenge")
          && value.tags.some((tag: string[]) => tag[0] === "relay" && tag[1] === this.url);
        this.receive(["OK", value.id, authenticated, ""]);
      }
    }
    close() {
      this.readyState = 3;
      this.dispatchEvent(new Event("close"));
      this.onclose?.({ message: "closed by test" });
    }
  }
  vi.stubGlobal("WebSocket", AuthRelaySocket);
  const { subscribePrivateBallotReceiptDmsWithNsec } = await import("./questionnaireOptionABlindDm");
  const { resetSharedNostrPoolForTests } = await import("./sharedNostrPool");
  const close = subscribePrivateBallotReceiptDmsWithNsec({
    nsec: nip19.nsecEncode(recipientSecret),
    workerNpub: nip19.npubEncode(getPublicKey(generateSecretKey())),
    electionId: "auth-regression",
    relays: ["wss://auth-regression.invalid/"],
    onReceipt: () => undefined,
    onError: () => undefined,
  });
  try {
    await vi.waitFor(() => expect(rejected).toBe(true), { timeout: 500, interval: 5 });
    // Below the app's 2s blind retry: require protocol recovery, not another
    // unauthenticated subscription. Only frame types enter assertion output.
    await vi.waitFor(() => {
      expect(frames.filter((type) => type !== "CLOSE")).toEqual(["REQ", "AUTH", "REQ"]);
      expect(authenticated).toBe(true);
    }, { timeout: 250, interval: 5 });
  } finally {
    close();
    resetSharedNostrPoolForTests();
    vi.unstubAllGlobals();
  }
});
