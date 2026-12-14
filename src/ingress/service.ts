import type { DeliveryEvent } from "../domain-events.js";
import type { MessageRecord } from "../incident/types.js";
import { insertMessage } from "../store/messages.js";
import { CapError } from "../tier/caps.js";
import { chargeP4 } from "../tier/p4-usage.js";
import { accountHasDevice } from "./auth.js";
import { ntfyMessage } from "./message.js";
import type { IngressDependencies, PublishInput, NtfyMessage, TopicRecord } from "./types.js";

// api.md §1.8, "A topic nobody can hear". The routes answer it with
// 410 {"code":41001,"http":410,"error":"account is gone"}.
export class AccountGoneError extends Error {
  constructor() {
    super("account is gone");
  }
}

export class PublishService {
  constructor(private readonly deps: IngressDependencies) {}

  async publish(topic: TopicRecord, input: PublishInput): Promise<NtfyMessage> {
    // api.md §1.8. A hosted server refuses a publish to a topic whose account
    // has no device left, because nobody would be woken. It runs after the
    // token and the request are checked and before anything is written, the
    // heads-up count included. Only an explicit hosted mode takes it: an absent
    // mode is read as relay elsewhere (index.ts), and selfhosted and relay hold
    // no devices to count.
    if (this.deps.mode === "hosted" && !accountHasDevice(this.deps.db, topic.accountId)) {
      throw new AccountGoneError();
    }
    // api.md §1.7 and §4.2. On a relay or hosted server a heads-up counts
    // against the account's caps.p4_daily, the same count a relayed heads-up
    // uses. A heads-up is a priority-4 publish, or a priority-5 publish to a
    // topic whose critical switch is off. Over the cap nothing is stored or
    // sent. A self-hosted server has no caps. An alarm is never capped:
    // priority 5 on a topic with the switch on, and priorities 1 to 3.
    const headsUp = input.priority === 4 || (input.priority === 5 && !topic.critical);
    if (headsUp && this.deps.mode !== "selfhosted" && !chargeP4(this.deps.db, this.deps.clock, topic.accountId)) {
      throw new CapError("p4_daily");
    }
    const title = input.title ?? topic.name;
    const { message, events } = input.priority === 5 && topic.critical
      ? this.publishCritical(topic, input, title)
      : this.publishStandard(topic, input, title);
    const response = ntfyMessage(topic.name, message);
    if (events.length > 0) {
      // The 500 is on purpose: this is an alarm product, and a caller that is
      // told "accepted" when nobody was paged has been lied to. The message
      // and the incident are already stored, so nothing is lost by failing
      // the response. See the test "keeps a stored message when delivery
      // dispatch rejects".
      //
      // What was missing is any way to find out why. A bad FCM_PRIVATE_KEY on
      // the dev server turned every publish into a bare "Internal Server
      // Error" with nothing in the container log to explain it.
      //
      // The dispatcher now catches a send that throws, so one bad device does
      // not stop the others. When every send threw and nothing was delivered,
      // that is still the case above, and it still answers 500.
      try {
        const outcome = await this.deps.dispatch(events);
        if (outcome !== undefined && (outcome.failed ?? 0) > 0 && outcome.delivered === 0) {
          throw new Error(`every push failed (${outcome.failed})`);
        }
      } catch (error) {
        console.error("dispatch_failed", {
          topic: topic.name,
          messageId: response.id,
          error: error instanceof Error ? error.message : String(error),
        });
        throw error;
      }
    }
    return response;
  }

  private publishCritical(topic: TopicRecord, input: PublishInput, title: string): { message: MessageRecord; events: DeliveryEvent[] } {
    return this.deps.incidents.publishCritical({
      topicId: topic.id,
      topicHash: topic.topicHash,
      topic: topic.name,
      baseUrl: topic.baseUrl,
      repeatIntervalS: topic.repeatIntervalS,
      maxRingS: topic.maxRingS,
      deskTimerS: topic.deskTimerS,
      ...(topic.relayContent === "full" ? { relayContent: "full" as const } : {}),
      message: { title, body: input.message, priority: 5, tags: input.tags, click: input.click ?? null, markdown: input.markdown },
    });
  }

  private publishStandard(topic: TopicRecord, input: PublishInput, title: string): { message: MessageRecord; events: DeliveryEvent[] } {
    const message: MessageRecord = {
      id: this.deps.ids.message(),
      createdAt: this.deps.clock.now(),
      topicId: topic.id,
      incidentId: null,
      title,
      body: input.message,
      priority: input.priority,
      tags: input.tags,
      click: input.click ?? null,
      markdown: input.markdown,
    };
    insertMessage(this.deps.db, message);
    const events: DeliveryEvent[] = input.priority >= 4
      ? [{
          kind: input.priority === 4 ? "p4" : "p5",
          topicHash: topic.topicHash,
          topic: topic.name,
          incidentId: null,
          messageId: message.id,
          priority: input.priority as 4 | 5,
          maxRingS: topic.maxRingS,
          // No incident behind this one, so there is no ring window to hold to.
          ringUntil: null,
          server: topic.baseUrl,
          title,
          body: input.message,
          critical: false,
          ...(topic.relayContent === "full" ? { relayContent: "full" as const } : {}),
        }]
      : [];
    return { message, events };
  }
}
