import { defineConfig } from "vite";
import fs from "fs";
import path from "path";

// Whitelisted public subfolders — prevents path-traversal attacks
const ALLOWED_FOLDERS = new Set(["garments", "glasses", "hats"]);

function resolveFolder(param) {
  const name = ALLOWED_FOLDERS.has(param) ? param : "garments";
  return { name, dir: path.join(process.cwd(), "public", name) };
}

export default defineConfig({
  plugins: [
    {
      name: "garment-upload",
      configureServer(server) {

        // GET /garments-list?folder=glasses
        // Returns { files: ['glasses1.png', 'user-1234-foo.png', ...] }
        server.middlewares.use("/garments-list", (req, res, next) => {
          if (req.method !== "GET") return next();
          const param = new URL(req.url, "http://x").searchParams.get("folder");
          const { dir } = resolveFolder(param);
          try {
            const files = fs
              .readdirSync(dir)
              .filter(f => /\.(png|jpe?g|webp|gif|avif)$/i.test(f));
            res.setHeader("Content-Type", "application/json");
            res.end(JSON.stringify({ files }));
          } catch {
            res.setHeader("Content-Type", "application/json");
            res.end(JSON.stringify({ files: [] }));
          }
        });

        // POST /upload-garment?name=myshirt.png&folder=glasses  (body = raw bytes)
        // Saves to public/<folder>/user-<timestamp>-<safename>
        // Returns { url: '/<folder>/user-1234-myshirt.png', label: 'myshirt' }
        server.middlewares.use("/upload-garment", (req, res, next) => {
          if (req.method !== "POST") return next();
          const params   = new URL(req.url, "http://x").searchParams;
          const rawName  = params.get("name") || "upload.png";
          const { name: folderName, dir } = resolveFolder(params.get("folder"));
          const safeName = path.basename(rawName).replace(/[^a-z0-9._-]/gi, "_");
          const filename = `user-${Date.now()}-${safeName}`;
          const dest     = path.join(dir, filename);

          const chunks = [];
          req.on("data", c => chunks.push(c));
          req.on("end", () => {
            try {
              fs.mkdirSync(dir, { recursive: true });
              fs.writeFileSync(dest, Buffer.concat(chunks));
              const label = safeName.replace(/\.[^.]+$/, "").slice(0, 18);
              res.setHeader("Content-Type", "application/json");
              res.end(JSON.stringify({ url: `/${folderName}/${filename}`, label }));
            } catch (err) {
              res.statusCode = 500;
              res.setHeader("Content-Type", "application/json");
              res.end(JSON.stringify({ error: err.message }));
            }
          });
          req.on("error", () => { res.statusCode = 500; res.end(); });
        });

        // DELETE /delete-garment?path=/glasses/user-123-foo.png
        // Only allows deleting user- prefixed files in whitelisted folders
        server.middlewares.use("/delete-garment", (req, res, next) => {
          if (req.method !== "DELETE") return next();
          const filePath = new URL(req.url, "http://x").searchParams.get("path") || "";
          const parts = filePath.replace(/^\//, "").split("/");
          if (parts.length !== 2) { res.statusCode = 400; res.end(); return; }
          const [folder, filename] = parts;
          if (!ALLOWED_FOLDERS.has(folder) || !filename.startsWith("user-")) {
            res.statusCode = 403;
            res.setHeader("Content-Type", "application/json");
            res.end(JSON.stringify({ error: "Not allowed" }));
            return;
          }
          try {
            fs.unlinkSync(path.join(process.cwd(), "public", folder, filename));
            res.setHeader("Content-Type", "application/json");
            res.end(JSON.stringify({ ok: true }));
          } catch (err) {
            res.statusCode = 500;
            res.setHeader("Content-Type", "application/json");
            res.end(JSON.stringify({ error: err.message }));
          }
        });

      },
    },
  ],
});
