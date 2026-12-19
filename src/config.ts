import "dotenv/config";

export const config = {
  port: Number(process.env.PORT ?? 3000),
  geminiModel: process.env.GEMINI_MODEL ?? "gemini-3.5-flash-lite",
  embeddingModel:
    process.env.EMBEDDING_MODEL ?? "Xenova/paraphrase-multilingual-MiniLM-L12-v2",
  // 思考程度：MINIMAL / LOW / MEDIUM / HIGH，越高越慢但推理越深
  geminiThinkingLevel: (process.env.GEMINI_THINKING_LEVEL ?? "LOW").toUpperCase(),
  ragTopK: Number(process.env.RAG_TOP_K ?? 4),
  firebaseProjectId: process.env.FIREBASE_PROJECT_ID,
  logLevel: process.env.LOG_LEVEL ?? "info",
  logDir: process.env.LOG_DIR ?? "./logs",
} as const;

// Firestore collection names
export const COLLECTIONS = {
  destinations: "destinations",
  chats: "chats",
} as const;
