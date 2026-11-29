import { describe, expect, it } from 'vitest';
import { seatLabel } from './phoneTable';

describe("a phone seat's label", () => {
  it("tells a family's models apart", () => {
    const got = ['GPT-OSS 120B', 'GPT-OSS 20B', 'Gemma 3 27B', 'Gemma 3 12B', 'Qwen3 235B A22B', 'Qwen3 32B', 'DeepSeek V3.2', 'DeepSeek V4 Flash',
      'Claude Haiku 5.5', 'Llama 4 Maverick', 'Mistral Large 3', 'Cohere Command R7B', 'Qwen 3.7 Flash', 'Phi-4', 'Kimi K2'].map(seatLabel);
    expect(got).toEqual(['120B', '20B', '27B', '12B', '235B', '32B', 'V3.2', 'V4 Flash', 'Haiku', 'Maverick', 'Large', 'R7B', 'Flash', 'Phi-4', 'K2']);
  });
});
