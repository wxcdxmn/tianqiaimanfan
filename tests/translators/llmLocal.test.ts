import { beforeEach, describe, expect, it } from 'vitest';

import {
  assignByZeroShift,
  buildHyMtBatchPrompt,
  buildHyMtSinglePrompt,
  collectTermPairs,
  couldBePersonName,
  countForeignResidue,
  dynamicMaxTokens,
  hasHan,
  hasNumberPrefix,
  llmLocalTranslate,
  parseHyMtBatchOutput,
  parsePlainLines,
  rememberStablePersonName,
  resetPersonNameMemoryForTests,
  shouldUseLocalOllamaTranslation,
  targetLanguageName,
} from '../../packages/text-translation/src/translators/llmLocal';
import type {
  ChatCompletionResponse,
  ChatCompletionTransportRequest,
  TextTranslationTransport,
} from '../../packages/text-translation/src/contracts';

type Handler = (body: ChatCompletionTransportRequest['body'], index: number) => string;

function createTransport(handler: Handler) {
  const requests: ChatCompletionTransportRequest[] = [];
  const transport: TextTranslationTransport = {
    async requestChatCompletion(request): Promise<ChatCompletionResponse> {
      requests.push(request);
      const content = handler(request.body, requests.length - 1);
      return { choices: [{ message: { content } }] };
    },
    async translatePlain() {
      throw new Error('local Ollama should never call translatePlain');
    },
  };
  return { transport, requests };
}

function baseOptions(overrides: Record<string, unknown> = {}) {
  return {
    provider: 'custom' as const,
    authMode: 'api_key' as const,
    baseUrl: 'http://127.0.0.1:11434/v1',
    model: 'hy-mt3-local:latest',
    useCustomModel: true,
    from: 'ja',
    to: 'zh-CHS',
    regions: [],
    ...overrides,
  };
}

beforeEach(() => {
  resetPersonNameMemoryForTests();
});

describe('shouldUseLocalOllamaTranslation', () => {
  it('only matches loopback Ollama endpoints', () => {
    expect(shouldUseLocalOllamaTranslation('http://127.0.0.1:11434/v1')).toBe(true);
    expect(shouldUseLocalOllamaTranslation('http://localhost:11434/v1')).toBe(true);
    expect(shouldUseLocalOllamaTranslation(' https://api.example.com/v1 ')).toBe(false);
    expect(shouldUseLocalOllamaTranslation('http://192.168.1.20:11434/v1')).toBe(false);
  });
});

describe('target language naming', () => {
  it('maps zh-CHS to 简体中文 and zh-TW / zh-CHT to 繁体中文', () => {
    expect(targetLanguageName('zh-CHS')).toBe('简体中文');
    expect(targetLanguageName('zh-TW')).toBe('繁体中文');
    expect(targetLanguageName('zh-CHT')).toBe('繁体中文');
  });
});

describe('Hy-MT3 prompts', () => {
  it('batch prompt numbers every line and carries instructions', () => {
    const prompt = buildHyMtBatchPrompt(
      [{ text: 'こんにちは' }, { text: 'お前…本当に馬鹿だな。' }],
      '简体中文',
      ['先輩 → 前辈'],
    );
    expect(prompt).toContain('【待翻译文本】');
    expect(prompt).toContain('1. こんにちは');
    expect(prompt).toContain('2. お前…本当に馬鹿だな。');
    expect(prompt).toContain('【翻译任务】');
    expect(prompt).toContain('请把下面的每一行从原文翻译成简体中文。');
    expect(prompt).toContain('先輩 → 前辈');
  });

  it('single prompt omits terminology block when empty and adds no-foreign line only when asked', () => {
    const plain = buildHyMtSinglePrompt('출발!', '简体中文', [], false);
    expect(plain).toBe('把下面的文本翻译成简体中文，不要额外解释。\n\n출발!');
    const strict = buildHyMtSinglePrompt('출발!', '繁体中文', ['출발 → 出發'], true);
    expect(strict).toContain('请参考以下术语对照');
    expect(strict).toContain('출발 → 出發');
    expect(strict).toContain('译文必须是纯中文');
    expect(strict.indexOf('译文必须是纯中文')).toBeGreaterThan(strict.indexOf('不要额外解释'));
  });
});

