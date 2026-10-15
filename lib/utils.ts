import { createCn } from "cn/config"

// Teach the class merger our custom @theme tokens (app/globals.css); otherwise it reads
// text-meta etc. as colours and drops one of two conflicting classes.
export const cn = createCn({
  extend: {
    classGroups: {
      "font-size": [{ text: ["2xs", "meta", "row", "step", "section", "stat", "page", "display"] }],
      tracking: [{ tracking: ["label", "eyebrow"] }],
    },
  },
})
