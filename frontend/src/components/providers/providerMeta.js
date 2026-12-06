// Nombres y ayudas de cada proveedor LLM (los valores coinciden con ProviderType del backend).
export const PROVIDERS = {
  deepseek: {
    name: "DeepSeek",
    description: "Tu propia clave de DeepSeek.",
    baseUrlPlaceholder: "https://api.deepseek.com",
  },
  gemini: {
    name: "Google Gemini",
    description: "Clave de Google AI Studio.",
    baseUrlPlaceholder: "https://generativelanguage.googleapis.com",
  },
  openai: {
    name: "OpenAI",
    description: "Modelos GPT con tu clave de OpenAI.",
    baseUrlPlaceholder: "https://api.openai.com/v1",
  },
  openai_compatible: {
    name: "Compatible con OpenAI",
    description: "OpenRouter, Groq, Mistral u otro servicio con la misma API.",
    baseUrlPlaceholder: "https://openrouter.ai/api/v1",
  },
};

export const PROVIDER_ORDER = ["deepseek", "gemini", "openai", "openai_compatible"];

export const providerName = (p) => PROVIDERS[p]?.name || p;
