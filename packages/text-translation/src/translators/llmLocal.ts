import type {
  LlmChatCompletionRequestBody,
  LlmProvider,
  LlmAuthMode,
  TranslationReferenceContext,
} from '../contracts';
import type {
  ChatCompletionResponse,
  TextTranslationTransport,
} from './transport';
import type { DiagnosticLogObserver } from '@shinobu/diagnostics';

/**
 * 本地 Ollama（含 Hy-MT3）专属翻译。
 *
 * 本地 Ollama 虽然走 OpenAI 兼容的 `/v1/chat/completions`，但 Hy-MT3 这类
 * 专用翻译模型对输入格式有严格要求：单轮 user 消息、无 system、语言用全称
 * （「简体中文」/「繁体中文」）、不返回 JSON。通用 LLM 分支的 system prompt +
 * response_format: json_object 对它完全不对口，会导致漏译、错位、乱码。
 *
 * 本模块能力：
 *  - Hy-MT3 官方原生模板（单句裸翻 / 批量编号 / 术语对照）；
 *  - 官方采样：temperature 0.7 / top_p 0.6 / top_k 20 / repeat_penalty 1.05 / num_ctx 4096；
 *  - 零错位编号解析（只按显式编号填充，不盲目顺位）与漏句两轮单句补翻；
 *  - 外文残留（谚文/假名）比较择优，原文回声直接弃用；
 *  - 人名学习防污染门禁与跨页术语一致性记忆（最多 48 条）；
 *  - 动态 max_tokens（按批次字数计算，不再固定 512 截断）。
 */

export type LlmLocalRegionInput = {
  id: string;
  text: string;
  direction: 'h' | 'v';
  targetColumns?: number;
  targetLines?: number;
};

export type LlmLocalTranslateOptions = {
  provider: LlmProvider;
  authMode: LlmAuthMode;
  baseUrl: string;
  model: string;
  useCustomModel?: boolean;
  from: string;
  to: string;
  regions: LlmLocalRegionInput[];
  translationContext?: TranslationReferenceContext;
  diagnosticRunId?: string;
  observer?: DiagnosticLogObserver;
  signal?: AbortSignal;
  transport?: TextTranslationTransport;
};

export type LlmLocalBatchResult = {
  byId: Map<string, { translatedText: string; translatedColumns?: string[]; skip?: boolean }>;
  rawContent: string;
};

function isLocalOllamaBaseUrl(baseUrl: string): boolean {
  return /^https?:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?\b/i.test(baseUrl.trim());
}

export function shouldUseLocalOllamaTranslation(baseUrl: string): boolean {
  return isLocalOllamaBaseUrl(baseUrl);
}

export function resolveTargetScript(to: string): 'simplified' | 'traditional' {
  const normalized = to.trim().toLowerCase();
  return normalized === 'zh-cht' || normalized === 'zh-tw' ? 'traditional' : 'simplified';
}

export function targetLanguageName(to: string): string {
  return resolveTargetScript(to) === 'traditional' ? '繁体中文' : '简体中文';
}

/**
 * 外文残留检测：译文里若仍保留谚文/假名/大段原文回声，说明模型没真正翻译。
 * 返回残留字符数，用于择优录取更干净的候选。
 */
/**
 * 译文残留量（仅用于多轮候选间的择优，不做拒收）：
 *  - 谚文/假名逐字符计数（译文混入原文语言 = 明显没翻干净）；
 *  - 连续 ≥2 个拉丁字母/数字的串按长度计数（封顶 4）：
 *    OCR 把拟声词/小字识别成「0TI」「MANGA18FX」这类噪声时，模型常原样复述，
 *    只看谚文/假名会误判为「完美译文」而提前收工；单字符（如「B君」）不算噪声。
 */
export function countForeignResidue(text: string): number {
  let count = 0;
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0;
    if (
      (code >= 0xac00 && code <= 0xd7af) // 谚文音节
      || (code >= 0x3040 && code <= 0x30ff) // 假名
      || (code >= 0x3130 && code <= 0x318f) // 谚文兼容字母
    ) {
      count += 1;
    }
  }
  for (const run of text.match(/[A-Za-z0-9]{2,}/gu) ?? []) {
    count += Math.min(run.length, 4);
  }
  return count;
}

