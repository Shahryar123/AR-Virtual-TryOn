import { PoseLandmarker, ImageSegmenter, FilesetResolver, DrawingUtils } from "@mediapipe/tasks-vision";
import "./style.css";

// ── DOM refs ──────────────────────────────────────────────────────────────────
const video          = document.getElementById("camera");
const canvas         = document.getElementById("overlay");
const ctx            = canvas.getContext("2d");
const openBtn        = document.getElementById("openBtn");
const cancelBtn      = document.getElementById("cancelBtn");
const screenshotBtn  = document.getElementById("screenshotBtn");
const statusEl       = document.getElementById("status");
const statusChip     = document.getElementById("statusChip");
const cameraSection  = document.getElementById("cameraSection");
const catStrip       = document.getElementById("catStrip");
const garmentStrip   = document.getElementById("garmentStrip");
const garmentLabel   = document.getElementById("garmentLabel");
const garmentUpload  = document.getElementById("garmentUpload");
const skeletonToggle = document.getElementById("skeletonToggle");
const scaleSlider    = document.getElementById("scaleSlider");
const scaleValue     = document.getElementById("scaleValue");
const offsetSlider   = document.getElementById("offsetSlider");
const offsetValue    = document.getElementById("offsetValue");
const fpsDisplay     = document.getElementById("fpsDisplay");

// ── Garment catalogue ─────────────────────────────────────────────────────────
const GARMENTS = {
  shirts:      [
    { src: "/garments/shirt1.png", label: "Classic Tee" },
    { src: "/garments/shirt2.png", label: "Casual Shirt" },
  ],
  glasses:      [],
  hats:         [],
  accessories:  [],
};

const CATEGORY_LABEL = {
  shirts:  "Select a shirt",
  glasses: "Select glasses",
  hats:    "Select a hat",
};

// Maps each category to its public/ subfolder
const CATEGORY_FOLDER = {
  shirts:  "garments",
  glasses: "glasses",
  hats:    "hats",
};

const CATEGORY_UPLOAD_LABEL = {
  shirts:  "Shirt",
  glasses: "Glasses",
  hats:    "Hat",
};

// ── Garment state ─────────────────────────────────────────────────────────────
const garmentCache = new Map();
let garmentImg = null;

function preload(src) {
  if (!garmentCache.has(src)) {
    const img = new Image();
    img.src = src;
    garmentCache.set(src, img);
  }
  return garmentCache.get(src);
}

// Preload all available garments up front
Object.values(GARMENTS).flat().forEach(g => preload(g.src));

function selectGarment(src) {
  garmentImg = preload(src);
}

// Cards are <div> (not <button>) so the delete <button> can live inside legally.
// deletable=true  → shows the × button (used for all user-uploaded images)
// deletable=false → no × button (used for built-in garments)
function makeGarmentCard(src, label, active = false, deletable = false) {
  const card = document.createElement("div");
  card.className = "garment-card" + (active ? " active" : "");
  card.setAttribute("role", "option");
  card.setAttribute("aria-selected", active ? "true" : "false");
  card.setAttribute("tabindex", "0");
  card.dataset.src = src;
  card.innerHTML = `
    <div class="garment-thumb">
      <img src="${src}" alt="${label}" loading="eager">
    </div>
    <span class="garment-lbl">${label}</span>
  `;

  if (deletable) {
    const delBtn = document.createElement("button");
    delBtn.className = "delete-btn";
    delBtn.setAttribute("aria-label", `Remove ${label}`);
    delBtn.innerHTML = "&times;";
    delBtn.addEventListener("click", e => { e.stopPropagation(); deleteGarment(card); });
    card.appendChild(delBtn);
  }

  const activate = () => {
    garmentStrip.querySelectorAll(".garment-card:not(.garment-upload)").forEach(c => {
      c.classList.remove("active");
      c.setAttribute("aria-selected", "false");
    });
    card.classList.add("active");
    card.setAttribute("aria-selected", "true");
    selectGarment(card.dataset.src);
  };
  card.addEventListener("click", activate);
  card.addEventListener("keydown", e => {
    if (e.key === "Enter" || e.key === " ") { e.preventDefault(); activate(); }
  });

  return card;
}

