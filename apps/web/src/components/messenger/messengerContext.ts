import { createContext, useContext } from "react";

/** Says something briefly at the foot of the conversation: 「已复制」, what a demo button would do. */
export const FlashContext = createContext<(text: string) => void>(() => {});

export function useFlash(): (text: string) => void {
  return useContext(FlashContext);
}
