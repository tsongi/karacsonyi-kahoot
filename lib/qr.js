'use strict';

/**
 * Pure-JS ISO/IEC 18004 QR Code encoder (Byte mode, EC levels L & M, Versions 1–6).
 * Zero external dependencies — outputs a crisp inline SVG with quiet zone.
 */

// GF(256) tables using primitive polynomial x^8 + x^4 + x^3 + x^2 + 1 (0x11d)
const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);

(function initGaloisField() {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) {
    GF_EXP[i] = GF_EXP[i - 255];
  }
})();

function gfMul(a, b) {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function polyMul(p, q) {
  const res = new Uint8Array(p.length + q.length - 1);
  for (let i = 0; i < p.length; i++) {
    for (let j = 0; j < q.length; j++) {
      res[i + j] ^= gfMul(p[i], q[j]);
    }
  }
  return res;
}

function rsGeneratorPoly(degree) {
  let poly = new Uint8Array([1]);
  for (let i = 0; i < degree; i++) {
    poly = polyMul(poly, new Uint8Array([1, GF_EXP[i]]));
  }
  return poly;
}

function rsComputeEc(data, ecCount) {
  const gen = rsGeneratorPoly(ecCount);
  const msg = new Uint8Array(data.length + ecCount);
  msg.set(data);
  for (let i = 0; i < data.length; i++) {
    const factor = msg[i];
    if (factor !== 0) {
      for (let j = 0; j < gen.length; j++) {
        msg[i + j] ^= gfMul(gen[j], factor);
      }
    }
  }
  return msg.slice(data.length);
}

// ISO/IEC 18004 specs for Versions 1–6 (EC levels L and M)
// blocks: array of { data: dataCodewordsPerBlock, ec: ecCodewordsPerBlock }
const VERSION_SPECS = {
  1: {
    size: 21,
    align: [],
    L: { totalData: 19, blocks: [{ count: 1, data: 19, ec: 7 }] },
    M: { totalData: 16, blocks: [{ count: 1, data: 16, ec: 10 }] }
  },
  2: {
    size: 25,
    align: [6, 18],
    L: { totalData: 34, blocks: [{ count: 1, data: 34, ec: 10 }] },
    M: { totalData: 28, blocks: [{ count: 1, data: 28, ec: 16 }] }
  },
  3: {
    size: 29,
    align: [6, 22],
    L: { totalData: 55, blocks: [{ count: 1, data: 55, ec: 15 }] },
    M: { totalData: 44, blocks: [{ count: 1, data: 44, ec: 26 }] }
  },
  4: {
    size: 33,
    align: [6, 26],
    L: { totalData: 80, blocks: [{ count: 1, data: 80, ec: 20 }] },
    M: { totalData: 64, blocks: [{ count: 2, data: 32, ec: 18 }] }
  },
  5: {
    size: 37,
    align: [6, 30],
    L: { totalData: 108, blocks: [{ count: 1, data: 108, ec: 26 }] },
    M: { totalData: 86, blocks: [{ count: 2, data: 43, ec: 24 }] }
  },
  6: {
    size: 41,
    align: [6, 34],
    L: { totalData: 136, blocks: [{ count: 2, data: 68, ec: 18 }] },
    M: { totalData: 108, blocks: [{ count: 4, data: 27, ec: 16 }] }
  }
};

// Format info EC level indicator bits: L = 01, M = 00
const EC_FORMAT_BITS = { L: 0b01, M: 0b00 };

function chooseVersion(byteLen, ecLevel) {
  const levelsToTry = ecLevel === 'L' ? ['L'] : ['M', 'L'];
  for (const level of levelsToTry) {
    for (let v = 1; v <= 6; v++) {
      // Byte mode overhead: 4-bit mode + 8-bit char count (versions 1–9) = 12 bits + 4-bit terminator handled via padding
      const maxBytes = Math.floor((VERSION_SPECS[v][level].totalData * 8 - 12) / 8);
      if (byteLen <= maxBytes) {
        return { version: v, ecLevel: level };
      }
    }
  }
  throw new Error(`QR payload too long (${byteLen} bytes); max supported is 134 bytes (V6-L).`);
}

function encodeDataCodewords(bytes, totalData) {
  const bits = [];
  const pushBits = (val, len) => {
    for (let i = len - 1; i >= 0; i--) {
      bits.push((val >>> i) & 1);
    }
  };

  // Mode indicator: Byte mode = 0100
  pushBits(0b0100, 4);
  // Character count indicator (8 bits for Versions 1–9)
  pushBits(bytes.length, 8);
  // Data bytes
  for (let i = 0; i < bytes.length; i++) {
    pushBits(bytes[i], 8);
  }
  // Terminator (up to 4 zero bits)
  const totalBits = totalData * 8;
  const termLen = Math.min(4, totalBits - bits.length);
  pushBits(0, termLen);
  // Pad to byte boundary
  while (bits.length % 8 !== 0) bits.push(0);

  // Convert bits to bytes
  const codewords = new Uint8Array(totalData);
  const dataByteCount = bits.length / 8;
  for (let i = 0; i < dataByteCount; i++) {
    let b = 0;
    for (let j = 0; j < 8; j++) {
      b = (b << 1) | bits[i * 8 + j];
    }
    codewords[i] = b;
  }

  // Pad codewords alternating 0xEC, 0x11
  const padBytes = [0xec, 0x11];
  for (let i = dataByteCount; i < totalData; i++) {
    codewords[i] = padBytes[(i - dataByteCount) % 2];
  }
  return codewords;
}

function interleaveCodewords(dataCodewords, spec) {
  const dataBlocks = [];
  const ecBlocks = [];
  let offset = 0;

  for (const grp of spec.blocks) {
    for (let i = 0; i < grp.count; i++) {
      const blk = dataCodewords.slice(offset, offset + grp.data);
      offset += grp.data;
      dataBlocks.push(blk);
      ecBlocks.push(rsComputeEc(blk, grp.ec));
    }
  }

  const maxDataLen = Math.max(...dataBlocks.map(b => b.length));
  const maxEcLen = Math.max(...ecBlocks.map(b => b.length));
  const result = [];

  for (let i = 0; i < maxDataLen; i++) {
    for (const blk of dataBlocks) {
      if (i < blk.length) result.push(blk[i]);
    }
  }
  for (let i = 0; i < maxEcLen; i++) {
    for (const blk of ecBlocks) {
      if (i < blk.length) result.push(blk[i]);
    }
  }
  return new Uint8Array(result);
}

function createMatrix(size) {
  const modules = Array.from({ length: size }, () => new Uint8Array(size));
  const isFunc = Array.from({ length: size }, () => new Uint8Array(size));
  return { size, modules, isFunc };
}

function setFunc(matrix, r, c, dark) {
  if (r < 0 || r >= matrix.size || c < 0 || c >= matrix.size) return;
  matrix.modules[r][c] = dark ? 1 : 0;
  matrix.isFunc[r][c] = 1;
}

function placeFinderPattern(matrix, top, left) {
  for (let dr = -1; dr <= 7; dr++) {
    for (let dc = -1; dc <= 7; dc++) {
      const r = top + dr;
      const c = left + dc;
      if (r < 0 || r >= matrix.size || c < 0 || c >= matrix.size) continue;
      const inOuter = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
      const onBorder = dr === 0 || dr === 6 || dc === 0 || dc === 6;
      const inCenter = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
      setFunc(matrix, r, c, inOuter && (onBorder || inCenter));
    }
  }
}

function placeAlignmentPattern(matrix, cr, cc) {
  for (let dr = -2; dr <= 2; dr++) {
    for (let dc = -2; dc <= 2; dc++) {
      const dist = Math.max(Math.abs(dr), Math.abs(dc));
      setFunc(matrix, cr + dr, cc + dc, dist === 2 || dist === 0);
    }
  }
}

function placeFunctionPatterns(matrix, version) {
  const { size } = matrix;
  const spec = VERSION_SPECS[version];

  // Three finder patterns with white separators
  placeFinderPattern(matrix, 0, 0);
  placeFinderPattern(matrix, 0, size - 7);
  placeFinderPattern(matrix, size - 7, 0);

  // Timing patterns
  for (let i = 8; i < size - 8; i++) {
    const dark = i % 2 === 0;
    if (!matrix.isFunc[6][i]) setFunc(matrix, 6, i, dark);
    if (!matrix.isFunc[i][6]) setFunc(matrix, i, 6, dark);
  }

  // Alignment patterns (Versions 2–6 have 1 non-overlapping pattern at [align[1], align[1]])
  if (spec.align.length >= 2) {
    for (const r of spec.align) {
      for (const c of spec.align) {
        if (matrix.isFunc[r][c]) continue;
        placeAlignmentPattern(matrix, r, c);
      }
    }
  }

  // Reserve format info areas (populated later once mask is chosen)
  for (let i = 0; i <= 8; i++) {
    if (!matrix.isFunc[8][i]) setFunc(matrix, 8, i, false);
    if (!matrix.isFunc[i][8]) setFunc(matrix, i, 8, false);
  }
  for (let i = size - 8; i < size; i++) {
    if (!matrix.isFunc[8][i]) setFunc(matrix, 8, i, false);
  }
  for (let i = size - 7; i < size; i++) {
    if (!matrix.isFunc[i][8]) setFunc(matrix, i, 8, false);
  }

  // Fixed dark module
  setFunc(matrix, size - 8, 8, true);
}

function placeDataBits(matrix, codewords) {
  const { size, modules, isFunc } = matrix;
  let bitIdx = 0;
  const totalBits = codewords.length * 8;
  let upward = true;

  for (let rightCol = size - 1; rightCol >= 1; rightCol -= 2) {
    // Skip vertical timing pattern column 6
    if (rightCol === 6) rightCol = 5;

    for (let step = 0; step < size; step++) {
      const r = upward ? size - 1 - step : step;
      for (let offset = 0; offset < 2; offset++) {
        const c = rightCol - offset;
        if (isFunc[r][c]) continue;
        let bit = 0;
        if (bitIdx < totalBits) {
          const byte = codewords[bitIdx >>> 3];
          bit = (byte >>> (7 - (bitIdx & 7))) & 1;
          bitIdx++;
        }
        modules[r][c] = bit;
      }
    }
    upward = !upward;
  }
}

function maskCondition(mask, r, c) {
  switch (mask) {
    case 0: return (r + c) % 2 === 0;
    case 1: return r % 2 === 0;
    case 2: return c % 3 === 0;
    case 3: return (r + c) % 3 === 0;
    case 4: return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
    case 5: return ((r * c) % 2) + ((r * c) % 3) === 0;
    case 6: return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
    case 7: return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
    default: return false;
  }
}

function computeFormatBits(ecLevel, mask) {
  const data = (EC_FORMAT_BITS[ecLevel] << 3) | mask;
  let rem = data << 10;
  const poly = 0x537;
  for (let i = 14; i >= 10; i--) {
    if ((rem >>> i) & 1) {
      rem ^= poly << (i - 10);
    }
  }
  return ((data << 10) | rem) ^ 0x5412;
}

function placeFormatBits(matrix, ecLevel, mask) {
  const { size, modules } = matrix;
  const format = computeFormatBits(ecLevel, mask);
  const bit = i => (format >>> i) & 1;

  // Copy 1: around top-left finder
  modules[8][0] = bit(14);
  modules[8][1] = bit(13);
  modules[8][2] = bit(12);
  modules[8][3] = bit(11);
  modules[8][4] = bit(10);
  modules[8][5] = bit(9);
  modules[8][7] = bit(8);
  modules[8][8] = bit(7);
  modules[7][8] = bit(6);
  modules[5][8] = bit(5);
  modules[4][8] = bit(4);
  modules[3][8] = bit(3);
  modules[2][8] = bit(2);
  modules[1][8] = bit(1);
  modules[0][8] = bit(0);

  // Copy 2: bottom-left vertical & top-right horizontal
  modules[size - 1][8] = bit(14);
  modules[size - 2][8] = bit(13);
  modules[size - 3][8] = bit(12);
  modules[size - 4][8] = bit(11);
  modules[size - 5][8] = bit(10);
  modules[size - 6][8] = bit(9);
  modules[size - 7][8] = bit(8);

  modules[8][size - 8] = bit(7);
  modules[8][size - 7] = bit(6);
  modules[8][size - 6] = bit(5);
  modules[8][size - 5] = bit(4);
  modules[8][size - 4] = bit(3);
  modules[8][size - 3] = bit(2);
  modules[8][size - 2] = bit(1);
  modules[8][size - 1] = bit(0);
}

function applyMask(baseMatrix, mask, ecLevel) {
  const { size } = baseMatrix;
  const modules = baseMatrix.modules.map((row, r) => {
    const copy = new Uint8Array(row);
    for (let c = 0; c < size; c++) {
      if (!baseMatrix.isFunc[r][c] && maskCondition(mask, r, c)) {
        copy[c] ^= 1;
      }
    }
    return copy;
  });
  const masked = { size, modules, isFunc: baseMatrix.isFunc };
  placeFormatBits(masked, ecLevel, mask);
  return masked;
}

function penaltyLine(line) {
  let score = 0;
  let runColor = line[0];
  let runLen = 1;
  for (let i = 1; i < line.length; i++) {
    if (line[i] === runColor) {
      runLen++;
    } else {
      if (runLen >= 5) score += 3 + (runLen - 5);
      runColor = line[i];
      runLen = 1;
    }
  }
  if (runLen >= 5) score += 3 + (runLen - 5);

  // Rule 3: finder-like 1:1:3:1:1 pattern bordered by 4 light modules
  const n = line.length;
  for (let i = 0; i <= n - 11; i++) {
    // 10111010000
    if (
      line[i] === 1 && line[i + 1] === 0 && line[i + 2] === 1 && line[i + 3] === 1 &&
      line[i + 4] === 1 && line[i + 5] === 0 && line[i + 6] === 1 &&
      line[i + 7] === 0 && line[i + 8] === 0 && line[i + 9] === 0 && line[i + 10] === 0
    ) {
      score += 40;
    }
    // 00001011101
    if (
      line[i] === 0 && line[i + 1] === 0 && line[i + 2] === 0 && line[i + 3] === 0 &&
      line[i + 4] === 1 && line[i + 5] === 0 && line[i + 6] === 1 &&
      line[i + 7] === 1 && line[i + 8] === 1 && line[i + 9] === 0 && line[i + 10] === 1
    ) {
      score += 40;
    }
  }
  return score;
}

function computePenalty(matrix) {
  const { size, modules } = matrix;
  let penalty = 0;

  // Rules 1 & 3 on rows
  for (let r = 0; r < size; r++) {
    penalty += penaltyLine(modules[r]);
  }
  // Rules 1 & 3 on columns
  const col = new Uint8Array(size);
  for (let c = 0; c < size; c++) {
    for (let r = 0; r < size; r++) col[r] = modules[r][c];
    penalty += penaltyLine(col);
  }

  // Rule 2: 2×2 blocks of same color
  for (let r = 0; r < size - 1; r++) {
    for (let c = 0; c < size - 1; c++) {
      const v = modules[r][c];
      if (v === modules[r][c + 1] && v === modules[r + 1][c] && v === modules[r + 1][c + 1]) {
        penalty += 3;
      }
    }
  }

  // Rule 4: dark module ratio deviation from 50%
  let darkCount = 0;
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (modules[r][c]) darkCount++;
    }
  }
  const pct = (darkCount * 100) / (size * size);
  const prev5 = Math.floor(pct / 5) * 5;
  const next5 = Math.ceil(pct / 5) * 5;
  penalty += Math.min(Math.abs(prev5 - 50), Math.abs(next5 - 50)) * 2;

  return penalty;
}

