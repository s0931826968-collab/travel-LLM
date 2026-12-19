import "dotenv/config";

export const config = {
  port: Number(process.env.PORT ?? 3000),
  claudeModel: process.env.CLAUDE_MODEL ?? "claude-opus-5-5",
  embeddingModel:
    process.env.EMBEDDING_MODEL ?? "Xenova/paraphrase-multilingual-MiniLM-L12-v2",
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
