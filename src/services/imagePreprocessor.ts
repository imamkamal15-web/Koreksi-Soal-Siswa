export interface PreprocessOptions {
  maxDim?: number;
  autoCropCorners?: boolean;
  enhanceContrast?: boolean;
  jpegQuality?: number;
}

export interface PreprocessedImageResult {
  dataUrl: string;
  width: number;
  height: number;
  cornerCropApplied: boolean;
  contrastApplied: boolean;
  note: string;
}

interface Point2D {
  x: number;
  y: number;
}

interface CornerBlob {
  cx: number;
  cy: number;
  w: number;
  h: number;
  area: number;
  cornerDist: number;
}

// Solve 8x8 linear system using Gaussian elimination with partial pivoting
function solveLinearSystem8(A: number[][], b: number[]): number[] | null {
  const n = 8;
  const M = A.map((row, i) => [...row, b[i]]);

  for (let col = 0; col < n; col++) {
    let maxRow = col;
    let maxVal = Math.abs(M[col][col]);
    for (let row = col + 1; row < n; row++) {
      const val = Math.abs(M[row][col]);
      if (val > maxVal) {
        maxVal = val;
        maxRow = row;
      }
    }
    if (maxVal < 1e-9) return null;
    if (maxRow !== col) {
      const tmp = M[col];
      M[col] = M[maxRow];
      M[maxRow] = tmp;
    }

    const pivot = M[col][col];
    for (let j = col; j <= n; j++) {
      M[col][j] /= pivot;
    }

    for (let row = 0; row < n; row++) {
      if (row === col) continue;
      const factor = M[row][col];
      if (factor === 0) continue;
      for (let j = col; j <= n; j++) {
        M[row][j] -= factor * M[col][j];
      }
    }
  }

  return M.map((row) => row[n]);
}

// Compute 3x3 homography mapping dstQuad[i] -> srcQuad[i]
function computeHomography(
  dstQuad: [Point2D, Point2D, Point2D, Point2D],
  srcQuad: [Point2D, Point2D, Point2D, Point2D]
): number[] | null {
  const A: number[][] = [];
  const b: number[] = [];

  for (let i = 0; i < 4; i++) {
    const x = dstQuad[i].x;
    const y = dstQuad[i].y;
    const u = srcQuad[i].x;
    const v = srcQuad[i].y;

    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]);
    b.push(u);
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y]);
    b.push(v);
  }

  const h = solveLinearSystem8(A, b);
  if (!h) return null;
  return [...h, 1];
}

function dist(a: Point2D, b: Point2D): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

