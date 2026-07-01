import { PoseLandmarker, ImageSegmenter, FilesetResolver, DrawingUtils } from "@mediapipe/tasks-vision";
import "./style.css";

const video = document.getElementById("camera");
const canvas = document.getElementById("overlay");
const ctx = canvas.getContext("2d");
const openBtn = document.getElementById("openBtn");
const cancelBtn = document.getElementById("cancelBtn");
const screenshotBtn = document.getElementById("screenshotBtn");
const status = document.getElementById("status");
const garmentSelect = document.getElementById("garmentSelect");
const skeletonToggle = document.getElementById("skeletonToggle");
const scaleSlider = document.getElementById("scaleSlider");
const scaleValue = document.getElementById("scaleValue");
const offsetSlider = document.getElementById("offsetSlider");
const offsetValue = document.getElementById("offsetValue");
const fpsDisplay = document.getElementById("fpsDisplay");

let smoothed = null;
const SMOOTH = 0.35; // lower = smoother but more lag
let stream = null;
let poseLandmarker = null;
let drawingUtils = null;
let running = false;
let lastVideoTime = -1;
let segmenter = null;
let frameCount = 0;
let lastFpsTime = 0;

const maskCanvas = document.createElement("canvas");
const maskCtx = maskCanvas.getContext("2d");

// Preload all garments at startup so the first frame has no blank flash
const garmentCache = new Map();
Array.from(garmentSelect.options).forEach(opt => {
  const img = new Image();
  img.src = opt.value;
  garmentCache.set(opt.value, img);
});
let garmentImg = garmentCache.get(garmentSelect.value);

garmentSelect.addEventListener("change", () => {
  if (!garmentCache.has(garmentSelect.value)) {
    const img = new Image();
    img.src = garmentSelect.value;
    garmentCache.set(garmentSelect.value, img);
  }
  garmentImg = garmentCache.get(garmentSelect.value);
});

scaleSlider.addEventListener("input", () => {
  scaleValue.textContent = `${parseFloat(scaleSlider.value).toFixed(1)}x`;
});
offsetSlider.addEventListener("input", () => {
  const v = parseInt(offsetSlider.value);
  offsetValue.textContent = `${v >= 0 ? "+" : ""}${v}%`;
});

async function loadModel() {
  try {
    // WASM version must match the installed npm package version
    const vision = await FilesetResolver.forVisionTasks(
      "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.35/wasm"
    );
    poseLandmarker = await PoseLandmarker.createFromOptions(vision, {
      baseOptions: {
        modelAssetPath:
          "https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task",
        delegate: "GPU",
      },
      runningMode: "VIDEO",
      numPoses: 1,
    });
    segmenter = await ImageSegmenter.createFromOptions(vision, {
      baseOptions: {
        modelAssetPath:
          "https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_multiclass_256x256/float32/latest/selfie_multiclass_256x256.tflite",
        delegate: "GPU",
      },
      runningMode: "VIDEO",
      outputCategoryMask: true,
      outputConfidenceMasks: false,
    });
    drawingUtils = new DrawingUtils(ctx);
    status.textContent = "Model ready. Camera is off";
    openBtn.disabled = false;
  } catch (err) {
    console.error("Model load failed:", err);
    status.textContent = "Failed to load AI model — reload the page.";
  }
}

async function openCamera() {
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      video: { width: { ideal: 640 }, height: { ideal: 480 }, facingMode: "user" },
      audio: false,
    });
    video.srcObject = stream;
    status.textContent = "Camera is on";
    openBtn.disabled = true;
    cancelBtn.disabled = false;
    screenshotBtn.disabled = false;

    video.addEventListener("loadeddata", () => {
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      lastFpsTime = performance.now();
      frameCount = 0;
      running = true;
      detectLoop();
    }, { once: true });
  } catch (err) {
    const msg =
      err.name === "NotAllowedError" ? "Camera permission denied. Allow access and retry." :
      err.name === "NotFoundError"   ? "No camera found on this device." :
      `Camera error: ${err.message}`;
    status.textContent = msg;
    console.error("Camera failed:", err);
  }
}

