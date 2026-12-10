// AI copy writer (OpenAI). It only writes words. The offer, discount, channel
// and consent are already decided by rules and passed in as facts. Whatever
// it returns still goes through copyViolations in run.ts; on any failure the
// template is used and the card says so.

import OpenAI from "openai";
import { CODE_PLACEHOLDER } from "../../engine/guardrails/copyChecks";
import { type CopyInput, type CopyWriter, fanStory } from "./copyWriter";

const SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: {
    subject: { type: ["string", "null"], description: "Email subject line, or null for push and sales tasks." },
    body: { type: "string" },
  },
  required: ["subject", "body"],
} as const;

const INSTRUCTIONS = `You write win back messages for a pro sports team's ticket office, to fans who left seats in their cart.
The offer is already decided. Never change it, never add a deal, never invent facts.

Make it feel written for this one fan:
- Write as the club, in the voice described in voice.tone. Open emails with voice.greeting and end with voice.signOff, each on its own line.
- Use fanStory: pick the one or two details that matter most and say them warmly, in second person ("this would be your first Seawolves match"). Never list them like a record.
- Lead with what the fan was about to do: their seats, their section, the match and how soon it is.
- One clear ask: finish the order. Make it easy, not pushy.

Offer rules:
- promo_code: include the exact placeholder ${CODE_PLACEHOLDER} where the code goes, and mention only the given discount percentage. Say it is just for them and when it expires.
- reminder, merch_addon: no percentages, and never the words discount, promo, coupon, code, or free.
- merch_addon: suggest the add-on item at full price.
- loyalty_perk: thank the fan for being a regular and mention the perk exactly as given. It is not a price cut. No percentages, never the words discount, promo, coupon or code.
- sales_task: an internal note to a salesperson, not to the fan: who the fan is (use fanStory and the facts), and what the call should do (salesGoal). No greeting or sign off. No percentages, no deal words.

Limits:
- push: one or two short sentences, 180 characters at most in total, subject null, no greeting or sign off. Pick only the single most personal detail.
- email: subject under 60 characters, body under 550 characters including greeting and sign off.
- Use only the facts given. Never mention a stadium, venue, city, opponent, date, price or amount that is not in the facts.
- Never say seats are saved, held or reserved. They are not.
- Never mention how full a section is as a number.
- Plain words, no hype, no emojis, no dashes.`;

type CreateFn = (params: {
  model: string;
  instructions: string;
  input: string;
  text: { format: { type: "json_schema"; name: string; schema: Record<string, unknown>; strict: boolean } };
}) => Promise<{ output_text: string }>;

export function openAICopyWriter(opts: { apiKey?: string; model: string; create?: CreateFn }): CopyWriter {
  const create: CreateFn =
    opts.create ??
    (() => {
      const client = new OpenAI({ apiKey: opts.apiKey, timeout: 20_000, maxRetries: 1 });
      return (params) => client.responses.create(params) as Promise<{ output_text: string }>;
    })();

  return {
    async write({ team, offer, matchLabel, section, seats, daysUntilMatch, fan }: CopyInput) {
      const facts = {
        team: team.displayName,
        voice: team.voice,
        fanStory: fanStory(fan, team),
        startedIn: fan.startedIn,
        daysUntilMatch,
        offerType: offer.offerType,
        channel: offer.channel,
        discountPct: offer.discountPct,
        addOn: offer.addOn,
        codeExpiresInHours: offer.offerType === "promo_code" ? team.antiGaming.codeExpiryHours : null,
        match: matchLabel,
        section,
        seats,
        fanStage: offer.stage,
        salesGoal:
          offer.offerType !== "sales_task"
            ? null
            : offer.ruleId === "plan_upsell"
              ? "Frequent buyer with no season pass: help finish this cart, then pitch a ticket plan."
              : "Help this fan finish the cart.",
        selling: offer.demand === "high" ? "this section is selling fast" : offer.demand === "low" ? "plenty of seats left" : "selling steadily",
      };
      const res = await create({
        model: opts.model,
        instructions: INSTRUCTIONS,
        input: `Write the message for these facts:\n${JSON.stringify(facts, null, 2)}`,
        text: { format: { type: "json_schema", name: "fan_message", schema: SCHEMA, strict: true } },
      });
      const parsed = JSON.parse(res.output_text) as { subject: string | null; body: string };
      if (typeof parsed.body !== "string") throw new Error("AI response had no body");
      return {
        source: "ai",
        subject: offer.channel === "email" ? (parsed.subject ?? null) : null,
        body: parsed.body.trim(),
      };
    },
  };
}

/** The AI writer when OPENAI_API_KEY is set, otherwise null (template copy). */
export function copyWriterFromEnv(): CopyWriter | null {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) return null;
  return openAICopyWriter({ apiKey, model: process.env.OPENAI_MODEL || "gpt-5.4-mini" });
}