export function hasHan(text: string): boolean {
  return /[\u3400-\u9fff]/.test(text);
}

/**
 * 人名学习防污染门禁（通用部分，不含成人词库）：
 * 仅当「原文是非拟声的实体词 + 译文是 2~4 个纯汉字 + 不含语气/拟声字」时才缓存。
 * 这从机制上杜绝「拟声词被误译成汉字人名后，跨页反复注入强化假人名」的问题。
 */
const PERSON_NAME_STOP_WORDS = new Set([
  '哈哈', '呵呵', '嗯', '啊', '呀', '哦', '唉', '唔', '喂', '哼', '嘿', '呼', '嘘',
  '咚咚', '砰砰', '咔嚓', '哗啦', '轰隆', '啪', '砰', '咣',
]);

export function couldBePersonName(src: string, tr: string): boolean {
  const cleanSrc = src.trim();
  const cleanTr = tr.trim();
  if (!cleanSrc || !cleanTr) return false;
  if (cleanTr.length < 2 || cleanTr.length > 4) return false;
  if (!/^[\u3400-\u9fff]+$/.test(cleanTr)) return false;
  if (/[\u3040-\u30ff]/.test(cleanSrc)) return false; // 片假名/平假名不做人名学习
  if (PERSON_NAME_STOP_WORDS.has(cleanTr)) return false;
  for (const word of PERSON_NAME_STOP_WORDS) {
    if (cleanTr.includes(word)) return false;
  }
  return true;
}

/** 译文跨页一致性缓存：记录「原文 → 译文」的稳定人名/术语，最多 48 条。 */
const personNameMemory = new Map<string, string>();

function resetPersonNameMemoryForTests(): void {
  personNameMemory.clear();
}

export function rememberStablePersonName(src: string, tr: string): void {
  const key = src.trim();
  if (!couldBePersonName(src, tr)) return;
  if (!personNameMemory.has(key)) {
    if (personNameMemory.size >= 48) {
      const firstKey = personNameMemory.keys().next().value;
      if (firstKey !== undefined) personNameMemory.delete(firstKey);
    }
  }
  personNameMemory.set(key, tr);
}

export function collectTermPairs(text: string): string[] {
  const pairs: string[] = [];
  for (const [src, tr] of personNameMemory) {
    if (src && tr && text.includes(src)) {
      pairs.push(`${src} → ${tr}`);
    }
  }
  return pairs.slice(0, 8);
}

/**
 * Hy-MT3 官方 Default / Terminology 模板（单句裸翻）。
 * 不输出解释、不输出 JSON、不注入 system。
 */
export function buildHyMtSinglePrompt(
  text: string,
  targetLang: string,
  termPairs: string[],
  emphasizeNoForeign: boolean,
): string {
  const lines: string[] = [];
  if (termPairs.length > 0) {
    lines.push('请参考以下术语对照，保持同一人名/术语前后一致：');
    for (const pair of termPairs) {
      lines.push(pair);
    }
    lines.push('');
  }
  lines.push(`把下面的文本翻译成${targetLang}，不要额外解释。`);
  if (emphasizeNoForeign) {
    lines.push('译文必须是纯中文，不要保留任何韩文、日文或英文原文。');
  }
  lines.push('');
  lines.push(text);
  return lines.join('\n');
}

/**
 * Hy-MT3 官方 Personalization 模板（批量）。
 * 【待翻译文本】带编号行；【翻译任务】为编号偏好；末条固定官方默认指令。
 */
export function buildHyMtBatchPrompt(
  items: Array<{ text: string }>,
  targetLang: string,
  termPairs: string[],
): string {
  const lines: string[] = [];
  lines.push(`请把下面的每一行从原文翻译成${targetLang}。`);
  lines.push('');
  lines.push('【待翻译文本】');
  items.forEach((item, index) => {
    lines.push(`${index + 1}. ${item.text}`);
  });
  lines.push('');
  lines.push('【翻译任务】');
  lines.push(`1、把每一行都翻译成自然流畅的${targetLang}漫画台词。`);
  lines.push('2、严格按原文编号逐行输出译文，不要合并、不要漏掉任何一行。');
  lines.push('3、译文不要保留任何韩文、日文或英文原文。');
  if (termPairs.length > 0) {
    lines.push('4、保持以下术语/人名前后一致：');
    for (const pair of termPairs) {
      lines.push(`   ${pair}`);
    }
  }
  lines.push('请直接输出与原文行数一致的译文，每行以「编号、译文」的形式返回。');
  return lines.join('\n');
}