// Detect 4 black square registration anchors on the LJK sheet
function detectLjkCornerQuad(
  sourceCanvas: HTMLCanvasElement
): [Point2D, Point2D, Point2D, Point2D] | null {
  const srcW = sourceCanvas.width;
  const srcH = sourceCanvas.height;
  if (srcW < 120 || srcH < 120) return null;

  const analysisMax = 440;
  const scale = Math.min(1, analysisMax / Math.max(srcW, srcH));
  const aw = Math.max(80, Math.round(srcW * scale));
  const ah = Math.max(80, Math.round(srcH * scale));

  const aCanvas = document.createElement('canvas');
  aCanvas.width = aw;
  aCanvas.height = ah;
  const aCtx = aCanvas.getContext('2d', { willReadFrequently: true });
  if (!aCtx) return null;
  aCtx.drawImage(sourceCanvas, 0, 0, aw, ah);

  const imgData = aCtx.getImageData(0, 0, aw, ah);
  const data = imgData.data;
  const totalPixels = aw * ah;
  const lum = new Uint8Array(totalPixels);

  let lumSum = 0;
  for (let i = 0; i < totalPixels; i++) {
    const p = i * 4;
    const y = Math.round(0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2]);
    lum[i] = y;
    lumSum += y;
  }

  const meanLum = lumSum / totalPixels;
  const darkThreshold = Math.min(120, Math.max(42, Math.round(meanLum * 0.52)));

  // Connected-component extraction inside a quadrant box
  const visited = new Uint8Array(totalPixels);
  const queue = new Int32Array(totalPixels);
  const minBlobArea = Math.max(10, Math.round(totalPixels * 0.000045));
  const maxBlobArea = Math.round(totalPixels * 0.0085);

  const findCandidatesInRegion = (
    xStart: number,
    xEnd: number,
    yStart: number,
    yEnd: number,
    cornerTarget: Point2D
  ): CornerBlob[] => {
    const blobs: CornerBlob[] = [];

    for (let y = yStart; y < yEnd; y++) {
      for (let x = xStart; x < xEnd; x++) {
        const startIdx = y * aw + x;
        if (visited[startIdx] || lum[startIdx] > darkThreshold) continue;

        let head = 0;
        let tail = 0;
        queue[tail++] = startIdx;
        visited[startIdx] = 1;

        let area = 0;
        let minX = x;
        let maxX = x;
        let minY = y;
        let maxY = y;
        let sumX = 0;
        let sumY = 0;

        while (head < tail) {
          const idx = queue[head++];
          const px = idx % aw;
          const py = (idx - px) / aw;

          area++;
          sumX += px;
          sumY += py;
          if (px < minX) minX = px;
          if (px > maxX) maxX = px;
          if (py < minY) minY = py;
          if (py > maxY) maxY = py;

          if (area > maxBlobArea) continue;

          // 4-neighbors
          if (px > xStart) {
            const ni = idx - 1;
            if (!visited[ni] && lum[ni] <= darkThreshold) {
              visited[ni] = 1;
              queue[tail++] = ni;
            }
          }
          if (px + 1 < xEnd) {
            const ni = idx + 1;
            if (!visited[ni] && lum[ni] <= darkThreshold) {
              visited[ni] = 1;
              queue[tail++] = ni;
            }
          }
          if (py > yStart) {
            const ni = idx - aw;
            if (!visited[ni] && lum[ni] <= darkThreshold) {
              visited[ni] = 1;
              queue[tail++] = ni;
            }
          }
          if (py + 1 < yEnd) {
            const ni = idx + aw;
            if (!visited[ni] && lum[ni] <= darkThreshold) {
              visited[ni] = 1;
              queue[tail++] = ni;
            }
          }
        }

        if (area < minBlobArea || area > maxBlobArea) continue;

        const bw = maxX - minX + 1;
        const bh = maxY - minY + 1;
        const aspect = bw / bh;
        const fillRatio = area / (bw * bh);

        // Must resemble a solid square registration mark
        if (aspect < 0.55 || aspect > 1.85) continue;
        if (fillRatio < 0.52) continue;

        const cx = sumX / area;
        const cy = sumY / area;
        blobs.push({
          cx,
          cy,
          w: bw,
          h: bh,
          area,
          cornerDist: Math.hypot(cx - cornerTarget.x, cy - cornerTarget.y),
        });
      }
    }

    blobs.sort((a, b) => a.cornerDist - b.cornerDist);
    return blobs.slice(0, 5);
  };

  const rx = Math.round(aw * 0.36);
  const lx2 = Math.round(aw * 0.64);
  const ty = Math.round(ah * 0.35);
  const by2 = Math.round(ah * 0.65);

  const tlCandidates = findCandidatesInRegion(0, rx, 0, ty, { x: 0, y: 0 });
  const trCandidates = findCandidatesInRegion(lx2, aw, 0, ty, { x: aw, y: 0 });
  const blCandidates = findCandidatesInRegion(0, rx, by2, ah, { x: 0, y: ah });
  const brCandidates = findCandidatesInRegion(lx2, aw, by2, ah, { x: aw, y: ah });

  if (
    tlCandidates.length === 0 ||
    trCandidates.length === 0 ||
    blCandidates.length === 0 ||
    brCandidates.length === 0
  ) {
    return null;
  }

  let bestQuad: [CornerBlob, CornerBlob, CornerBlob, CornerBlob] | null = null;
  let bestScore = -1;

  for (const tl of tlCandidates) {
    for (const tr of trCandidates) {
      for (const br of brCandidates) {
        for (const bl of blCandidates) {
          // Verify roughly rectangular convex sheet bounds
          const topW = dist({ x: tl.cx, y: tl.cy }, { x: tr.cx, y: tr.cy });
          const botW = dist({ x: bl.cx, y: bl.cy }, { x: br.cx, y: br.cy });
          const leftH = dist({ x: tl.cx, y: tl.cy }, { x: bl.cx, y: bl.cy });
          const rightH = dist({ x: tr.cx, y: tr.cy }, { x: br.cx, y: br.cy });

          if (topW < aw * 0.38 || botW < aw * 0.38) continue;
          if (leftH < ah * 0.42 || rightH < ah * 0.42) continue;

          const widthSym = Math.min(topW, botW) / Math.max(topW, botW);
          const heightSym = Math.min(leftH, rightH) / Math.max(leftH, rightH);
          if (widthSym < 0.75 || heightSym < 0.75) continue;

          // Check top-left corner angle closeness to 90 degrees
          const vx1 = tr.cx - tl.cx;
          const vy1 = tr.cy - tl.cy;
          const vx2 = bl.cx - tl.cx;
          const vy2 = bl.cy - tl.cy;
          const cosTheta = Math.abs((vx1 * vx2 + vy1 * vy2) / (topW * leftH + 1e-6));
          if (cosTheta > 0.3) continue;

          // Similar marker sizes across the 4 corners
          const areas = [tl.area, tr.area, br.area, bl.area];
          const minA = Math.min(...areas);
          const maxA = Math.max(...areas);
          if (minA / maxA < 0.25) continue;

          const quadArea = ((topW + botW) * 0.5) * ((leftH + rightH) * 0.5);
          const score = quadArea * widthSym * heightSym;
          if (score > bestScore) {
            bestScore = score;
            bestQuad = [tl, tr, br, bl];
          }
        }
      }
    }
  }

  if (!bestQuad) return null;

  // Map back to source coordinates and expand slightly (~1.8%) so outer frame stays intact
  const invScale = 1 / scale;
  const pts = bestQuad.map((b) => ({
    x: b.cx * invScale,
    y: b.cy * invScale,
  }));

  const cx = (pts[0].x + pts[1].x + pts[2].x + pts[3].x) / 4;
  const cy = (pts[0].y + pts[1].y + pts[2].y + pts[3].y) / 4;
  const expand = 1.022;

  const expanded = pts.map((p) => ({
    x: Math.min(srcW - 1, Math.max(0, cx + (p.x - cx) * expand)),
    y: Math.min(srcH - 1, Math.max(0, cy + (p.y - cy) * expand)),
  })) as [Point2D, Point2D, Point2D, Point2D];

  return expanded;
}