describe('parseHyMtBatchOutput / assignByZeroShift', () => {
  it('accepts dot, comma, bracket and pipe prefixes', () => {
    const raw = [
      '1. 你好',
      '2、再见',
      '【3】谢谢',
      '[4] 对不起',
      '<5> 没问题',
      '6| 出发',
    ].join('\n');
    const parsed = parseHyMtBatchOutput(raw, 6);
    const slot = assignByZeroShift(parsed);
    expect(slot.get(1)).toBe('你好');
    expect(slot.get(2)).toBe('再见');
    expect(slot.get(3)).toBe('谢谢');
    expect(slot.get(4)).toBe('对不起');
    expect(slot.get(5)).toBe('没问题');
    expect(slot.get(6)).toBe('出发');
  });

  it('rejects the whole batch when instruction lines leave coverage incomplete', () => {
    const raw = [
      '1. 你好',
      '2. 把每一行都翻译成自然流畅的简体中文漫画台词。',
      '2. 再见',
      '9. 越界',
      '0. 无效',
      '无编号台词',
    ].join('\n');
    // 命中 {1,2} 但请求 3 条：部分命中意味着编号可能整体偏移，宁缺毋错位。
    expect(parseHyMtBatchOutput(raw, 3)).toEqual([]);
  });

  it('accepts a batch whose instruction lines still leave full 1..count coverage', () => {
    const raw = [
      '1. 你好',
      '2. 把每一行都翻译成自然流畅的简体中文漫画台词。',
      '2. 再见',
      '3. 谢谢',
      '9. 越界',
      '0. 无效',
      '无编号台词',
    ].join('\n');
    expect(parseHyMtBatchOutput(raw, 3)).toEqual([
      { index: 1, text: '你好' },
      { index: 2, text: '再见' },
      { index: 3, text: '谢谢' },
    ]);
  });

  it('discards the batch when the model skips a number', () => {
    expect(parseHyMtBatchOutput('1. 你好\n3. 谢谢', 3)).toEqual([]);
  });

  it('keeps translations that merely start with digits or number-like lines', () => {
    expect(parseHyMtBatchOutput('1、2023年春天他们重逢\n2、3、2、1、冲啊！', 2)).toEqual([
      { index: 1, text: '2023年春天他们重逢' },
      { index: 2, text: '3、2、1、冲啊！' },
    ]);
  });

  it('only strips a numbered prefix when a separator or closer follows the number', () => {
    expect(hasNumberPrefix('1、译文')).toBe(true);
    expect(hasNumberPrefix('1. 译文')).toBe(true);
    expect(hasNumberPrefix('【1】译文')).toBe(true);
    expect(hasNumberPrefix('<|1|> 译文')).toBe(true);
    expect(hasNumberPrefix('2023年春天')).toBe(false);
    expect(hasNumberPrefix('3人组出发')).toBe(false);
  });
});

describe('parsePlainLines', () => {
  it('returns lines only when counts match exactly', () => {
    expect(parsePlainLines('你好\n再见', 2)).toEqual(['你好', '再见']);
    expect(parsePlainLines('你好\n再见', 3)).toEqual([]);
    expect(parsePlainLines('你好\n把每一行都翻译成简体中文漫画台词吧\n再见', 2)).toEqual(['你好', '再见']);
  });
});