/**
 * 容错识别 `1. `、`1、`、`1:`、`1)`、`【1】`、`[1]`、`(1)`、`<1>`、`<|1|>`、`1|` 等前缀。
 *
 * 关键约束：编号后必须出现明确的分隔/闭合字符，否则不算编号前缀。
 * 没有这个约束，「2023年…」「3、2、1、冲啊！」这类以数字开头的正常译文
 * 会被误剥开头并伪造编号，进而破坏整批的槽位对齐（译文跑到错误的气泡）。
 */
const NUMBER_PREFIX_RE = /^\s*(?:<\|\s*)?[\[\(（【<]?\s*(\d{1,4})(?!\d)\s*(?:<\|\s*)?[\]\)）】>｜|.、:：]\s*/u;

/** 该行是否带编号前缀（即使内容是套话指令）。用于区分「模型用了编号格式」。 */
export function hasNumberPrefix(line: string): boolean {
  return NUMBER_PREFIX_RE.test(line);
}

export type ParsedLine = { index: number; text: string };

/**
 * 解析批量编号输出。
 *
 * 完整性门禁：解析出的编号必须恰好覆盖 1..count，否则整批弃用（返回空数组），
 * 宁愿全部走单句补翻，也不接受「部分命中」——部分命中意味着模型编号可能整体
 * 偏移，按编号信任填充会把译文放进气泡以外的槽位。
 */
export function parseHyMtBatchOutput(raw: string, count: number): ParsedLine[] {
  const lines = raw.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const parsed: ParsedLine[] = [];
  const seen = new Set<number>();
  for (const line of lines) {
    const match = line.match(NUMBER_PREFIX_RE);
    if (!match) continue;
    const index = Number(match[1]);
    if (!Number.isFinite(index) || index < 1 || index > count) continue;
    if (seen.has(index)) continue;
    const text = line.slice(match[0].length).trim();
    if (!text) continue;
    // 套话引导行带「1、把每一行...」这类编号，但内容是指令不是译文：
    // 只过滤包含明确指令关键词的行（台词以「把/按/每」开头是正常情况，不能按首字误杀）。
    // 先过滤再占号，避免指令行把真正译文挤成「重复编号」而丢失。
    if (isInstructionLine(text)) continue;
    parsed.push({ index, text });
    seen.add(index);
  }
  if (parsed.length !== count) {
    return [];
  }
  for (let i = 0; i < count; i += 1) {
    if (parsed[i].index !== i + 1) {
      return [];
    }
  }
  return parsed;
}

/** 指令/套话行特征：必须较长且含明确指令关键词，避免误杀短台词。 */
export function isInstructionLine(line: string): boolean {
  return line.length > 12
    && /(翻译成|逐行|编号|不要合并|待翻译文本|翻译任务|术语对照|前后一致)/u.test(line);
}

/** 模型直接输出无编号译文行时的整块回退分配（仅当行数与批次完全一致才启用）。 */
export function parsePlainLines(raw: string, count: number): string[] {
  const lines = raw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .filter((l) => !isInstructionLine(l));
  return lines.length === count ? lines : [];
}

/**
 * 零错位槽位分配：优先按显式编号填充；仅当「无编号行数 === 剩余空槽数」才顺序填补；
 * 否则绝不盲目顺位填补（交给后续单句补翻）。
 */
export function assignByZeroShift(parsed: ParsedLine[]): Map<number, string> {
  const slot = new Map<number, string>();
  for (const p of parsed) {
    slot.set(p.index, p.text);
  }
  return slot;
}

