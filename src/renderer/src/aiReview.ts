import { createLocalReview, type TodoReviewSummary } from "./dateReview";

export type AiReviewConfig = {
  endpoint: string;
  model: string;
  apiKey: string;
  prompt: string;
};

export const defaultAiReviewPrompt =
  "你是简洁、务实的待办复盘助手。请用中文总结成果、识别阻塞，并给出三条可执行建议。不要编造数据。";

type ChatCompletionResponse = {
  choices?: Array<{ message?: { content?: string } }>;
  error?: { message?: string };
};

export async function generateAiReview(
  summary: TodoReviewSummary,
  config: AiReviewConfig,
  fetcher: typeof fetch = fetch
): Promise<string> {
  const endpoint = config.endpoint.trim().replace(/\/+$/u, "");
  const model = config.model.trim();
  const apiKey = config.apiKey.trim();
  const prompt = config.prompt.trim();
  if (!endpoint || !model || !apiKey || !prompt) {
    throw new Error("请先在 AI 设置中填写接口地址、模型、API Key 和提示词。");
  }
  const url = endpoint.endsWith("/chat/completions")
    ? endpoint
    : `${endpoint}/chat/completions`;
  const response = await fetcher(url, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${apiKey}`
    },
    body: JSON.stringify({
      model,
      temperature: 0.4,
      messages: [
        {
          role: "system",
          content: prompt
        },
        {
          role: "user",
          content: `${createLocalReview(summary)}\n\n结构化数据：${JSON.stringify({
            created: summary.created.map(toPromptTodo),
            completed: summary.completed.map(toPromptTodo),
            due: summary.due.map(toPromptTodo),
            overdue: summary.overdue.map(toPromptTodo)
          })}`
        }
      ]
    })
  });
  const body = (await response.json().catch(() => ({}))) as ChatCompletionResponse;
  if (!response.ok) {
    throw new Error(body.error?.message ?? `AI 接口请求失败（${response.status}）`);
  }
  const content = body.choices?.[0]?.message?.content?.trim();
  if (!content) throw new Error("AI 接口没有返回复盘内容。");
  return content;
}

function toPromptTodo(todo: TodoReviewSummary["open"][number]): object {
  return {
    priority: todo.priority,
    text: todo.text,
    dueDate: todo.dueDate,
    completed: todo.completed
  };
}
