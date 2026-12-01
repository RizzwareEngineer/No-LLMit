const MODELS: [match: string, family: string, open: boolean, logo: string, color: string][] = [
  ['gpt-oss', 'OpenAI', true, 'gpt', '#10A37F'],
  ['gpt', 'Other', false, 'gpt', '#10A37F'],
  ['claude', 'Anthropic', false, 'claude', '#D97757'],
  ['gemma', 'Google', true, 'gemma', '#0B7FA8'],
  ['gemini', 'Google', false, 'gemini', '#D93025'],
  ['llama', 'Meta', true, 'llama', '#0050B3'],
  ['mistral', 'Mistral', true, 'mistral', '#C46A00'],
  ['deepseek', 'DeepSeek', true, 'deepseek', '#4D6BFE'],
  ['grok', 'Other', false, 'grok', '#1F1F1F'],
  ['phi', 'Microsoft', true, 'phi', '#5E8C00'],
  ['qwen 3.7 flash', 'Qwen', false, 'qwen', '#9333EA'],
  ['qwen', 'Qwen', true, 'qwen', '#9333EA'],
  ['cohere', 'Cohere', true, 'cohere', '#39594D'],
  ['glm', 'Zhipu', true, 'glm', '#C2185B'],
  ['kimi', 'Moonshot', true, 'kimi', '#6D4C41'],
  ['nemotron', 'NVIDIA', true, 'nemotron', '#3A6B35'],
];

const find = (name: string) => MODELS.find(([k]) => name.toLowerCase().includes(k));

export const family = (name: string) => find(name)?.[1] ?? 'Other';
export const openWeights = (name: string) => find(name)?.[2] ?? false;
export const logoFile = (name: string) => { const m = find(name); return m ? `/logos/${m[3]}.svg` : null; };
export const familyColor = (name: string) => find(name)?.[4];