async function callLlmOnce(
  options: LlmLocalTranslateOptions,
  body: LlmChatCompletionRequestBody,
): Promise<string> {
  if (!options.transport) {
    throw new Error('未配置文本翻译 transport');
  }
  const requestPrompt = body.messages[0]?.role === 'user' ? body.messages[0].content : '';
  const requestBytes = JSON.stringify(body).length;
  try {
    const response: ChatCompletionResponse = await options.transport.requestChatCompletion({
      body,
      proxyConfig: {
        provider: options.provider,
        authMode: options.authMode,
        baseUrl: options.baseUrl,
        useCustomModel: options.useCustomModel === true,
      },
      diagnosticRunId: options.diagnosticRunId,
      signal: options.signal,
    });
    const content = typeof response.choices?.[0]?.message?.content === 'string'
      ? response.choices[0].message.content.trim()
      : '';
    options.observer?.emit({
      runId: options.diagnosticRunId,
      level: content ? 'info' : 'warn',
      category: 'llm.api',
      source: { context: 'worker', module: 'text-translation/llmLocal.ts' },
      message: content ? '本地模型翻译请求完成' : '本地模型翻译响应为空',
      data: {
        provider: options.provider,
        model: body.model,
        endpoint: options.baseUrl,
        requestBytes,
        requestPromptExcerpt: requestPrompt.slice(0, 400),
        responseExcerpt: content.slice(0, 400),
        responseBytes: content.length,
      },
    });
    return content;
  } catch (error) {
    options.observer?.emit({
      runId: options.diagnosticRunId,
      level: 'warn',
      category: 'llm.api',
      source: { context: 'worker', module: 'text-translation/llmLocal.ts' },
      message: '本地模型翻译请求失败',
      data: {
        provider: options.provider,
        model: body.model,
        endpoint: options.baseUrl,
        requestBytes,
        requestPromptExcerpt: requestPrompt.slice(0, 400),
        error: error instanceof Error ? error.message : String(error),
      },
    });
    throw error;
  }
}

export function dynamicMaxTokens(charCount: number, batch: boolean): number {
  if (batch) {
    return Math.min(1400, Math.max(220, charCount * 3 + 96));
  }
  return Math.min(600, Math.max(128, charCount * 3 + 64));
}

/** 单句回复的规范化：模型偶尔在单句译文前复述编号（「1. 译文」），此时按编号行剥壳，否则原样。 */
function normalizeSingleReply(content: string): string {
  const lines = content.split(/\r?\n/);
  if (lines.some(hasNumberPrefix)) {
    const parsed = parseHyMtBatchOutput(content, 1);
    if (parsed.length === 1 && parsed[0].index === 1 && parsed[0].text) {
      return parsed[0].text;
    }
  }
  return content.trim();
}

