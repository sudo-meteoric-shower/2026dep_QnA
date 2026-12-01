async function post(action, body) {
  const response = await fetch("./api/llm/" + action, {
    method: "POST",
    headers: {"Content-Type": "application/json"},
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    const detail = await response.json().catch(() => ({}));
    throw new Error(detail.error || "本机 Qwen3.5 服务不可用，请使用 3.5 GPU 启动器。");
  }
  return response;
}

export async function status() {
  try {
    const response = await fetch("./api/llm/status");
    if (response.ok) return await response.json();
  } catch {
    // 文件自检不需要让页面停在错误状态。
  }
  return {ok:false,label:"Qwen3.5-4B"};
}

export async function load() {
  return (await post("load", {})).json();
}

export async function chat(messages, onDelta) {
  const response = await post("chat", {messages});
  const decoder = new TextDecoder();
  let buffer = "", done = false, finishReason = null, usage = null;
  for await (const bytes of response.body) {
    buffer += decoder.decode(bytes, {stream:true});
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop();
    for (const line of lines) {
      if (!line.startsWith("data:")) continue;
      const payload = line.slice(5).trimStart();
      if (payload === "[DONE]") {
        done = true;
        continue;
      }
      const event = JSON.parse(payload);
      if (event.error) throw new Error(event.error.message || "本机问答推理失败。");
      const choice = event.choices?.[0];
      if (choice?.finish_reason) finishReason = choice.finish_reason;
      if (event.usage) usage = event.usage;
      if (choice?.delta?.content) onDelta(choice.delta.content);
    }
  }
  if (!done) throw new Error("本机问答流意外结束，请重试。");
  return {finishReason, usage};
}
