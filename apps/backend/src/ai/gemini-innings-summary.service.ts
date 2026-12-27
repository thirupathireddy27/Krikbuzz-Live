import { z } from "zod";
import type {
  InningsSummaryGenerator,
  VerifiedInningsFacts
} from "./innings-summary.service.js";
import type { GeminiTextGenerator } from "./gemini-client.js";
import { GeminiUnavailableError } from "./gemini-client.js";

const summarySchema = z
  .object({
    summary: z.string().trim().min(20).max(500),
    moments: z.array(z.string().trim().min(1).max(240)).length(3)
  })
  .strict();

export class GeminiInningsSummaryGenerator implements InningsSummaryGenerator {
  constructor(private readonly generator: GeminiTextGenerator) {}

  async generate(facts: VerifiedInningsFacts): Promise<{
    summary: string;
    moments: typeof facts.moments;
  }> {
    try {
      const generated = await this.generator.generate({
        operation: "innings-summary",
        systemInstruction:
          "Write a short innings summary using only the supplied verified cricket facts. Never invent a batter, bowler, run, wicket, delivery, or turning point. Return only JSON with summary and moments arrays. The moments array must contain exactly three strings selected verbatim from allowedMomentTexts. The summary must be one short paragraph.",
        prompt: JSON.stringify(facts),
        responseMimeType: "application/json",
        temperature: 0,
        maxOutputTokens: 300
      });
      const parsed = summarySchema.parse(JSON.parse(generated));
      if (
        parsed.moments.some(
          (moment) => !facts.allowedMomentTexts.includes(moment)
        )
      ) {
        throw new GeminiUnavailableError();
      }
      const moments = parsed.moments.map((text) =>
        facts.moments.find((moment) => moment.detail === text)!
      );
      return { summary: parsed.summary, moments };
    } catch {
      const topBatter = facts.topBatter
        ? `${facts.topBatter.name} led with ${facts.topBatter.runs} runs.`
        : "No top batter data was recorded.";
      const topBowler = facts.topBowler
        ? `${facts.topBowler.name} led the bowling with ${facts.topBowler.wickets} wickets and ${facts.topBowler.runsConceded} runs conceded.`
        : "No top bowler data was recorded.";
      return {
        summary: `Innings ${facts.inningsNumber} closed at ${facts.totalRuns}/${facts.wickets} after ${facts.overs} overs, with a run rate of ${facts.runRate.toFixed(2)}. ${topBatter} ${topBowler}`,
        moments: facts.moments
      };
    }
  }
}