function encodeQrMatrix(text, ecLevel = 'M') {
  const bytes = Buffer.from(String(text), 'utf8');
  const chosen = chooseVersion(bytes.length, ecLevel === 'L' ? 'L' : 'M');
  const version = chosen.version;
  const level = chosen.ecLevel;
  const spec = VERSION_SPECS[version];
  const levelSpec = spec[level];

  const dataCw = encodeDataCodewords(bytes, levelSpec.totalData);
  const fullCw = interleaveCodewords(dataCw, levelSpec);

  const base = createMatrix(spec.size);
  placeFunctionPatterns(base, version);
  placeDataBits(base, fullCw);

  let bestMatrix = null;
  let bestPenalty = Infinity;
  for (let mask = 0; mask < 8; mask++) {
    const candidate = applyMask(base, mask, level);
    const score = computePenalty(candidate);
    if (score < bestPenalty) {
      bestPenalty = score;
      bestMatrix = candidate;
    }
  }
  return bestMatrix;
}

function generateQrSvg(text, options = {}) {
  const ecLevel = options.ecLevel || 'M';
  const margin = Number.isInteger(options.margin) && options.margin >= 0 ? options.margin : 4;
  const sizePx = options.size || 240;
  const fg = options.fg || '#0b2e26';
  const bg = options.bg || '#ffffff';

  const matrix = encodeQrMatrix(text, ecLevel);
  const total = matrix.size + margin * 2;

  // Compact SVG path merging horizontal runs for fast rendering and tiny payload
  let d = '';
  for (let r = 0; r < matrix.size; r++) {
    let c = 0;
    while (c < matrix.size) {
      if (matrix.modules[r][c]) {
        const start = c;
        while (c < matrix.size && matrix.modules[r][c]) c++;
        d += `M${start + margin},${r + margin}h${c - start}v1h-${c - start}z`;
      } else {
        c++;
      }
    }
  }

  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" ` +
    `width="${sizePx}" height="${sizePx}" shape-rendering="crispEdges" role="img" aria-label="QR-kód">` +
    `<rect width="${total}" height="${total}" fill="${bg}"/>` +
    `<path d="${d}" fill="${fg}"/>` +
    `</svg>`
  );
}

module.exports = { generateQrSvg, encodeQrMatrix };