function detectLoop() {
  if (!running || !poseLandmarker) return;

  if (video.currentTime !== lastVideoTime) {
    lastVideoTime = video.currentTime;
    const now = performance.now();

    frameCount++;
    if (now - lastFpsTime >= 1000) {
      fpsDisplay.textContent = `${Math.round(frameCount * 1000 / (now - lastFpsTime))} FPS`;
      frameCount = 0;
      lastFpsTime = now;
    }

    const poseResult = poseLandmarker.detectForVideo(video, now);
    const segResult = segmenter.segmentForVideo(video, now);

    ctx.clearRect(0, 0, canvas.width, canvas.height);

    if (poseResult.landmarks && poseResult.landmarks.length > 0) {
      const landmarks = poseResult.landmarks[0];

      drawGarment(landmarks);

      if (segResult.categoryMask) {
        eraseWithSkinMask(segResult.categoryMask);
        segResult.categoryMask.close();
      }

      if (skeletonToggle.checked && drawingUtils) {
        drawingUtils.drawConnectors(landmarks, PoseLandmarker.POSE_CONNECTIONS, {
          color: "#00FF88",
          lineWidth: 2,
        });
        drawingUtils.drawLandmarks(landmarks, { color: "#FF0066", radius: 3 });
      }
    }
  }

  requestAnimationFrame(detectLoop);
}

function drawGarment(landmarks) {
  if (!garmentImg.complete || garmentImg.naturalWidth === 0) return;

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
    // Shortest-path angle lerp — prevents spin artifact when angle wraps at ±π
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

function eraseWithSkinMask(mask) {
  const w = mask.width;
  const h = mask.height;
  const data = mask.getAsUint8Array(); // one category index per pixel

  if (maskCanvas.width !== w || maskCanvas.height !== h) {
    maskCanvas.width = w;
    maskCanvas.height = h;
  }

  const imageData = maskCtx.createImageData(w, h);
  const px = imageData.data;

  // categories: 0=background, 1=hair, 2=body-skin, 3=face-skin, 4=clothes, 5=other
  for (let i = 0; i < data.length; i++) {
    const cat = data[i];
    px[i * 4 + 3] = (cat === 1 || cat === 2 || cat === 3) ? 255 : 0;
  }

  maskCtx.putImageData(imageData, 0, 0);
  // Erase the shirt wherever real body parts are visible in front of it
  ctx.globalCompositeOperation = "destination-out";
  ctx.drawImage(maskCanvas, 0, 0, canvas.width, canvas.height);
  ctx.globalCompositeOperation = "source-over";
}

function captureScreenshot() {
  const out = document.createElement("canvas");
  out.width  = canvas.width;
  out.height = canvas.height;
  const outCtx = out.getContext("2d");
  // Mirror to match the user's view (CSS scaleX(-1) on both video and canvas)
  outCtx.translate(out.width, 0);
  outCtx.scale(-1, 1);
  outCtx.drawImage(video,   0, 0, out.width, out.height);
  outCtx.drawImage(canvas,  0, 0, out.width, out.height);
  const link = document.createElement("a");
  link.download = "ar-tryon.png";
  link.href = out.toDataURL("image/png");
  link.click();
}

function cancelCamera() {
  smoothed = null;
  running  = false;
  if (stream) {
    stream.getTracks().forEach(t => t.stop());
    stream = null;
  }
  video.srcObject = null;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  fpsDisplay.textContent = "";
  status.textContent = "Camera is off";
  openBtn.disabled      = false;
  cancelBtn.disabled    = true;
  screenshotBtn.disabled = true;
}

openBtn.addEventListener("click", openCamera);
cancelBtn.addEventListener("click", cancelCamera);
screenshotBtn.addEventListener("click", captureScreenshot);

loadModel();