export async function llmLocalTranslate(
  options: LlmLocalTranslateOptions,
): Promise<LlmLocalBatchResult> {
  const { model, to, regions } = options;
  const targetLang = targetLanguageName(to);
  const byId = new Map<string, { translatedText: string; translatedColumns?: string[]; skip?: boolean }>();
  const rawContents: string[] = [];

  const todo: Array<{ id: string; text: string }> = [];
  for (const region of regions) {
    const text = String(region.text ?? '').replace(/\s+/g, ' ').trim();
    if (!text) {
      byId.set(region.id, { translatedText: '', translatedColumns: undefined, skip: true });
      continue;
    }
    todo.push({ id: region.id, text });
  }

  if (todo.length === 0) {
    return { byId, rawContent: '' };
  }

  // 关键决策（2027-01-01）：停用批量模式，全部单句请求。
  // 原因：本地小模型批量输出存在「编号完整但内容放错槽位」的错乱——
  // 编号门禁与残留检查都检测不出这种错位，而干净错位译文会被择优逻辑
  // 直接锁定（done=true），单句补翻也不会再纠正，表现为译文串到别的气泡。
  // 单句一问一答在结构上不可能错位，代价是请求数变多（正确性优先）。
  const batchSize = 1;
  const bestText = new Array(todo.length).fill('');
  const bestResidue = new Array(todo.length).fill(Number.MAX_SAFE_INTEGER);
  const done = new Array(todo.length).fill(false);

  const considerResult = (idx: number, raw: string): void => {
    if (idx < 0 || idx >= todo.length || done[idx]) return;
    const text = raw.trim();
    if (!text) return;
    const residue = countForeignResidue(text);
    const echo = text === todo[idx].text;
    if (echo) {
      // 模型原样回吐原文 = 对这个输入明确翻不出（拉丁噪声串/专有名词/非目标语言）。
      // 实测 ESCANESPNE 连续 27 次请求全部回吐，重试毫无收益；直接放弃该项，
      // 跳过阶段 2 补翻，上层会把该 region 标记为 translationFailed 保留原文。
      done[idx] = true;
      return;
    }
    if (residue < bestResidue[idx] || (bestText[idx] === '' && !echo)) {
      bestText[idx] = text;
      bestResidue[idx] = residue;
    }
    if (residue === 0 && hasHan(text)) {
      done[idx] = true;
    }
  };

  const makeBody = (prompt: string, charCount: number, batch: boolean): LlmChatCompletionRequestBody => ({
    model,
    temperature: 0.7,
    top_p: 0.6,
    top_k: 20,
    max_tokens: dynamicMaxTokens(charCount, batch),
    think: false,
    keep_alive: '30m',
    frequency_penalty: 0,
    presence_penalty: 0,
    options: { temperature: 0.7, top_p: 0.6, top_k: 20, repeat_penalty: 1.05, num_ctx: 4096 },
    messages: [{ role: 'user', content: prompt }],
  });

  // 阶段 1：小批量顺序翻译
  for (let start = 0; start < todo.length; start += batchSize) {
    if (options.signal?.aborted) break;
    const batch = todo.slice(start, start + batchSize);
    const joined = batch.map((x) => x.text).join(' ');
    const termPairs = collectTermPairs(joined);
    let prompt: string;
    let body: LlmChatCompletionRequestBody;
    if (batch.length === 1) {
      prompt = buildHyMtSinglePrompt(batch[0].text, targetLang, termPairs, false);
      body = makeBody(prompt, batch[0].text.length, false);
    } else {
      prompt = buildHyMtBatchPrompt(batch, targetLang, termPairs);
      body = makeBody(prompt, joined.length, true);
    }
    try {
      const content = await callLlmOnce(options, body);
      rawContents.push(content);
      if (batch.length === 1) {
        considerResult(start, normalizeSingleReply(content));
      } else {
        const parsed = parseHyMtBatchOutput(content, batch.length);
        const slot = assignByZeroShift(parsed);
        for (const [idx, text] of slot) {
          considerResult(start + idx - 1, text);
        }
        // 仅当模型完全没用编号格式（内容里没有任何编号行）且行数恰好一致时，
        // 才按顺序回退分配；「用了编号但没对齐」的情况整批弃用，留待单句补翻。
        if (slot.size === 0 && !content.split(/\r?\n/).some(hasNumberPrefix)) {
          const plainLines = parsePlainLines(content, batch.length);
          for (let k = 0; k < plainLines.length; k += 1) {
            considerResult(start + k, plainLines[k]);
          }
        }
      }
    } catch (error) {
      if (options.signal?.aborted) throw error;
      // 单条失败留待阶段 2 补翻
    }
  }

  // 阶段 2：两轮单句裸翻补全未完成项（第 2 轮强调无外文残留）
  for (let round = 0; round < 2; round += 1) {
    let anyMissing = false;
    for (let i = 0; i < todo.length; i += 1) {
      if (options.signal?.aborted) break;
      // done 且已有译文 = 完成；done 且无译文 = echo 放弃项，跳过补翻；
      // 未 done = 真正待补翻（请求失败或残留未清零）。
      if (done[i]) continue;
      anyMissing = true;
      const termPairs = collectTermPairs(todo[i].text);
      const prompt = buildHyMtSinglePrompt(
        todo[i].text,
        targetLang,
        termPairs,
        round === 1,
      );
      try {
        const content = await callLlmOnce(
          options,
          makeBody(prompt, todo[i].text.length, false),
        );
        rawContents.push(content);
        considerResult(i, normalizeSingleReply(content));
      } catch (error) {
        if (options.signal?.aborted) throw error;
      }
    }
    if (!anyMissing) break;
  }

  // 输出：择优录取，未翻译成功的回退为空（上层保留原文/判定失败）
  for (let i = 0; i < todo.length; i += 1) {
    const text = bestText[i];
    if (text) {
      byId.set(todo[i].id, { translatedText: text, translatedColumns: undefined });
      rememberStablePersonName(todo[i].text, text);
    }
  }

  return { byId, rawContent: rawContents.join('\n') };
}

export { resetPersonNameMemoryForTests };