async function deleteGarment(card) {
  const src = card.dataset.src;

  // If this card is currently selected, activate the next/previous sibling first
  if (card.classList.contains("active")) {
    const siblings = [...garmentStrip.querySelectorAll(".garment-card:not(.garment-upload)")]
      .filter(c => c !== card);
    if (siblings.length > 0) siblings[0].click();
    else garmentImg = null;
  }

  // Remove from in-memory catalogue
  const arr = GARMENTS[currentCat];
  if (arr) { const i = arr.findIndex(g => g.src === src); if (i !== -1) arr.splice(i, 1); }

  card.remove();

  // If the thumb row is now empty, remove it and restore the empty-state message
  // The upload button at the top stays — never removed
  const row = garmentStrip.querySelector(".garment-thumb-row");
  if (row && row.querySelectorAll(".garment-card").length === 0) {
    row.remove();
    const msg = document.createElement("div");
    msg.className = "garment-empty-msg";
    msg.innerHTML = `
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4"/>
        <polyline points="17 8 12 3 7 8"/>
        <line x1="12" y1="3" x2="12" y2="15"/>
      </svg>
      <span>No ${CATEGORY_UPLOAD_LABEL[currentCat]?.toLowerCase() || "items"} added yet</span>
    `;
    garmentStrip.appendChild(msg);
    garmentImg = null;
  }

  // Delete from disk — best-effort, silent if not in dev mode
  try {
    await fetch(`/delete-garment?path=${encodeURIComponent(src)}`, { method: "DELETE" });
  } catch (err) {
    console.warn("Could not delete file from disk:", err.message);
  }
}

function makeUploadCard() {
  const card = document.createElement("button");
  card.className = "garment-card garment-upload";
  card.setAttribute("aria-label", "Upload a custom garment image");
  card.innerHTML = `
    <div class="garment-thumb upload-icon">
      <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M10 13V7M7 10l3-3 3 3"/>
        <path d="M3 15v1a1 1 0 001 1h12a1 1 0 001-1v-1"/>
      </svg>
    </div>
    <span class="garment-lbl">Upload</span>
  `;
  card.addEventListener("click", () => {
    garmentUpload.value = ""; // allow re-selecting the same file
    garmentUpload.click();
  });
  return card;
}

function renderGarments(cat) {
  const items = GARMENTS[cat] || [];
  garmentLabel.textContent = CATEGORY_LABEL[cat] || "Select a garment";
  garmentStrip.innerHTML = "";

  // Upload button — always visible, always first, keeps dashed-accent style
  const uploadMainBtn = document.createElement("button");
  uploadMainBtn.className = "garment-upload-main";
  uploadMainBtn.innerHTML = `
    <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="M10 13V7M7 10l3-3 3 3"/>
      <path d="M3 15v1a1 1 0 001 1h12a1 1 0 001-1v-1"/>
    </svg>
    Upload ${CATEGORY_UPLOAD_LABEL[cat] || "Garment"}
  `;
  uploadMainBtn.addEventListener("click", () => { garmentUpload.value = ""; garmentUpload.click(); });
  garmentStrip.appendChild(uploadMainBtn);

  if (items.length === 0) {
    const msg = document.createElement("div");
    msg.className = "garment-empty-msg";
    msg.innerHTML = `
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4"/>
        <polyline points="17 8 12 3 7 8"/>
        <line x1="12" y1="3" x2="12" y2="15"/>
      </svg>
      <span>No ${CATEGORY_UPLOAD_LABEL[cat]?.toLowerCase() || "items"} added yet</span>
    `;
    garmentStrip.appendChild(msg);
    garmentImg = null;
  } else {
    const row = document.createElement("div");
    row.className = "garment-thumb-row";
    items.forEach((item, i) => {
      const deletable = item.src.split("/").pop().startsWith("user-");
      row.appendChild(makeGarmentCard(item.src, item.label, i === 0, deletable));
    });
    garmentStrip.appendChild(row);
    selectGarment(items[0].src);
  }
}

