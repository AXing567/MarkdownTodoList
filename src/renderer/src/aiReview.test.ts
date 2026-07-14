import { describe, expect, it, vi } from "vitest";
import { generateAiReview } from "./aiReview";
import { createTodoReviewSummary } from "./dateReview";

describe("generateAiReview", () => {
  it("calls an OpenAI-compatible chat completion endpoint", async () => {
    const fetcher = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      void input;
      void init;
      return new Response(
        JSON.stringify({ choices: [{ message: { content: "完成得不错，明天先处理逾期事项。" } }] }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    });
    const summary = createTodoReviewSummary([], {
      start: "2026-07-13",
      end: "2026-07-13"
    });

    await expect(
      generateAiReview(
        summary,
        {
          endpoint: "https://example.com/v1/",
          model: "review-model",
          apiKey: "secret",
          prompt: "Use this custom prompt"
        },
        fetcher
      )
    ).resolves.toContain("完成得不错");
    expect(fetcher).toHaveBeenCalledWith(
      "https://example.com/v1/chat/completions",
      expect.objectContaining({ method: "POST" })
    );
    expect(String(fetcher.mock.calls[0]?.[1]?.body)).toContain("Use this custom prompt");
  });

  it("requires complete provider settings", async () => {
    const summary = createTodoReviewSummary([], {
      start: "2026-07-13",
      end: "2026-07-13"
    });
    await expect(
      generateAiReview(summary, { endpoint: "", model: "", apiKey: "", prompt: "" })
    ).rejects.toThrow("请先在 AI 设置中填写");
  });
});