// Apply perspective warp using homography (dst -> src) with bilinear sampling
function warpPerspectiveCanvas(
  sourceCanvas: HTMLCanvasElement,
  srcQuad: [Point2D, Point2D, Point2D, Point2D],
  maxDim: number
): HTMLCanvasElement | null {
  const [tl, tr, br, bl] = srcQuad;
  const avgW = (dist(tl, tr) + dist(bl, br)) / 2;
  const avgH = (dist(tl, bl) + dist(tr, br)) / 2;
  if (avgW < 50 || avgH < 50) return null;

  const scale = Math.min(1.6, maxDim / Math.max(avgW, avgH));
  const outW = Math.min(maxDim, Math.max(200, Math.round(avgW * scale)));
  const outH = Math.min(maxDim, Math.max(200, Math.round(avgH * scale)));

  const dstQuad: [Point2D, Point2D, Point2D, Point2D] = [
    { x: 0, y: 0 },
    { x: outW - 1, y: 0 },
    { x: outW - 1, y: outH - 1 },
    { x: 0, y: outH - 1 },
  ];

  const H = computeHomography(dstQuad, srcQuad);
  if (!H) return null;

  const srcCtx = sourceCanvas.getContext('2d', { willReadFrequently: true });
  if (!srcCtx) return null;

  const srcW = sourceCanvas.width;
  const srcH = sourceCanvas.height;
  const srcData = srcCtx.getImageData(0, 0, srcW, srcH).data;

  const outCanvas = document.createElement('canvas');
  outCanvas.width = outW;
  outCanvas.height = outH;
  const outCtx = outCanvas.getContext('2d');
  if (!outCtx) return null;

  const outImage = outCtx.createImageData(outW, outH);
  const dstData = outImage.data;

  const [h0, h1, h2, h3, h4, h5, h6, h7, h8] = H;

  for (let y = 0; y < outH; y++) {
    for (let x = 0; x < outW; x++) {
      const denom = h6 * x + h7 * y + h8;
      const sx = (h0 * x + h1 * y + h2) / denom;
      const sy = (h3 * x + h4 * y + h5) / denom;

      const dstIdx = (y * outW + x) * 4;
      if (sx < 0 || sx >= srcW - 1 || sy < 0 || sy >= srcH - 1) {
        dstData[dstIdx] = 255;
        dstData[dstIdx + 1] = 255;
        dstData[dstIdx + 2] = 255;
        dstData[dstIdx + 3] = 255;
        continue;
      }

      const x0 = sx | 0;
      const y0 = sy | 0;
      const dx = sx - x0;
      const dy = sy - y0;
      const idx00 = (y0 * srcW + x0) * 4;
      const idx10 = idx00 + 4;
      const idx01 = idx00 + srcW * 4;
      const idx11 = idx01 + 4;

      const w00 = (1 - dx) * (1 - dy);
      const w10 = dx * (1 - dy);
      const w01 = (1 - dx) * dy;
      const w11 = dx * dy;

      dstData[dstIdx] =
        srcData[idx00] * w00 +
        srcData[idx10] * w10 +
        srcData[idx01] * w01 +
        srcData[idx11] * w11;
      dstData[dstIdx + 1] =
        srcData[idx00 + 1] * w00 +
        srcData[idx10 + 1] * w10 +
        srcData[idx01 + 1] * w01 +
        srcData[idx11 + 1] * w11;
      dstData[dstIdx + 2] =
        srcData[idx00 + 2] * w00 +
        srcData[idx10 + 2] * w10 +
        srcData[idx01 + 2] * w01 +
        srcData[idx11 + 2] * w11;
      dstData[dstIdx + 3] = 255;
    }
  }

  outCtx.putImageData(outImage, 0, 0);
  return outCanvas;
}