describe('residue & person-name gates', () => {
  it('counts hangul/kana residue and latin noise runs, but not single latin chars', () => {
    expect(countForeignResidue('你好，前辈！')).toBe(0);
    expect(countForeignResidue('こんにちは、先輩')).toBe(5);
    expect(countForeignResidue('출발! 出发')).toBe(2);
    // OCR 噪声「0TI」被模型原样复述：必须计入残留，否则择优会提前收工。
    expect(countForeignResidue('0TI只要你不把它全都搞砸就行了，懂吗？!')).toBe(3);
    expect(countForeignResidue('MANGA18FX')).toBe(4);
    // 单个拉丁字符（B君、A线）不算噪声。
    expect(countForeignResidue('B君出发')).toBe(0);
    expect(hasHan('出发')).toBe(true);
    expect(hasHan('출발')).toBe(false);
  });

  it('only accepts short pure-Han non-interjection translations as person names', () => {
    expect(couldBePersonName('田中', '田中')).toBe(true);
    expect(couldBePersonName('田中', '田中さん')).toBe(false);
    expect(couldBePersonName('田中', '哈哈')).toBe(false);
    expect(couldBePersonName('田中', '嗯')).toBe(false);
    expect(couldBePersonName('田中', '咚咚响')).toBe(false);
    expect(couldBePersonName('ドン', '咚')).toBe(false);
    expect(couldBePersonName('田中', 'A君')).toBe(false);
  });

  it('remembers at most 48 names and only surfaces pairs present in the text', () => {
    rememberStablePersonName('田中', '田中');
    rememberStablePersonName('佐藤', '佐藤');
    expect(collectTermPairs('田中と佐藤')).toEqual(['田中 → 田中', '佐藤 → 佐藤']);
    expect(collectTermPairs('鈴木')).toEqual([]);

    for (let i = 0; i < 60; i += 1) {
      rememberStablePersonName(`人物${i}`, `角色${String.fromCharCode(0x4e00 + i)}`);
    }
    // 最早的条目被淘汰，最多保留 48 条。
    expect(collectTermPairs('田中')).toEqual([]);
  });
});

describe('dynamicMaxTokens', () => {
  it('scales with text length but stays bounded', () => {
    expect(dynamicMaxTokens(1, false)).toBe(128);
    expect(dynamicMaxTokens(100, false)).toBe(364);
    expect(dynamicMaxTokens(1000, false)).toBe(600);
    expect(dynamicMaxTokens(1, true)).toBe(220);
    expect(dynamicMaxTokens(1000, true)).toBe(1400);
  });
});

