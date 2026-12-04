export interface OmrOptionRatio {
  option: string;
  blackRatio: number;
}

export interface OmrQuestionDetection {
  questionNumber: number;
  selectedOption: string | null;
  needsReview: boolean;
  reviewReason?: string;
  confidence: 'high' | 'medium' | 'low';
  maxRatio: number;
  secondRatio: number;
  optionRatios: OmrOptionRatio[];
}

export interface OmrDetectionResult {
  success: true;
  cornersDetected: true;
  totalQuestions: number;
  optionsCount: number;
  answersByNumber: Record<number, string | null>;
  needsReviewByNumber: Record<number, string>;
  details: OmrQuestionDetection[];
  diagnosticsNote: string;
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

function dist(a: Point2D, b: Point2D): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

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

/**
 * Deteksi centroid 4 kotak hitam fiducial di keempat sudut template LJK.
 * Mengembalikan koordinat [TL, TR, BR, BL] pada canvas asli atau melempar Error bila gagal.
 */
function detectFourCornerFiducials(
  sourceCanvas: HTMLCanvasElement
): [Point2D, Point2D, Point2D, Point2D] {
  const srcW = sourceCanvas.width;
  const srcH = sourceCanvas.height;
  if (srcW < 150 || srcH < 150) {
    throw new Error('Resolusi gambar terlalu kecil untuk deteksi 4 kotak sudut LJK.');
  }

  const analysisMax = 560;
  const scale = Math.min(1, analysisMax / Math.max(srcW, srcH));
  const aw = Math.max(100, Math.round(srcW * scale));
  const ah = Math.max(100, Math.round(srcH * scale));

  const aCanvas = document.createElement('canvas');
  aCanvas.width = aw;
  aCanvas.height = ah;
  const aCtx = aCanvas.getContext('2d', { willReadFrequently: true });
  if (!aCtx) {
    throw new Error('Konteks Canvas 2D tidak tersedia untuk deteksi OMR.');
  }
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
  const darkThreshold = Math.min(125, Math.max(42, Math.round(meanLum * 0.53)));

  const visited = new Uint8Array(totalPixels);
  const queue = new Int32Array(totalPixels);
  const minBlobArea = Math.max(12, Math.round(totalPixels * 0.000045));
  const maxBlobArea = Math.round(totalPixels * 0.009);

  const findCandidates = (
    xStart: number,
    xEnd: number,
    yStart: number,
    yEnd: number,
    target: Point2D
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

        if (aspect < 0.52 || aspect > 1.9) continue;
        if (fillRatio < 0.52) continue;

        const cx = sumX / area;
        const cy = sumY / area;
        blobs.push({
          cx,
          cy,
          w: bw,
          h: bh,
          area,
          cornerDist: Math.hypot(cx - target.x, cy - target.y),
        });
      }
    }

