type ModelFacts = { family: string; open: boolean; logo: string; color: string; retired?: boolean };

export const MODELS: Record<string, ModelFacts> = {
  'GPT-OSS 20B': { family: 'OpenAI', open: true, logo: 'gpt', color: '#10A37F' },
  'Claude Haiku 5.5': { family: 'Anthropic', open: false, logo: 'claude', color: '#D97757' },
  'Gemma 3 12B': { family: 'Google', open: true, logo: 'gemma', color: '#0B7FA8' },
  'Llama 3.1 8B': { family: 'Meta', open: true, logo: 'llama', color: '#0050B3' },
  'Mistral Nemo': { family: 'Mistral', open: true, logo: 'mistral', color: '#C46A00' },
  'DeepSeek V4 Flash': { family: 'DeepSeek', open: true, logo: 'deepseek', color: '#4D6BFE' },
  'Phi-4': { family: 'Microsoft', open: true, logo: 'phi', color: '#5E8C00' },
  'Qwen 3.7 Flash': { family: 'Qwen', open: false, logo: 'qwen', color: '#9333EA' },
  'Cohere Command R7B': { family: 'Cohere', open: true, logo: 'cohere', color: '#39594D' },
  'Qwen3 235B A22B': { family: 'Qwen', open: true, logo: 'qwen', color: '#FF33CC' },
  'Qwen3 32B': { family: 'Qwen', open: true, logo: 'qwen', color: '#BB77BB' },
  'DeepSeek V3.2': { family: 'DeepSeek', open: true, logo: 'deepseek', color: '#000088' },
  'Llama 4 Maverick': { family: 'Meta', open: true, logo: 'llama', color: '#0000FF' },
  'Mistral Large 3': { family: 'Mistral', open: true, logo: 'mistral', color: '#660000' },
  'Gemma 3 27B': { family: 'Google', open: true, logo: 'gemma', color: '#665500' },
  'GLM-4.6': { family: 'Zhipu', open: true, logo: 'glm', color: '#C2185B' },
  'Kimi K2.5': { family: 'Moonshot', open: true, logo: 'kimi', color: '#6D4C41' },
  'GPT-OSS 120B': { family: 'OpenAI', open: true, logo: 'gpt', color: '#440044' },
  'Nemotron 3.5 Super': { family: 'NVIDIA', open: true, logo: 'nemotron', color: '#3A6B35' },
  'Kimi K2': { family: 'Moonshot', open: true, logo: 'kimi', color: '#6D4C41', retired: true },
};

export const ALL_LLMS = Object.keys(MODELS).filter(name => !MODELS[name].retired);

const facts = (name: string) => (Object.hasOwn(MODELS, name) ? MODELS[name] : undefined);

export const family = (name: string) => facts(name)?.family ?? 'Other';
export const openWeights = (name: string) => facts(name)?.open ?? false;
export const logoFile = (name: string) => { const m = facts(name); return m ? `/logos/${m.logo}.svg` : null; };
export const modelColor = (name: string) => facts(name)?.color ?? 'rgb(120, 119, 116)';