describe('llmLocalTranslate (mock transport end-to-end)', () => {
  it('sends Hy-MT3 single-turn requests with official sampling and no system prompt', async () => {
    const { transport, requests } = createTransport(() => '你好，前辈！今天也一起回去吧？');
    const result = await llmLocalTranslate(
      baseOptions({
        transport,
        regions: [
          { id: 'r1', text: 'こんにちは、先輩！今日も一緒に帰ろう？', direction: 'v' },
        ],
      }) as never,
    );

    expect(requests).toHaveLength(1);
    const body = requests[0].body;
    expect(body.model).toBe('hy-mt3-local:latest');
    expect(body.temperature).toBe(0.7);
    expect(body.top_p).toBe(0.6);
    expect(body.top_k).toBe(20);
    expect(body.options).toEqual({
      temperature: 0.7,
      top_p: 0.6,
      top_k: 20,
      repeat_penalty: 1.05,
      num_ctx: 4096,
    });
    expect(body.messages).toHaveLength(1);
    expect(body.messages?.[0]?.role).toBe('user');
    expect(requests[0].proxyConfig).toMatchObject({
      provider: 'custom',
      authMode: 'api_key',
      baseUrl: 'http://127.0.0.1:11434/v1',
      useCustomModel: true,
    });
    expect(result.byId.get('r1')?.translatedText).toBe('你好，前辈！今天也一起回去吧？');
  });

  it('translates each region with its own single-sentence request and maps results by id', async () => {
    const outputs = ['嗨，前辈！', '你……真是个傻瓜啊。', '这是怎么回事？', '出发！'];
    const { transport, requests } = createTransport((_body, index) => outputs[index] ?? '');
    const result = await llmLocalTranslate(
      baseOptions({
        transport,
        regions: [
          { id: 'a', text: 'こんにちは、先輩！', direction: 'v' },
          { id: 'b', text: 'お前…本当に馬鹿だな。', direction: 'v' },
          { id: 'c', text: '이게 무슨 일이야?', direction: 'v' },
          { id: 'd', text: '출발!', direction: 'v' },
        ],
      }) as never,
    );

    expect(requests).toHaveLength(4);
    expect(requests[0].body.messages?.[0]?.content).toContain('こんにちは、先輩！');
    expect(requests[1].body.messages?.[0]?.content).toContain('お前…本当に馬鹿だな。');
    expect(requests[2].body.messages?.[0]?.content).toContain('이게 무슨 일이야?');
    expect(requests[3].body.messages?.[0]?.content).toContain('출발!');
    expect(result.byId.get('a')?.translatedText).toBe('嗨，前辈！');
    expect(result.byId.get('b')?.translatedText).toBe('你……真是个傻瓜啊。');
    expect(result.byId.get('c')?.translatedText).toBe('这是怎么回事？');
    expect(result.byId.get('d')?.translatedText).toBe('出发！');
  });

  it('strips the echoed number prefix when a single-sentence reply still carries numbering', async () => {
    const outputs = ['1. 嗨，前辈！'];
    const { transport, requests } = createTransport((_body, index) => outputs[index] ?? '');
    const result = await llmLocalTranslate(
      baseOptions({
        transport,
        regions: [{ id: 'a', text: 'こんにちは、先輩！', direction: 'v' }],
      }) as never,
    );

    expect(requests).toHaveLength(1);
    expect(result.byId.get('a')?.translatedText).toBe('嗨，前辈！');
  });

  it('does not mix texts across regions: each request carries exactly one source text', async () => {
    const outputs = ['嗨，前辈！', '你……真是个傻瓜啊。', '出发！'];
    const { transport, requests } = createTransport((_body, index) => outputs[index] ?? '');
    const result = await llmLocalTranslate(
      baseOptions({
        transport,
        regions: [
          { id: 'a', text: 'こんにちは、先輩！', direction: 'v' },
          { id: 'b', text: 'お前…本当に馬鹿だな。', direction: 'v' },
          { id: 'c', text: '출발!', direction: 'v' },
        ],
      }) as never,
    );

    expect(requests).toHaveLength(3);
    for (const request of requests) {
      const rawContent = request.body.messages?.[0]?.content;
      const prompt = typeof rawContent === 'string' ? rawContent : '';
      const contained = ['こんにちは、先輩！', 'お前…本当に馬鹿だな。', '출발!'].filter((t) => prompt.includes(t));
      expect(contained).toHaveLength(1);
    }
    expect(result.byId.get('a')?.translatedText).toBe('嗨，前辈！');
    expect(result.byId.get('b')?.translatedText).toBe('你……真是个傻瓜啊。');
    expect(result.byId.get('c')?.translatedText).toBe('出发！');
  });

  it('keeps single-sentence flow working when one request rejects, then re-requests by sentence', async () => {
    const outputs = ['1. 嗨，前辈！', '1. 出发！']; // 模型在单句回复里复述编号，也要剥壳
    const { transport, requests } = createTransport((_body, index) => outputs[index] ?? '');
    const result = await llmLocalTranslate(
      baseOptions({
        transport,
        regions: [
          { id: 'a', text: 'こんにちは、先輩！', direction: 'v' },
          { id: 'c', text: '출발!', direction: 'v' },
        ],
      }) as never,
    );

    expect(requests).toHaveLength(2);
    expect(result.byId.get('a')?.translatedText).toBe('嗨，前辈！');
    expect(result.byId.get('c')?.translatedText).toBe('出发！');
  });

  it('prefers the cleaner candidate when the first answer keeps foreign residue', async () => {
    const outputs = ['こんにちは、前辈', '你好，前辈'];
    const { transport, requests } = createTransport((_body, index) => outputs[index] ?? '');
    const result = await llmLocalTranslate(
      baseOptions({
        transport,
        regions: [{ id: 'r1', text: 'こんにちは、先輩', direction: 'v' }],
      }) as never,
    );

    expect(requests.length).toBeGreaterThanOrEqual(2);
    expect(result.byId.get('r1')?.translatedText).toBe('你好，前辈');
  });

  it('re-requests when the first answer repeats OCR noise like a 0TI prefix', async () => {
    const outputs = [
      '0TI只要你不把它全都搞砸就行了，懂吗？!', // 第一轮：复述了 OCR 噪声前缀
      '只要你不把它全都搞砸就行了，懂吗？!', // 补翻轮：干净版本，residue 0 → 收工
    ];
    const { transport, requests } = createTransport((_body, index) => outputs[index] ?? '');
    const result = await llmLocalTranslate(
      baseOptions({
        transport,
        regions: [{ id: 'r1', text: 'ぶっ壊さなければいいんだ。わかった？！', direction: 'h' }],
      }) as never,
    );

    expect(requests.length).toBeGreaterThanOrEqual(2);
    expect(result.byId.get('r1')?.translatedText).toBe('只要你不把它全都搞砸就行了，懂吗？!');
  });

  it('skips empty regions, rejects echoed source, and returns nothing when the model fails', async () => {
    const { transport, requests } = createTransport(() => '출발!');
    const result = await llmLocalTranslate(
      baseOptions({
        transport,
        regions: [
          { id: 'empty', text: '   ', direction: 'v' },
          { id: 'echo', text: '출발!', direction: 'v' },
        ],
      }) as never,
    );

    expect(result.byId.get('empty')).toEqual({ translatedText: '', translatedColumns: undefined, skip: true });
    expect(result.byId.has('echo')).toBe(false);
    // 回声（原样回吐）= 明确翻不出：首轮请求后直接放弃，不再触发两轮补翻
    expect(requests.length).toBe(1);
  });

  it('keeps going when a batch request rejects, then补翻 by sentence', async () => {
    const outputs = ['你好，前辈！'];
    const requests: ChatCompletionTransportRequest[] = [];
    const transport: TextTranslationTransport = {
      async requestChatCompletion(request) {
        requests.push(request);
        if (requests.length === 1) throw new Error('batch failed');
        return { choices: [{ message: { content: outputs[0] } }] };
      },
      async translatePlain() {
        throw new Error('unused');
      },
    };
    const result = await llmLocalTranslate(
      baseOptions({
        transport,
        regions: [{ id: 'r1', text: 'こんにちは、先輩！', direction: 'v' }],
      }) as never,
    );
    expect(result.byId.get('r1')?.translatedText).toBe('你好，前辈！');
  });

  it('sends one single-sentence request per region so misalignment is structurally impossible', async () => {
    const outputs = ['译一', '译二', '译三', '译四', '译五', '译六', '译七'];
    const { transport, requests } = createTransport((_body, index) => outputs[index] ?? '');
    const regions = ['src1', 'src2', 'src3', 'src4', 'src5', 'src6', 'src7'].map((text, i) => ({
      id: `r${i}`,
      text,
      direction: 'v' as const,
    }));
    const result = await llmLocalTranslate(
      baseOptions({ transport, regions, from: 'en' }) as never,
    );
    expect(requests).toHaveLength(7);
    expect(requests[0].body.messages?.[0]?.content).toContain('src1');
    expect(requests[3].body.messages?.[0]?.content).toContain('src4');
    expect(requests[6].body.messages?.[0]?.content).toContain('src7');
    expect(result.byId.size).toBe(7);
    expect(result.byId.get('r0')?.translatedText).toBe('译一');
    expect(result.byId.get('r6')?.translatedText).toBe('译七');
  });

  it('propagates abort errors instead of swallowing them', async () => {
    const controller = new AbortController();
    const transport: TextTranslationTransport = {
      async requestChatCompletion() {
        controller.abort();
        throw new Error('aborted');
      },
      async translatePlain() {
        throw new Error('unused');
      },
    };
    await expect(
      llmLocalTranslate(
        baseOptions({
          transport,
          signal: controller.signal,
          regions: [{ id: 'r1', text: 'こんにちは', direction: 'v' }],
        }) as never,
      ),
    ).rejects.toThrow('aborted');
  });
});

