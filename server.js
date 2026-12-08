import { preview } from "vite";

const port = Number(process.env.PORT) || 4173;

await preview({
  preview: {
    host: "0.0.0.0",
    port,
    strictPort: true,
  },
});