// Convert canvas to crisp Grayscale + Paper-White Shadow Normalization + Darkening Gamma + Sharpening
function applyGrayscaleHighContrast(canvas: HTMLCanvasElement): boolean {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return false;

  const w = canvas.width;
  const h = canvas.height;
  const imgData = ctx.getImageData(0, 0, w, h);
  const data = imgData.data;
  const len = data.length;
  const pixelCount = w * h;

  // 1. Convert RGB -> Grayscale luminance buffer
  const gray = new Uint8Array(pixelCount);
  for (let i = 0, p = 0; i < len; i += 4, p++) {
    gray[p] = Math.round(0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]);
  }

  // 2. Estimate regional paper-white (85th percentile in a 6x8 coarse grid)
  // Using 85th percentile prevents dark bubble borders from lowering local background and washing out pencil fills!
  const gridCols = 6;
  const gridRows = 8;
  const cellWhite = new Float32Array(gridCols * gridRows);
  let minPaper = 255;
  let maxPaper = 0;

  for (let gy = 0; gy < gridRows; gy++) {
    const y0 = Math.floor((gy * h) / gridRows);
    const y1 = Math.floor(((gy + 1) * h) / gridRows);
    for (let gx = 0; gx < gridCols; gx++) {
      const x0 = Math.floor((gx * w) / gridCols);
      const x1 = Math.floor(((gx + 1) * w) / gridCols);

      const cellHist = new Int32Array(256);
      let count = 0;
      const step = Math.max(1, Math.floor(Math.min(x1 - x0, y1 - y0) / 40));
      for (let y = y0; y < y1; y += step) {
        for (let x = x0; x < x1; x += step) {
          cellHist[gray[y * w + x]]++;
          count++;
        }
      }

      const target = Math.floor(count * 0.85);
      let acc = 0;
      let p85 = 240;
      for (let v = 0; v < 256; v++) {
        acc += cellHist[v];
        if (acc >= target) {
          p85 = v;
          break;
        }
      }
      const clampedP85 = Math.max(110, p85);
      cellWhite[gy * gridCols + gx] = clampedP85;
      if (clampedP85 < minPaper) minPaper = clampedP85;
      if (clampedP85 > maxPaper) maxPaper = clampedP85;
    }
  }

  // Only perform shadow flattening if real uneven lighting exists (>26 levels across the page)
  const needsShadowFlatten = maxPaper - minPaper > 26;
  const flattened = new Uint8Array(pixelCount);

  if (needsShadowFlatten) {
    for (let y = 0; y < h; y++) {
      const fy = ((y + 0.5) / h) * gridRows - 0.5;
      const gy0 = Math.max(0, Math.min(gridRows - 1, Math.floor(fy)));
      const gy1 = Math.max(0, Math.min(gridRows - 1, gy0 + 1));
      const ty = Math.max(0, Math.min(1, fy - gy0));

      for (let x = 0; x < w; x++) {
        const fx = ((x + 0.5) / w) * gridCols - 0.5;
        const gx0 = Math.max(0, Math.min(gridCols - 1, Math.floor(fx)));
        const gx1 = Math.max(0, Math.min(gridCols - 1, gx0 + 1));
        const tx = Math.max(0, Math.min(1, fx - gx0));

        const w00 = cellWhite[gy0 * gridCols + gx0];
        const w10 = cellWhite[gy0 * gridCols + gx1];
        const w01 = cellWhite[gy1 * gridCols + gx0];
        const w11 = cellWhite[gy1 * gridCols + gx1];

        const paperEst =
          w00 * (1 - tx) * (1 - ty) +
          w10 * tx * (1 - ty) +
          w01 * (1 - tx) * ty +
          w11 * tx * ty;

        const px = gray[y * w + x];
        flattened[y * w + x] = Math.min(255, Math.max(0, Math.round((px / paperEst) * 245)));
      }
    }
  } else {
    flattened.set(gray);
  }

  // 3. Auto-levels + Pencil-Darkening Gamma + S-curve contrast boost
  const hist = new Int32Array(256);
  for (let p = 0; p < pixelCount; p++) {
    hist[flattened[p]]++;
  }

  let cum = 0;
  let darkAnchor = 20;
  let whiteAnchor = 242;
  const darkCut = Math.round(pixelCount * 0.015);
  const whiteCut = Math.round(pixelCount * 0.86);

  for (let v = 0; v < 256; v++) {
    cum += hist[v];
    if (cum <= darkCut) darkAnchor = v;
    if (cum <= whiteCut) whiteAnchor = v;
  }

  const safeDark = Math.min(darkAnchor, 80);
  const safeWhite = Math.max(whiteAnchor, safeDark + 80);
  const span = safeWhite - safeDark;

  const lut = new Uint8ClampedArray(256);
  for (let v = 0; v < 256; v++) {
    const norm = Math.min(1, Math.max(0, (v - safeDark) / span));
    // Gamma > 1.0 pulls faint pencil shading darker while keeping white paper crisp
    const gammaAdjusted = Math.pow(norm, 1.24);
    const contrasted = (gammaAdjusted - 0.5) * 1.32 + 0.5;
    lut[v] = Math.min(255, Math.max(0, Math.round(contrasted * 255)));
  }

  const contrastedBuf = new Uint8Array(pixelCount);
  for (let p = 0; p < pixelCount; p++) {
    contrastedBuf[p] = lut[flattened[p]];
  }

  // 4. Lightweight 3x3 sharpening pass so bubble edges & markings stay crisp
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const p = y * w + x;
      let val = contrastedBuf[p];
      if (x > 0 && x < w - 1 && y > 0 && y < h - 1) {
        const center = contrastedBuf[p];
        const neighbors =
          contrastedBuf[p - 1] +
          contrastedBuf[p + 1] +
          contrastedBuf[p - w] +
          contrastedBuf[p + w];
        val = Math.min(255, Math.max(0, Math.round(1.75 * center - 0.1875 * neighbors)));
      }
      const di = p * 4;
      data[di] = val;
      data[di + 1] = val;
      data[di + 2] = val;
      data[di + 3] = 255;
    }
  }

  ctx.putImageData(imgData, 0, 0);
  return true;
}