// Handle file selection — upload to server, insert card, select it
garmentUpload.addEventListener("change", async () => {
  const file = garmentUpload.files[0];
  if (!file) return;

  const label   = file.name.replace(/\.[^.]+$/, "").slice(0, 18);
  const blobUrl = URL.createObjectURL(file);

  // If no thumbnail row yet, remove the empty message and create the row
  // The upload button itself stays — it is never removed
  let row = garmentStrip.querySelector(".garment-thumb-row");
  if (!row) {
    garmentStrip.querySelector(".garment-empty-msg")?.remove();
    row = document.createElement("div");
    row.className = "garment-thumb-row";
    garmentStrip.appendChild(row);
  }

  // Deselect all existing garment cards
  row.querySelectorAll(".garment-card").forEach(c => {
    c.classList.remove("active");
    c.setAttribute("aria-selected", "false");
  });

  // Show immediately with blob URL so the overlay updates without waiting
  const card = makeGarmentCard(blobUrl, label, true, true); // deletable from the start
  card.dataset.uploaded = "1";
  row.appendChild(card);
  selectGarment(blobUrl);
  card.scrollIntoView({ behavior: "smooth", block: "nearest", inline: "center" });

  // POST to the Vite dev server — saves to the category's public/ folder
  try {
    const folder = CATEGORY_FOLDER[currentCat] || "garments";
    const res = await fetch(
      `/upload-garment?name=${encodeURIComponent(file.name)}&folder=${folder}`,
      { method: "POST", body: file, headers: { "Content-Type": file.type || "application/octet-stream" } }
    );
    if (!res.ok) throw new Error(`Server responded ${res.status}`);
    const { url: permanentUrl, label: savedLabel } = await res.json();

    // Swap blob URL for the permanent URL — reuse the already-decoded image object
    const loadedImg = garmentCache.get(blobUrl);
    garmentCache.set(permanentUrl, loadedImg);
    garmentCache.delete(blobUrl);
    URL.revokeObjectURL(blobUrl);

    card.dataset.src = permanentUrl;
    card.querySelector("img").src = permanentUrl;
    if (garmentImg === loadedImg) garmentImg = garmentCache.get(permanentUrl);

    // Register in the catalogue so it survives a re-render of the current category
    if (!GARMENTS[currentCat].find(g => g.src === permanentUrl)) {
      GARMENTS[currentCat].push({ src: permanentUrl, label: savedLabel });
    }
  } catch (err) {
    // Dev server not running or upload failed — blob URL stays for the session
    console.warn("Garment not saved to disk:", err.message);
  }
});

// ── Category cards ────────────────────────────────────────────────────────────
let currentCat = "shirts";

catStrip.querySelectorAll(".cat-card:not(:disabled)").forEach(card => {
  card.addEventListener("click", () => {
    catStrip.querySelectorAll(".cat-card").forEach(c => c.classList.remove("active"));
    card.classList.add("active");
    currentCat = card.dataset.cat;
    renderGarments(currentCat);
  });
});

// Initialise with shirts selected
catStrip.querySelector('[data-cat="shirts"]').classList.add("active");
renderGarments("shirts");

// ── AR state ──────────────────────────────────────────────────────────────────
let smoothed      = null;
const SMOOTH      = 0.35;
let stream        = null;
let poseLandmarker = null;
let drawingUtils  = null;
let running       = false;
let lastVideoTime = -1;
let segmenter     = null;
let frameCount    = 0;
let lastFpsTime   = 0;

const maskCanvas = document.createElement("canvas");
const maskCtx    = maskCanvas.getContext("2d");

// ── Status helpers ────────────────────────────────────────────────────────────
function setStatus(text, state) {
  statusEl.textContent = text;
  statusChip.dataset.state = state; // loading | ready | on | error
}

// ── Model loading ─────────────────────────────────────────────────────────────
async function loadModel() {
  setStatus("Loading model…", "loading");
  try {
    // WASM version must match the installed npm package
    const vision = await FilesetResolver.forVisionTasks(
      "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.35/wasm"
    );
    poseLandmarker = await PoseLandmarker.createFromOptions(vision, {
      baseOptions: {
        modelAssetPath: "https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task",
        delegate: "GPU",
      },
      runningMode: "VIDEO",
      numPoses: 1,
    });
    segmenter = await ImageSegmenter.createFromOptions(vision, {
      baseOptions: {
        modelAssetPath: "https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_multiclass_256x256/float32/latest/selfie_multiclass_256x256.tflite",
        delegate: "GPU",
      },
      runningMode: "VIDEO",
      outputCategoryMask: true,
      outputConfidenceMasks: false,
    });
    drawingUtils = new DrawingUtils(ctx);
    setStatus("Ready", "ready");
    openBtn.disabled = false;
  } catch (err) {
    console.error("Model load failed:", err);
    setStatus("Model failed to load — reload the page", "error");
  }
}

