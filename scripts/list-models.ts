/**
 * 列出這組 GEMINI_API_KEY 可以使用、且支援 generateContent 的模型。
 * 用法：npm run models
 */
import "dotenv/config";
import { GoogleGenAI } from "@google/genai";

const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
const pager = await ai.models.list();
for await (const m of pager) {
  if (m.supportedActions?.includes("generateContent")) {
    console.log(`${m.name?.replace(/^models\//, "")}\t${m.displayName ?? ""}`);
  }
}