export function preprocessLjkCanvas(
  sourceCanvas: HTMLCanvasElement,
  options: PreprocessOptions = {}
): PreprocessedImageResult {
  const maxDim = options.maxDim ?? 2048;
  const autoCropCorners = options.autoCropCorners ?? true;
  const enhanceContrast = options.enhanceContrast ?? true;
  const jpegQuality = options.jpegQuality ?? 0.90;

  let workingCanvas: HTMLCanvasElement = sourceCanvas;
  let cornerCropApplied = false;

  if (autoCropCorners) {
    const quad = detectLjkCornerQuad(sourceCanvas);
    if (quad) {
      const warped = warpPerspectiveCanvas(sourceCanvas, quad, maxDim);
      if (warped) {
        workingCanvas = warped;
        cornerCropApplied = true;
      }
    }
  }

  // Resize down (or copy) to maxDim if not already warped to target
  if (!cornerCropApplied) {
    const srcW = sourceCanvas.width;
    const srcH = sourceCanvas.height;
    let targetW = srcW;
    let targetH = srcH;
    if (srcW > maxDim || srcH > maxDim) {
      if (srcW >= srcH) {
        targetH = Math.round((srcH * maxDim) / srcW);
        targetW = maxDim;
      } else {
        targetW = Math.round((srcW * maxDim) / srcH);
        targetH = maxDim;
      }
    }
    const resized = document.createElement('canvas');
    resized.width = targetW;
    resized.height = targetH;
    const rCtx = resized.getContext('2d');
    if (rCtx) {
      rCtx.imageSmoothingEnabled = true;
      rCtx.imageSmoothingQuality = 'high';
      rCtx.drawImage(sourceCanvas, 0, 0, targetW, targetH);
      workingCanvas = resized;
    }
  }

  let contrastApplied = false;
  if (enhanceContrast) {
    contrastApplied = applyGrayscaleHighContrast(workingCanvas);
  }

  const dataUrl = workingCanvas.toDataURL('image/jpeg', jpegQuality);
  const notes: string[] = [];
  notes.push(`${workingCanvas.width}×${workingCanvas.height}px`);
  if (cornerCropApplied) notes.push('Auto-Crop 4 Sudut');
  if (contrastApplied) notes.push('Grayscale & Kontras Tinggi');

  return {
    dataUrl,
    width: workingCanvas.width,
    height: workingCanvas.height,
    cornerCropApplied,
    contrastApplied,
    note: notes.join(' · '),
  };
}

export function preprocessLjkDataUrl(
  sourceUrl: string,
  options: PreprocessOptions = {}
): Promise<PreprocessedImageResult> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const w = img.naturalWidth || img.width || 1280;
        const h = img.naturalHeight || img.height || 720;
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve({
            dataUrl: sourceUrl,
            width: w,
            height: h,
            cornerCropApplied: false,
            contrastApplied: false,
            note: 'Gambar asli',
          });
          return;
        }
        ctx.drawImage(img, 0, 0, w, h);
        resolve(preprocessLjkCanvas(canvas, options));
      } catch {
        resolve({
          dataUrl: sourceUrl,
          width: 0,
          height: 0,
          cornerCropApplied: false,
          contrastApplied: false,
          note: 'Gambar asli',
        });
      }
    };
    img.onerror = () => {
      resolve({
        dataUrl: sourceUrl,
        width: 0,
        height: 0,
        cornerCropApplied: false,
        contrastApplied: false,
        note: 'Gambar asli',
      });
    };
    img.src = sourceUrl;
  });
}