// ── Camera open / close ───────────────────────────────────────────────────────
async function openCamera() {
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      video: { width: { ideal: 640 }, height: { ideal: 480 }, facingMode: "user" },
      audio: false,
    });
    video.srcObject = stream;
    setStatus("Camera on", "on");
    openBtn.disabled    = true;
    cancelBtn.disabled  = false;
    screenshotBtn.disabled = false;
    cameraSection.removeAttribute("hidden");

    video.addEventListener("loadeddata", () => {
      canvas.width  = video.videoWidth;
      canvas.height = video.videoHeight;
      lastFpsTime   = performance.now();
      frameCount    = 0;
      running       = true;
      detectLoop();
    }, { once: true });
  } catch (err) {
    const msg =
      err.name === "NotAllowedError" ? "Camera access denied — allow permission and retry." :
      err.name === "NotFoundError"   ? "No camera found on this device." :
                                       `Camera error: ${err.message}`;
    setStatus(msg, "error");
    console.error("Camera failed:", err);
  }
}

function cancelCamera() {
  smoothed = null;
  running  = false;
  if (stream) { stream.getTracks().forEach(t => t.stop()); stream = null; }
  video.srcObject = null;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  fpsDisplay.textContent = "";
  cameraSection.setAttribute("hidden", "");
  setStatus("Ready", "ready");
  openBtn.disabled      = false;
  cancelBtn.disabled    = true;
  screenshotBtn.disabled = true;
}

// ── Detection loop ────────────────────────────────────────────────────────────
function detectLoop() {
  if (!running || !poseLandmarker) return;

  if (video.currentTime !== lastVideoTime) {
    lastVideoTime = video.currentTime;
    const now = performance.now();

    frameCount++;
    if (now - lastFpsTime >= 1000) {
      fpsDisplay.textContent = `${Math.round(frameCount * 1000 / (now - lastFpsTime))} FPS`;
      frameCount  = 0;
      lastFpsTime = now;
    }

    const poseResult = poseLandmarker.detectForVideo(video, now);
    const segResult  = segmenter.segmentForVideo(video, now);

    ctx.clearRect(0, 0, canvas.width, canvas.height);

    if (poseResult.landmarks?.length > 0) {
      const landmarks = poseResult.landmarks[0];
      drawGarment(landmarks);

      if (segResult.categoryMask) {
        eraseWithSkinMask(segResult.categoryMask);
        segResult.categoryMask.close();
      }

      if (skeletonToggle.checked && drawingUtils) {
        drawingUtils.drawConnectors(landmarks, PoseLandmarker.POSE_CONNECTIONS, { color: "#00FF88", lineWidth: 2 });
        drawingUtils.drawLandmarks(landmarks, { color: "#FF0066", radius: 3 });
      }
    }
  }

  requestAnimationFrame(detectLoop);
}

// ── Garment drawing ───────────────────────────────────────────────────────────
function drawGarment(landmarks) {
  if (!garmentImg?.complete || garmentImg.naturalWidth === 0) return;

  const ls = landmarks[11]; // left shoulder
  const rs = landmarks[12]; // right shoulder

  const lsx = ls.x * canvas.width,  lsy = ls.y * canvas.height;
  const rsx = rs.x * canvas.width,  rsy = rs.y * canvas.height;

  const rawMidX  = (lsx + rsx) / 2;
  const rawMidY  = (lsy + rsy) / 2;
  const rawWidth = Math.hypot(rsx - lsx, rsy - lsy);
  const rawAngle = Math.atan2(lsy - rsy, lsx - rsx);

  if (!smoothed) {
    smoothed = { midX: rawMidX, midY: rawMidY, width: rawWidth, angle: rawAngle };
  } else {
    smoothed.midX  += (rawMidX  - smoothed.midX)  * SMOOTH;
    smoothed.midY  += (rawMidY  - smoothed.midY)  * SMOOTH;
    smoothed.width += (rawWidth - smoothed.width) * SMOOTH;
    // Shortest-path angle lerp — prevents spin when angle wraps at ±π
    let dAngle = rawAngle - smoothed.angle;
    if (dAngle >  Math.PI) dAngle -= 2 * Math.PI;
    if (dAngle < -Math.PI) dAngle += 2 * Math.PI;
    smoothed.angle += dAngle * SMOOTH;
  }

  const scaleMult  = parseFloat(scaleSlider.value);
  const yOffsetPct = parseInt(offsetSlider.value) / 100;

  const garmentWidth  = smoothed.width * scaleMult;
  const aspect        = garmentImg.naturalHeight / garmentImg.naturalWidth;
  const garmentHeight = garmentWidth * aspect;

  ctx.save();
  ctx.translate(smoothed.midX, smoothed.midY + garmentHeight * yOffsetPct);
  ctx.rotate(smoothed.angle);
  ctx.drawImage(garmentImg, -garmentWidth / 2, -garmentHeight / 2, garmentWidth, garmentHeight);
  ctx.restore();
}

