import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  fetchQuestionnaireEventsWithFallback,
  getQuestionnaireReadRelays,
  parseQuestionnaireAdmissionAnnouncementEvent,
  QUESTIONNAIRE_ADMISSION_ANNOUNCEMENT_KIND,
  queryQuestionnaireEvents,
} from "./questionnaireNostr";

const sharedNostrPoolMocks = vi.hoisted(() => ({
  querySync: vi.fn(),
}));

vi.mock("./sharedNostrPool", () => ({
  getSharedNostrPool: () => sharedNostrPoolMocks,
}));

beforeEach(() => {
  sharedNostrPoolMocks.querySync.mockReset();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("questionnaireNostr relay selection", () => {
  it("does not use relays that reject questionnaire tag reads", () => {
    const relays = getQuestionnaireReadRelays([
      "wss://relay.damus.io",
      "wss://relay.primal.net",
      "wss://nostr.wine",
      "wss://nostr.mom",
      "wss://relay.nostr.net",
      "wss://nos.lol",
      "wss://relay.nostr.info",
      "wss://relay.nos.social",
    ], 8);

    expect(relays).toContain("wss://relay.nostr.net");
    expect(relays).toContain("wss://nos.lol");
    expect(relays).toContain("wss://relay.nostr.info");
    expect(relays).toContain("wss://relay.nos.social");
    expect(relays).not.toContain("wss://relay.damus.io");
    expect(relays).not.toContain("wss://relay.primal.net");
    expect(relays).not.toContain("wss://nostr.wine");
    expect(relays).not.toContain("wss://nostr.mom");
  });
});

describe("questionnaireNostr relay queries", () => {
  it("recovers votes when a relay does not index round tags", async () => {
    const event = { id: "legacy", kind: 6424, created_at: 100 };
    sharedNostrPoolMocks.querySync.mockResolvedValueOnce([]).mockResolvedValue([event]);
    const { events } = await fetchQuestionnaireEventsWithFallback({
      questionnaireId: "round", kind: 6424, parseQuestionnaireIdFromEvent: () => "round",
    });
    expect(events).toEqual([event]);
    expect(sharedNostrPoolMocks.querySync).toHaveBeenCalledTimes(2);
    expect(sharedNostrPoolMocks.querySync.mock.calls[0][1]["#q"]).toEqual(["round"]);
  });

  it("recovers 1000 same-second submissions across the 500-event page boundary", async () => {
    const burst = Array.from({ length: 1000 }, (_, i) => ({ id: String(i), created_at: 100, kind: 6424 }));
    sharedNostrPoolMocks.querySync.mockImplementation(async (_, filter) => burst.slice(0, filter.limit));
    const result = await fetchQuestionnaireEventsWithFallback({
      questionnaireId: "burst", kind: 6424, limit: 1000, parseQuestionnaireIdFromEvent: () => "burst",
    });
    expect(new Set(result.events.map((event) => event.id)).size).toBe(1000);
    expect(sharedNostrPoolMocks.querySync).toHaveBeenCalledTimes(2);
  });

  it("times out stuck public relay queries", async () => {
    vi.useFakeTimers();
    sharedNostrPoolMocks.querySync.mockReturnValue(new Promise(() => undefined));

    const query = queryQuestionnaireEvents(
      ["wss://relay.example"],
      { kinds: [QUESTIONNAIRE_ADMISSION_ANNOUNCEMENT_KIND], limit: 1 },
      { timeoutMs: 250 },
    );
    const assertion = expect(query).rejects.toThrow("Questionnaire relay query timed out after 250ms.");

    await vi.advanceTimersByTimeAsync(250);
    await assertion;
  });
});

describe("questionnaire admission announcements", () => {
  it("parses public admitted-questionnaire announcements", () => {
    const event = {
      kind: QUESTIONNAIRE_ADMISSION_ANNOUNCEMENT_KIND,
      content: JSON.stringify({
        schemaVersion: 1,
        eventType: "questionnaire_admission_announcement",
        questionnaireId: "q_demo",
        coordinatorPubkey: "npub1coord",
        title: "Demo questionnaire",
        description: "One question",
        state: "open",
        createdAt: 1_700_000_000,
        questionnaireRelays: [" wss://relay.example ", "wss://relay.example"],
      }),
    };

    expect(parseQuestionnaireAdmissionAnnouncementEvent(event)).toEqual({
      schemaVersion: 1,
      eventType: "questionnaire_admission_announcement",
      questionnaireId: "q_demo",
      coordinatorPubkey: "npub1coord",
      title: "Demo questionnaire",
      description: "One question",
      state: "open",
      createdAt: 1_700_000_000,
      questionnaireRelays: ["wss://relay.example"],
    });
  });
});