    blobs.sort((a, b) => a.cornerDist - b.cornerDist);
    return blobs.slice(0, 6);
  };

  const rx = Math.round(aw * 0.36);
  const lx2 = Math.round(aw * 0.64);
  const ty = Math.round(ah * 0.35);
  const by2 = Math.round(ah * 0.65);

  const tlList = findCandidates(0, rx, 0, ty, { x: 0, y: 0 });
  const trList = findCandidates(lx2, aw, 0, ty, { x: aw, y: 0 });
  const blList = findCandidates(0, rx, by2, ah, { x: 0, y: ah });
  const brList = findCandidates(lx2, aw, by2, ah, { x: aw, y: ah });

  if (tlList.length === 0 || trList.length === 0 || blList.length === 0 || brList.length === 0) {
    throw new Error('4 kotak hitam sudut lembar jawaban (fiducial markers) tidak terdeteksi lengkap.');
  }

  let bestQuad: [CornerBlob, CornerBlob, CornerBlob, CornerBlob] | null = null;
  let bestScore = -1;

  for (const tl of tlList) {
    for (const tr of trList) {
      for (const br of brList) {
        for (const bl of blList) {
          const topW = dist({ x: tl.cx, y: tl.cy }, { x: tr.cx, y: tr.cy });
          const botW = dist({ x: bl.cx, y: bl.cy }, { x: br.cx, y: br.cy });
          const leftH = dist({ x: tl.cx, y: tl.cy }, { x: bl.cx, y: bl.cy });
          const rightH = dist({ x: tr.cx, y: tr.cy }, { x: br.cx, y: br.cy });

          if (topW < aw * 0.36 || botW < aw * 0.36) continue;
          if (leftH < ah * 0.40 || rightH < ah * 0.40) continue;

          const widthSym = Math.min(topW, botW) / Math.max(topW, botW);
          const heightSym = Math.min(leftH, rightH) / Math.max(leftH, rightH);
          if (widthSym < 0.72 || heightSym < 0.72) continue;

          const vx1 = tr.cx - tl.cx;
          const vy1 = tr.cy - tl.cy;
          const vx2 = bl.cx - tl.cx;
          const vy2 = bl.cy - tl.cy;
          const cosTheta = Math.abs((vx1 * vx2 + vy1 * vy2) / (topW * leftH + 1e-6));
          if (cosTheta > 0.32) continue;

          const areas = [tl.area, tr.area, br.area, bl.area];
          if (Math.min(...areas) / Math.max(...areas) < 0.25) continue;

          const areaQuad = ((topW + botW) * 0.5) * ((leftH + rightH) * 0.5);
          const score = areaQuad * widthSym * heightSym;
          if (score > bestScore) {
            bestScore = score;
            bestQuad = [tl, tr, br, bl];
          }
        }
      }
    }
  }

  if (!bestQuad) {
    throw new Error('Geometri 4 kotak sudut tidak membentuk bidang persegi panjang LJK yang valid.');
  }

  const invScale = 1 / scale;
  return [
    { x: bestQuad[0].cx * invScale, y: bestQuad[0].cy * invScale },
    { x: bestQuad[1].cx * invScale, y: bestQuad[1].cy * invScale },
    { x: bestQuad[2].cx * invScale, y: bestQuad[2].cy * invScale },
    { x: bestQuad[3].cx * invScale, y: bestQuad[3].cy * invScale },
  ];
}

/**
 * Meluruskan perspektif tepat di antara 4 pusat kotak fiducial ke kanvas kanonik,
 * lalu mengembalikan buffer grayscale ter-normalisasi pencahayaan + biner hitam-putih (1 = hitam, 0 = putih).
 */
