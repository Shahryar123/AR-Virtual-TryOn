import { defineConfig } from "vite";
import fs from "fs";
import path from "path";

const GARMENTS_DIR = path.join(process.cwd(), "public", "garments");

export default defineConfig({
  plugins: [
    {
      name: "garment-upload",
      configureServer(server) {

        // GET /garments-list
        // Returns { files: ['shirt1.png', 'user-1234-foo.png', ...] }
        server.middlewares.use("/garments-list", (req, res, next) => {
          if (req.method !== "GET") return next();
          try {
            const files = fs
              .readdirSync(GARMENTS_DIR)
              .filter(f => /\.(png|jpe?g|webp|gif|avif)$/i.test(f));
            res.setHeader("Content-Type", "application/json");
            res.end(JSON.stringify({ files }));
          } catch {
            res.setHeader("Content-Type", "application/json");
            res.end(JSON.stringify({ files: [] }));
          }
        });

        // POST /upload-garment?name=myshirt.png  (body = raw file bytes)
        // Saves to public/garments/user-<timestamp>-<safename>
        // Returns { url: '/garments/user-1234-myshirt.png', label: 'myshirt' }
        server.middlewares.use("/upload-garment", (req, res, next) => {
          if (req.method !== "POST") return next();

          const rawName  = new URL(req.url, "http://x").searchParams.get("name") || "upload.png";
          const safeName = path.basename(rawName).replace(/[^a-z0-9._-]/gi, "_");
          const filename = `user-${Date.now()}-${safeName}`;
          const dest     = path.join(GARMENTS_DIR, filename);

          const chunks = [];
          req.on("data", c => chunks.push(c));
          req.on("end", () => {
            try {
              fs.mkdirSync(GARMENTS_DIR, { recursive: true });
              fs.writeFileSync(dest, Buffer.concat(chunks));
              const label = safeName.replace(/\.[^.]+$/, "").slice(0, 18);
              res.setHeader("Content-Type", "application/json");
              res.end(JSON.stringify({ url: `/garments/${filename}`, label }));
            } catch (err) {
              res.statusCode = 500;
              res.setHeader("Content-Type", "application/json");
              res.end(JSON.stringify({ error: err.message }));
            }
          });
          req.on("error", () => { res.statusCode = 500; res.end(); });
        });

      },
    },
  ],
});
