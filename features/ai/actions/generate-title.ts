import { openai } from "@/lib/rag/openai";

type GenerateTitleParams = {
  query: string;
  sources?: Array<{
    name: string;
    url?: string | null;
    type: string;
  }>;
};

/**
 * Generates a concise, relevant 2-5 word notebook title using the lightest GPT nano model.
 */
export async function generateNotebookTitle({
  query,
  sources = [],
}: GenerateTitleParams): Promise<string> {
  try {
    const sourcesSummary =
      sources.length > 0
        ? sources.map((s) => `- ${s.name} (${s.type})`).join("\n")
        : "None";

    const completion = await openai.chat.completions.create({
      model: process.env.NANO_MODEL || "gpt-4.1-nano-2025-04-14",
      temperature: 0.3,
      max_tokens: 10,
      messages: [
        {
          role: "system",
          content:
            "You generate short, concise notebook titles. " +
            "Based on the user's first query and any attached source names/URLs, output a 2 to 7 word title for the notebook. " +
            "Output ONLY the plain title text with no quotes, formatting, punctuation, or filler.",
        },
        {
          role: "user",
          content: `Query: "${query}"\nSources:\n${sourcesSummary}`,
        },
      ],
    });

    const generated = completion.choices[0]?.message?.content?.trim();
    if (!generated) {
      return query.slice(0, 30).trim() || "New Notebook";
    }

    // Strip wrapping quotes if any
    return generated.replace(/^["'`]|["'`]$/g, "").trim();
  } catch (err) {
    console.warn("Nano title generation failed, falling back to query slice:", err);
    return query.slice(0, 30).trim() || "New Notebook";
  }
}