function warpAndBinarizeSheet(
  sourceCanvas: HTMLCanvasElement,
  srcQuad: [Point2D, Point2D, Point2D, Point2D]
): { width: number; height: number; binary: Uint8Array } {
  const [tl, tr, br, bl] = srcQuad;
  const avgW = (dist(tl, tr) + dist(bl, br)) / 2;
  const avgH = (dist(tl, bl) + dist(tr, br)) / 2;

  const outW = 1400;
  const aspect = Math.min(1.65, Math.max(1.22, avgH / Math.max(1, avgW)));
  const outH = Math.round(outW * aspect);

  const dstQuad: [Point2D, Point2D, Point2D, Point2D] = [
    { x: 0, y: 0 },
    { x: outW - 1, y: 0 },
    { x: outW - 1, y: outH - 1 },
    { x: 0, y: outH - 1 },
  ];

  const H = computeHomography(dstQuad, srcQuad);
  if (!H) {
    throw new Error('Gagal menghitung matriks pelurusan perspektif OMR.');
  }

  const srcCtx = sourceCanvas.getContext('2d', { willReadFrequently: true });
  if (!srcCtx) {
    throw new Error('Gagal membaca piksel gambar sumber untuk OMR.');
  }

  const srcW = sourceCanvas.width;
  const srcH = sourceCanvas.height;
  const srcData = srcCtx.getImageData(0, 0, srcW, srcH).data;
  const pixelCount = outW * outH;
  const gray = new Uint8Array(pixelCount);

  const [h0, h1, h2, h3, h4, h5, h6, h7, h8] = H;

  for (let y = 0; y < outH; y++) {
    for (let x = 0; x < outW; x++) {
      const denom = h6 * x + h7 * y + h8;
      const sx = (h0 * x + h1 * y + h2) / denom;
      const sy = (h3 * x + h4 * y + h5) / denom;

      if (sx < 0 || sx >= srcW - 1 || sy < 0 || sy >= srcH - 1) {
        gray[y * outW + x] = 255;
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

      const r = srcData[idx00] * w00 + srcData[idx10] * w10 + srcData[idx01] * w01 + srcData[idx11] * w11;
      const g =
        srcData[idx00 + 1] * w00 +
        srcData[idx10 + 1] * w10 +
        srcData[idx01 + 1] * w01 +
        srcData[idx11 + 1] * w11;
      const b =
        srcData[idx00 + 2] * w00 +
        srcData[idx10 + 2] * w10 +
        srcData[idx01 + 2] * w01 +
        srcData[idx11 + 2] * w11;

      gray[y * outW + x] = Math.round(0.299 * r + 0.587 * g + 0.114 * b);
    }
  }

  // Normalisasi bayangan kertas via estimasi paper-white persentil ke-85 (grid 6x8)
  const gridCols = 6;
  const gridRows = 8;
  const cellWhite = new Float32Array(gridCols * gridRows);
  let minPaper = 255;
  let maxPaper = 0;

  for (let gy = 0; gy < gridRows; gy++) {
    const y0 = Math.floor((gy * outH) / gridRows);
    const y1 = Math.floor(((gy + 1) * outH) / gridRows);
    for (let gx = 0; gx < gridCols; gx++) {
      const x0 = Math.floor((gx * outW) / gridCols);
      const x1 = Math.floor(((gx + 1) * outW) / gridCols);

      const hist = new Int32Array(256);
      let count = 0;
      const step = Math.max(1, Math.floor(Math.min(x1 - x0, y1 - y0) / 36));
      for (let y = y0; y < y1; y += step) {
        for (let x = x0; x < x1; x += step) {
          hist[gray[y * outW + x]]++;
          count++;
        }
      }

      const target = Math.floor(count * 0.85);
      let acc = 0;
      let p85 = 242;
      for (let v = 0; v < 256; v++) {
        acc += hist[v];
        if (acc >= target) {
          p85 = v;
          break;
        }
      }
      const clamped = Math.max(115, p85);
      cellWhite[gy * gridCols + gx] = clamped;
      if (clamped < minPaper) minPaper = clamped;
      if (clamped > maxPaper) maxPaper = clamped;
    }
  }

  const normalized = new Uint8Array(pixelCount);
  if (maxPaper - minPaper > 20) {
    for (let y = 0; y < outH; y++) {
      const fy = ((y + 0.5) / outH) * gridRows - 0.5;
      const gy0 = Math.max(0, Math.min(gridRows - 1, Math.floor(fy)));
      const gy1 = Math.max(0, Math.min(gridRows - 1, gy0 + 1));
      const ty = Math.max(0, Math.min(1, fy - gy0));

      for (let x = 0; x < outW; x++) {
        const fx = ((x + 0.5) / outW) * gridCols - 0.5;
        const gx0 = Math.max(0, Math.min(gridCols - 1, Math.floor(fx)));
        const gx1 = Math.max(0, Math.min(gridCols - 1, gx0 + 1));
        const tx = Math.max(0, Math.min(1, fx - gx0));

        const paperEst =
          cellWhite[gy0 * gridCols + gx0] * (1 - tx) * (1 - ty) +
          cellWhite[gy0 * gridCols + gx1] * tx * (1 - ty) +
          cellWhite[gy1 * gridCols + gx0] * (1 - tx) * ty +
          cellWhite[gy1 * gridCols + gx1] * tx * ty;

        const px = gray[y * outW + x];
        normalized[y * outW + x] = Math.min(255, Math.max(0, Math.round((px / paperEst) * 245)));
      }
    }
  } else {
    normalized.set(gray);
  }

  // Hitung Otsu threshold pada area JAWABAN (paruh bawah lembar)
  const roiStartY = Math.floor(outH * 0.40);
  const otsuHist = new Int32Array(256);
  let roiCount = 0;
  for (let y = roiStartY; y < outH; y += 2) {
    for (let x = 0; x < outW; x += 2) {
      otsuHist[normalized[y * outW + x]]++;
      roiCount++;
    }
  }

  let totalSum = 0;
  for (let i = 0; i < 256; i++) totalSum += i * otsuHist[i];

  let sumB = 0;
  let wB = 0;
  let maxVar = -1;
  let otsuThresh = 152;

  for (let t = 0; t < 256; t++) {
    wB += otsuHist[t];
    if (wB === 0) continue;
    const wF = roiCount - wB;
    if (wF === 0) break;
    sumB += t * otsuHist[t];
    const mB = sumB / wB;
    const mF = (totalSum - sumB) / wF;
    const betweenVar = wB * wF * (mB - mF) * (mB - mF);
    if (betweenVar > maxVar) {
      maxVar = betweenVar;
      otsuThresh = t;
    }
  }

  // Clamp threshold agar huruf cetak tipis A/B/C/D pada bulatan kosong tidak dominan,
  // sementara arsiran pensil 2B & pulpen hitam menjadi biner hitam pekat
  const finalThresh = Math.min(168, Math.max(132, Math.round(otsuThresh)));
  const binary = new Uint8Array(pixelCount);
  for (let i = 0; i < pixelCount; i++) {
    binary[i] = normalized[i] <= finalThresh ? 1 : 0;
  }

  return { width: outW, height: outH, binary };
}

/**
 * Cari posisi vertikal & jarak antar baris grid JAWABAN pada kanvas biner ter-normalisasi
 * berdasarkan tata letak grid-cols-4 x 5 baris per blok di AnswerSheetTemplateModal.tsx.
 */
function locateJawabanGridVertical(
  binary: Uint8Array,
  w: number,
  h: number,
  colOptionBounds: Array<{ minX: number; maxX: number }>,
  totalQuestions: number,
  bubbleRadius: number
): { yBlock0: number; rowPitch: number; blockGap: number } {
  // 1. Proyeksi garis horizontal penuh untuk mendeteksi divider judul "JAWABAN"
  const xLineStart = Math.floor(w * 0.04);
  const xLineEnd = Math.floor(w * 0.96);
  const lineWidth = xLineEnd - xLineStart;

  const hLines: number[] = [];
  let inLine = false;
  let lineStart = 0;
  const searchTop = Math.floor(h * 0.36);
  const searchBottom = Math.floor(h * 0.68);

  for (let y = searchTop; y < searchBottom; y++) {
    let black = 0;
    const rowOff = y * w;
    for (let x = xLineStart; x < xLineEnd; x++) {
      black += binary[rowOff + x];
    }
    const isLine = black / lineWidth >= 0.44;
    if (isLine && !inLine) {
      inLine = true;
      lineStart = y;
    } else if (!isLine && inLine) {
      inLine = false;
      hLines.push(Math.round((lineStart + y - 1) / 2));
    }
  }

  // Cari pasangan garis pembatas container JAWABAN & divider bawah subtitle ("JAWABAN / Hitamkan...")
  // Di AnswerSheetTemplateModal.tsx: jarak top-border JAWABAN ke divider bawah subtitle ~ 28-42 CSS px (~58-88px di W=1400)
  let yAnchorDivider = Math.round(h * 0.505);
  for (let i = 0; i < hLines.length - 1; i++) {
    const gap = hLines[i + 1] - hLines[i];
    if (gap >= Math.round(h * 0.024) && gap <= Math.round(h * 0.055)) {
      if (hLines[i + 1] >= h * 0.42 && hLines[i + 1] <= h * 0.65) {
        yAnchorDivider = hLines[i + 1];
      }
    }
  }

  // 2. Proyeksi tinta khusus di area X bulatan opsi pada keempat kolom
  const optionBandInk = new Float32Array(h);
  let totalOptionSpan = 0;
  for (const b of colOptionBounds) totalOptionSpan += Math.max(1, b.maxX - b.minX);

  for (let y = Math.floor(h * 0.40); y < Math.floor(h * 0.96); y++) {
    let black = 0;
    const rowOff = y * w;
    for (const b of colOptionBounds) {
      for (let x = b.minX; x <= b.maxX; x++) {
        black += binary[rowOff + x];
      }
    }
    optionBandInk[y] = black / totalOptionSpan;
  }

  // 3. Pencarian comb-template untuk (yBlock0, rowPitch, blockGap)
  const expectedRowPitch = Math.round(w * 0.0258); // ~36px di W=1400
  const minPitch = Math.round(expectedRowPitch * 0.80);
  const maxPitch = Math.round(expectedRowPitch * 1.24);
  const expectedBlockGap = Math.round(w * 0.020); // ~28px di W=1400

  const ySearchMin = Math.max(Math.floor(h * 0.43), yAnchorDivider - Math.round(h * 0.035));
  const ySearchMax = Math.min(Math.floor(h * 0.66), yAnchorDivider + Math.round(h * 0.075));

  const rowsInFirstBlock = Math.min(5, totalQuestions);
  const hasSecondBlockRow = totalQuestions > 20;
  const halfR = Math.max(4, Math.round(bubbleRadius * 0.72));

  const avgBandAt = (cy: number, radiusY: number): number => {
    const y0 = Math.max(0, Math.round(cy - radiusY));
    const y1 = Math.min(h - 1, Math.round(cy + radiusY));
    let sum = 0;
    let cnt = 0;
    for (let yy = y0; yy <= y1; yy++) {
      sum += optionBandInk[yy];
      cnt++;
    }
    return cnt > 0 ? sum / cnt : 0;
  };

  let bestY0 = yAnchorDivider + Math.round(w * 0.026);
  let bestPitch = expectedRowPitch;
  let bestGap = expectedBlockGap;
  let bestCombScore = -Infinity;

  for (let pitch = minPitch; pitch <= maxPitch; pitch += 1) {
    for (let y0 = ySearchMin; y0 <= ySearchMax; y0 += 2) {
      let score = 0;
      for (let r = 0; r < rowsInFirstBlock; r++) {
        const cy = y0 + r * pitch;
        score += avgBandAt(cy, halfR);
        if (r < rowsInFirstBlock - 1) {
          // Penalti untuk celah putih antar baris agar tidak mengunci di sela baris
          score -= 0.75 * avgBandAt(cy + pitch * 0.5, Math.max(2, Math.round(pitch * 0.14)));
        }
      }

      if (hasSecondBlockRow) {
        const rowsInSecond = Math.min(5, totalQuestions - 20);
        let bestLocalGap = expectedBlockGap;
        let bestSecondScore = -Infinity;
        const gMin = Math.round(w * 0.011);
        const gMax = Math.round(w * 0.032);

        for (let g = gMin; g <= gMax; g += 2) {
          let s2 = 0;
          const y1Start = y0 + 5 * pitch + g;
          if (y1Start + (rowsInSecond - 1) * pitch >= h - 10) continue;
          for (let r = 0; r < rowsInSecond; r++) {
            s2 += avgBandAt(y1Start + r * pitch, halfR);
          }
          if (s2 > bestSecondScore) {
            bestSecondScore = s2;
            bestLocalGap = g;
          }
        }
        const totalScore = score + bestSecondScore * 0.8;
        if (totalScore > bestCombScore) {
          bestCombScore = totalScore;
          bestY0 = y0;
          bestPitch = pitch;
          bestGap = bestLocalGap;
        }
      } else if (score > bestCombScore) {
        bestCombScore = score;
        bestY0 = y0;
        bestPitch = pitch;
        bestGap = expectedBlockGap;
      }
    }
  }

  return { yBlock0: bestY0, rowPitch: bestPitch, blockGap: bestGap };
}

/**
 * Fine-tuning posisi tengah (cx, cy) sebuah lingkaran opsi dengan mencocokkan cincin luar lingkaran
 * pada peta biner di sekitar perkiraan ±4px agar posisi sampling inti selalu tepat di tengah bulatan.
 */
function refineCircleCenter(
  binary: Uint8Array,
  w: number,
  h: number,
  estCx: number,
  estCy: number,
  radius: number
): Point2D {
  const outerRMin = (radius * 0.85) * (radius * 0.85);
  const outerRMax = (radius * 1.15) * (radius * 1.15);
  const rSearch = 4;

  let bestX = estCx;
  let bestY = estCy;
  let bestRingScore = -1;

  const rBound = Math.ceil(radius * 1.2);
  for (let dy = -rSearch; dy <= rSearch; dy++) {
    for (let dx = -rSearch; dx <= rSearch; dx++) {
      const cx = estCx + dx;
      const cy = estCy + dy;
      if (cx - rBound < 0 || cx + rBound >= w || cy - rBound < 0 || cy + rBound >= h) continue;

      let ringBlack = 0;
      let ringTotal = 0;
      for (let oy = -rBound; oy <= rBound; oy += 2) {
        const py = Math.round(cy + oy);
        const rowOff = py * w;
        for (let ox = -rBound; ox <= rBound; ox += 2) {
          const d2 = ox * ox + oy * oy;
          if (d2 >= outerRMin && d2 <= outerRMax) {
            const px = Math.round(cx + ox);
            ringBlack += binary[rowOff + px];
            ringTotal++;
          }
        }
      }

      const ringDensity = ringTotal > 0 ? ringBlack / ringTotal : 0;
      // Sedikit preferensi terhadap posisi awal agar tidak melompat ke bulatan sebelah
      const shiftPenalty = (dx * dx + dy * dy) * 0.004;
      const score = ringDensity - shiftPenalty;
      if (score > bestRingScore) {
        bestRingScore = score;
        bestX = cx;
        bestY = cy;
      }
    }
  }

  return { x: bestX, y: bestY };
}

/**
 * Hitung rasio piksel hitam di dalam inti lingkaran opsi (radius 0.76 * R, di dalam garis bingkai lingkaran).
 * Huruf cetak tipis (A/B/C/D) pada bulatan kosong umumnya hanya ~5%–11%,
 * sedangkan arsiran pensil 2B, pulpen, atau silang penuh berkisar ~22%–95%.
 */
function measureCircleInteriorBlackRatio(
  binary: Uint8Array,
  w: number,
  h: number,
  cx: number,
  cy: number,
  radius: number
): number {
  const innerR = radius * 0.76;
  const innerR2 = innerR * innerR;
  const bound = Math.ceil(innerR);

  let blackCount = 0;
  let totalCount = 0;

  const yStart = Math.max(0, Math.round(cy - bound));
  const yEnd = Math.min(h - 1, Math.round(cy + bound));
  const xStart = Math.max(0, Math.round(cx - bound));
  const xEnd = Math.min(w - 1, Math.round(cx + bound));

  for (let y = yStart; y <= yEnd; y++) {
    const dy = y - cy;
    const rowOff = y * w;
    for (let x = xStart; x <= xEnd; x++) {
      const dx = x - cx;
      if (dx * dx + dy * dy <= innerR2) {
        blackCount += binary[rowOff + x];
        totalCount++;
      }
    }
  }

  return totalCount > 0 ? blackCount / totalCount : 0;
}

/**
 * Deteksi OMR berbasis koordinat piksel murni khusus Pilihan Ganda (PG) pada template LJK SmartGrader.
 *
 * - Mendeteksi 4 kotak hitam sudut & meluruskan perspektif.
 * - Binerisasi adaptif untuk menghilangkan bayangan kertas.
 * - Memetakan grid 4 kolom x 5 baris per blok sesuai AnswerSheetTemplateModal.tsx.
 * - Aturan keputusan per nomor:
 *   1) Pilih opsi tertinggi jika >= 18% dan unggul >= 8% dari opsi kedua.
 *   2) Jika tidak ada opsi >= 18% -> null + needsReview: true.
 *   3) Jika >= 2 opsi >= 22% -> needsReview: true.
 */
export function detectMultipleChoiceOMR(
  canvas: HTMLCanvasElement,
  totalQuestions: number,
  optionsCount: number
): OmrDetectionResult {
  const safeTotal = Math.max(1, Math.floor(totalQuestions));
  const safeOpts = Math.min(5, Math.max(2, Math.floor(optionsCount || 4)));

  // 1. Deteksi 4 kotak hitam sudut & luruskan perspektif + binerisasi
  const corners = detectFourCornerFiducials(canvas);
  const { width: w, height: h, binary } = warpAndBinarizeSheet(canvas, corners);

  // 2. Petakan koordinat X setiap opsi dalam 4 kolom sesuai tata letak AnswerSheetTemplateModal.tsx
  const gridLeft = 0.012 * w;
  const gridWidth = 0.976 * w;
  const colGap = 0.012 * w;
  const colWidth = (gridWidth - 3 * colGap) / 4;
  const blockRightPad = 0.0105 * w;

  const isFiveOpt = safeOpts >= 5;
  const bubbleRadius = (isFiveOpt ? 0.0098 : 0.0113) * w;
  const optionPitch = (isFiveOpt ? 0.0226 : 0.0286) * w;

  const optionLabels = Array.from({ length: safeOpts }, (_, i) => String.fromCharCode(65 + i));
  const colOptionCentersX: number[][] = [];
  const colOptionBounds: Array<{ minX: number; maxX: number }> = [];

  for (let col = 0; col < 4; col++) {
    const colLeft = gridLeft + col * (colWidth + colGap);
    const colRight = colLeft + colWidth;
    const rightmostCx = colRight - blockRightPad - bubbleRadius;

    const centersX: number[] = [];
    for (let optIdx = 0; optIdx < safeOpts; optIdx++) {
      centersX.push(rightmostCx - (safeOpts - 1 - optIdx) * optionPitch);
    }
    colOptionCentersX.push(centersX);
    colOptionBounds.push({
      minX: Math.max(0, Math.floor(centersX[0] - bubbleRadius * 1.2)),
      maxX: Math.min(w - 1, Math.ceil(centersX[safeOpts - 1] + bubbleRadius * 1.2)),
    });
  }

  // 3. Temukan posisi vertikal grid baris jawaban
  const { yBlock0, rowPitch, blockGap } = locateJawabanGridVertical(
    binary,
    w,
    h,
    colOptionBounds,
    safeTotal,
    bubbleRadius
  );

  // 4. Evaluasi setiap nomor soal
  const answersByNumber: Record<number, string | null> = {};
  const needsReviewByNumber: Record<number, string> = {};
  const details: OmrQuestionDetection[] = [];

  const blockRowStride = 5 * rowPitch + blockGap;

  for (let idx = 0; idx < safeTotal; idx++) {
    const qNum = idx + 1;
    const blockIdx = Math.floor(idx / 5);
    const rowInBlock = idx % 5;
    const col = blockIdx % 4;
    const blockRow = Math.floor(blockIdx / 4);

    const estY = yBlock0 + blockRow * blockRowStride + rowInBlock * rowPitch;
    const centersX = colOptionCentersX[col];

    const optionRatios: OmrOptionRatio[] = [];
    for (let optIdx = 0; optIdx < safeOpts; optIdx++) {
      const refined = refineCircleCenter(
        binary,
        w,
        h,
        centersX[optIdx],
        estY,
        bubbleRadius
      );
      const ratio = measureCircleInteriorBlackRatio(
        binary,
        w,
        h,
        refined.x,
        refined.y,
        bubbleRadius
      );
      optionRatios.push({
        option: optionLabels[optIdx],
        blackRatio: Math.round(ratio * 1000) / 1000,
      });
    }

    const sorted = [...optionRatios].sort((a, b) => b.blackRatio - a.blackRatio);
    const best = sorted[0];
    const second = sorted[1] ?? { option: '', blackRatio: 0 };
    const margin = best.blackRatio - second.blackRatio;
    const doubleFilledOpts = optionRatios.filter((o) => o.blackRatio >= 0.22);

    let selectedOption: string | null = null;
    let needsReview = false;
    let reviewReason: string | undefined;
    let confidence: 'high' | 'medium' | 'low' = 'high';

    if (best.blackRatio < 0.18) {
      // Aturan: jika tidak ada opsi mencapai 18%, anggap kosong (null) + needsReview
      selectedOption = null;
      needsReview = true;
      confidence = 'low';
      reviewReason = `OMR: Kosong / arsiran terlalu tipis (tertinggi ${Math.round(best.blackRatio * 100)}%, minimal 18%).`;
    } else if (doubleFilledOpts.length >= 2) {
      // Aturan: jika >= 2 opsi >= 22%, tandai needsReview (jawaban ganda/ambigu)
      needsReview = true;
      confidence = 'low';
      selectedOption = margin >= 0.08 ? best.option : null;
      const listStr = doubleFilledOpts
        .map((o) => `${o.option}:${Math.round(o.blackRatio * 100)}%`)
        .join(', ');
      reviewReason = `OMR: Jawaban ganda/ambigu terdeteksi (${listStr}).`;
    } else if (margin >= 0.08) {
      // Aturan: tertinggi >= 18% dan selisih >= 8% dari opsi kedua
      selectedOption = best.option;
      needsReview = false;
      confidence = best.blackRatio >= 0.30 && margin >= 0.14 ? 'high' : 'medium';
    } else {
      // >= 18% namun selisih < 8% dengan opsi kedua -> ambigu
      selectedOption = null;
      needsReview = true;
      confidence = 'low';
      reviewReason = `OMR: Selisih kepekatan ${best.option} (${Math.round(best.blackRatio * 100)}%) vs ${second.option} (${Math.round(second.blackRatio * 100)}%) kurang dari 8%.`;
    }

    answersByNumber[qNum] = selectedOption;
    if (needsReview && reviewReason) {
      needsReviewByNumber[qNum] = reviewReason;
    }

    details.push({
      questionNumber: qNum,
      selectedOption,
      needsReview,
      reviewReason,
      confidence,
      maxRatio: best.blackRatio,
      secondRatio: second.blackRatio,
      optionRatios,
    });
  }

  const flaggedCount = Object.keys(needsReviewByNumber).length;
  return {
    success: true,
    cornersDetected: true,
    totalQuestions: safeTotal,
    optionsCount: safeOpts,
    answersByNumber,
    needsReviewByNumber,
    details,
    diagnosticsNote: `OMR Presisi Piksel (${w}×${h}px): ${safeTotal} soal PG dipetakan · ${flaggedCount} nomor ditandai Perlu Cek.`,
  };
}