// ── Occlusion mask ────────────────────────────────────────────────────────────
function eraseWithSkinMask(mask) {
  const w = mask.width, h = mask.height;
  const data = mask.getAsUint8Array();

  if (maskCanvas.width !== w || maskCanvas.height !== h) {
    maskCanvas.width = w; maskCanvas.height = h;
  }

  const imageData = maskCtx.createImageData(w, h);
  const px = imageData.data;
  // categories: 0=background, 1=hair, 2=body-skin, 3=face-skin, 4=clothes, 5=other
  for (let i = 0; i < data.length; i++) {
    px[i * 4 + 3] = (data[i] === 1 || data[i] === 2 || data[i] === 3) ? 255 : 0;
  }

  maskCtx.putImageData(imageData, 0, 0);
  ctx.globalCompositeOperation = "destination-out";
  ctx.drawImage(maskCanvas, 0, 0, canvas.width, canvas.height);
  ctx.globalCompositeOperation = "source-over";
}

// ── Screenshot ────────────────────────────────────────────────────────────────
function captureScreenshot() {
  const out    = document.createElement("canvas");
  out.width    = canvas.width;
  out.height   = canvas.height;
  const outCtx = out.getContext("2d");
  // Mirror to match what the user sees (CSS scaleX(-1) on video + canvas)
  outCtx.translate(out.width, 0);
  outCtx.scale(-1, 1);
  outCtx.drawImage(video,  0, 0, out.width, out.height);
  outCtx.drawImage(canvas, 0, 0, out.width, out.height);
  const link    = document.createElement("a");
  link.download = "ar-tryon.png";
  link.href     = out.toDataURL("image/png");
  link.click();
}

// ── Slider labels ─────────────────────────────────────────────────────────────
scaleSlider.addEventListener("input", () => {
  scaleValue.textContent = `${parseFloat(scaleSlider.value).toFixed(1)}×`;
});
offsetSlider.addEventListener("input", () => {
  const v = parseInt(offsetSlider.value);
  offsetValue.textContent = `${v >= 0 ? "+" : ""}${v}%`;
});

// ── Wire up buttons ───────────────────────────────────────────────────────────
openBtn.addEventListener("click", openCamera);
cancelBtn.addEventListener("click", cancelCamera);
screenshotBtn.addEventListener("click", captureScreenshot);

// ── Boot ──────────────────────────────────────────────────────────────────────

// Fetch previously uploaded garments from all category folders and inject them
// into GARMENTS so they persist across page reloads (dev server only)
async function loadUploadedGarments() {
  const cats = Object.entries(CATEGORY_FOLDER); // [["shirts","garments"], ...]
  let needRerender = false;

  await Promise.all(cats.map(async ([cat, folder]) => {
    try {
      const res = await fetch(`/garments-list?folder=${folder}`);
      if (!res.ok) return;
      const { files } = await res.json();
      const existing = new Set(GARMENTS[cat].map(g => g.src.split("/").pop()));
      files
        .filter(f => !existing.has(f))
        .forEach(f => {
          const label = f.replace(/^user-\d+-/, "").replace(/\.[^.]+$/, "").slice(0, 18);
          GARMENTS[cat].push({ src: `/${folder}/${f}`, label });
          if (cat === currentCat) needRerender = true;
        });
    } catch { /* not in dev mode, skip */ }
  }));

  if (needRerender) renderGarments(currentCat);
}

loadUploadedGarments();
loadModel();
