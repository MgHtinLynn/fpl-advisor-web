// The user's Gemini connection lives only in this browser (IndexedDB "aiConnection"; left out of Export JSON).
import type { AiConnection } from "../contracts";
import { store } from "../store";

export const getAiConnection = async () => (await store.get<AiConnection>("aiConnection")) ?? null;
export const saveAiConnection = (c: AiConnection) => store.set("aiConnection", c);
export const clearAiConnection = () => store.del("aiConnection");
