// Rubik's Cube solver v3 for make.fun bounty rubiks-cube-solver-01-run-20261129.
// Kociemba two-phase (kit's MIT cubejs 1.3.2 baseline, see NOTICE) run SIX times per cube
// under cube-group automorphisms, keeping the shortest solution:
//   forward 10M, inverse 15M, rotF 10M, rotR 10M, inverse-of-rotF 15M, inverse-of-rotR 15M
// (75M nodes/cube, ~36 s per 10-cube run local). A rotation is a slot permutation PLUS a
// recolouring; centres are forced back to face letters. Every candidate is verified by
// replay before writing; fallback is a plain forward solve. Deterministic: node-counted
// budgets only, no clock, no randomness. v2 (4 views, 45M) scored practice 7168.171.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
const FACES = 'URFDLB';
const moveName = (m) => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];

// ---------------------------------------------------------------- cube model
const f = (face, n) => 9 * FACES.indexOf(face) + n - 1;
const CORNER_FACELET = [
  [f('U', 9), f('R', 1), f('F', 3)], [f('U', 7), f('F', 1), f('L', 3)],
  [f('U', 1), f('L', 1), f('B', 3)], [f('U', 3), f('B', 1), f('R', 3)],
  [f('D', 3), f('F', 9), f('R', 7)], [f('D', 1), f('L', 9), f('F', 7)],
  [f('D', 7), f('B', 9), f('L', 7)], [f('D', 9), f('R', 9), f('B', 7)],
];
const EDGE_FACELET = [
  [f('U', 6), f('R', 2)], [f('U', 8), f('F', 2)], [f('U', 4), f('L', 2)], [f('U', 2), f('B', 2)],
  [f('D', 6), f('R', 8)], [f('D', 2), f('F', 8)], [f('D', 4), f('L', 8)], [f('D', 8), f('B', 8)],
  [f('F', 6), f('R', 4)], [f('F', 4), f('L', 6)], [f('B', 6), f('L', 4)], [f('B', 4), f('R', 6)],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];
// The six face turns as cubie permutations / orientation changes (cubejs Cube.moves).
const BASIC = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] },
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] },
];
class Cube {
  constructor(o) {
    this.cp = o ? o.cp.slice() : [0, 1, 2, 3, 4, 5, 6, 7];
    this.co = o ? o.co.slice() : [0, 0, 0, 0, 0, 0, 0, 0];
    this.ep = o ? o.ep.slice() : [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
    this.eo = o ? o.eo.slice() : [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  }
  clone() { return new Cube(this); }
  cornerMultiply(m) {
    const cp = new Array(8), co = new Array(8);
    for (let to = 0; to < 8; to++) { const from = m.cp[to]; cp[to] = this.cp[from]; co[to] = (this.co[from] + m.co[to]) % 3; }
    this.cp = cp; this.co = co; return this;
  }
  edgeMultiply(m) {
    const ep = new Array(12), eo = new Array(12);
    for (let to = 0; to < 12; to++) { const from = m.ep[to]; ep[to] = this.ep[from]; eo[to] = (this.eo[from] + m.eo[to]) % 2; }
    this.ep = ep; this.eo = eo; return this;
  }
  turn(m) {
    const face = BASIC[(m / 3) | 0];
    for (let k = 0; k <= m % 3; k++) this.cornerMultiply(face).edgeMultiply(face);
    return this;
  }
  apply(moves) { for (const m of moves) this.turn(m); return this; }
  isSolved() {
    for (let i = 0; i < 8; i++) if (this.cp[i] !== i || this.co[i] !== 0) return false;
    for (let i = 0; i < 12; i++) if (this.ep[i] !== i || this.eo[i] !== 0) return false;
    return true;
  }
  toFacelets() {
    const out = new Array(54);
    for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
    for (let i = 0; i < 8; i++) for (let n = 0; n < 3; n++) out[CORNER_FACELET[i][(n + this.co[i]) % 3]] = CORNER_COLOR[this.cp[i]][n];
    for (let i = 0; i < 12; i++) for (let n = 0; n < 2; n++) out[EDGE_FACELET[i][(n + this.eo[i]) % 2]] = EDGE_COLOR[this.ep[i]][n];
    return out.join('');
  }
  static fromFacelets(s) {
    if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
    for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
    const c = new Cube();
    const seenC = new Set();
    for (let i = 0; i < 8; i++) {
      let ori = 0;
      while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
      if (ori === 3) return null;
      const col1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
      const col2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
      const j = CORNER_COLOR.findIndex((cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === col1 && cc[2] === col2);
      if (j < 0 || seenC.has(j)) return null;
      seenC.add(j); c.cp[i] = j; c.co[i] = ori;
    }
    const seenE = new Set();
    for (let i = 0; i < 12; i++) {
      const a = s[EDGE_FACELET[i][0]], b = s[EDGE_FACELET[i][1]];
      let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
      let o = 0;
      if (j < 0) { j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a); o = 1; }
      if (j < 0 || seenE.has(j)) return null;
      seenE.add(j); c.ep[i] = j; c.eo[i] = o;
    }
    if (c.toFacelets() !== s) return null;
    return c;
  }
}

// ---------------------------------------------------------------- two-phase solver
const Cnk = (n, k) => {
  if (n < k) return 0;
  if (k > n / 2) k = n - k;
  let s = 1;
  for (let i = n, j = 1; i !== n - k; i--, j++) { s *= i; s /= j; }
  return s;
};
const factorial = (n) => { let r = 1; for (let i = 2; i <= n; i++) r *= i; return r; };
const rotateLeft = (a, l, r) => { const t = a[l]; for (let i = l; i < r; i++) a[i] = a[i + 1]; a[r] = t; };
const rotateRight = (a, l, r) => { const t = a[r]; for (let i = r; i > l; i--) a[i] = a[i - 1]; a[l] = t; };
function permutationIndex(corners, start, end, fromEnd = false) {
  const maxOur = end - start, maxB = factorial(maxOur + 1), maxAll = corners ? 7 : 11;
  const name = corners ? 'cp' : 'ep';
  const our = new Array(maxOur + 1).fill(0);
  return {
    set(cube, index) {
      for (let i = 0; i <= maxOur; i++) our[i] = i + start;
      let b = index % maxB, a = (index / maxB) | 0;
      const perm = cube[name];
      for (let i = 0; i <= maxAll; i++) perm[i] = -1;
      for (let j = 1; j <= maxOur; j++) {
        let k = b % (j + 1); b = (b / (j + 1)) | 0;
        while (k > 0) { rotateRight(our, 0, j); k--; }
      }
      let x = maxOur;
      if (fromEnd) {
        for (let j = 0; j <= maxAll; j++) { const c = Cnk(maxAll - j, x + 1); if (a - c >= 0) { perm[j] = our[maxOur - x]; a -= c; x--; } }
      } else {
        for (let j = maxAll; j >= 0; j--) { const c = Cnk(j, x + 1); if (a - c >= 0) { perm[j] = our[x]; a -= c; x--; } }
      }
      return cube;
    },
    get(cube) {
      const perm = cube[name];
      for (let i = 0; i <= maxOur; i++) our[i] = -1;
      let a = 0, b = 0, x = 0;
      if (fromEnd) {
        for (let j = maxAll; j >= 0; j--) if (start <= perm[j] && perm[j] <= end) { a += Cnk(maxAll - j, x + 1); our[maxOur - x] = perm[j]; x++; }
      } else {
        for (let j = 0; j <= maxAll; j++) if (start <= perm[j] && perm[j] <= end) { a += Cnk(j, x + 1); our[x] = perm[j]; x++; }
      }
      for (let j = maxOur; j >= 0; j--) {
        let k = 0;
        while (our[j] !== start + j) { rotateLeft(our, 0, j); k++; }
        b = (j + 1) * b + k;
      }
      return a * maxB + b;
    },
  };
}
const COORD = {
  twist: {
    set(cube, twist) {
      let parity = 0;
      for (let i = 6; i >= 0; i--) { const ori = twist % 3; twist = (twist / 3) | 0; cube.co[i] = ori; parity += ori; }
      cube.co[7] = (3 - (parity % 3)) % 3; return cube;
    },
    get(cube) { let v = 0; for (let i = 0; i <= 6; i++) v = 3 * v + cube.co[i]; return v; },
  },
  flip: {
    set(cube, flip) {
      let parity = 0;
      for (let i = 10; i >= 0; i--) { const ori = flip % 2; flip = (flip / 2) | 0; cube.eo[i] = ori; parity += ori; }
      cube.eo[11] = (2 - (parity % 2)) % 2; return cube;
    },
    get(cube) { let v = 0; for (let i = 0; i <= 10; i++) v = 2 * v + cube.eo[i]; return v; },
  },
  URFtoDLF: permutationIndex(true, 0, 5),
  URtoUL: permutationIndex(false, 0, 2),
  UBtoDF: permutationIndex(false, 3, 5),
  URtoDF: permutationIndex(false, 0, 5),
  FRtoBR: permutationIndex(false, 8, 11, true),
};
const cornerParity = (cube) => {
  let s = 0;
  for (let i = 7; i >= 1; i--) for (let j = i - 1; j >= 0; j--) if (cube.cp[j] > cube.cp[i]) s++;
  return s % 2;
};
const N_TWIST = 2187, N_FLIP = 2048, N_FRtoBR = 11880, N_SLICE1 = 495, N_SLICE2 = 24;
const N_URFtoDLF = 20160, N_URtoDF = 20160, N_URtoUL = 1320, N_UBtoDF = 1320, N_PARITY = 2;
const PARITY_MOVE = [
  [1, 0, 1, 1, 0, 1, 1, 0, 1, 1, 0, 1, 1, 0, 1, 1, 0, 1],
  [0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0],
];
const MOVES2 = [0, 1, 2, 4, 7, 9, 10, 11, 13, 16];
const IN_MOVES2 = new Uint8Array(18);
for (const m of MOVES2) IN_MOVES2[m] = 1;
const NEXT1 = Array.from({ length: 7 }, (_, last) => {
  const out = [];
  for (let face = 0; face < 6; face++) if (last === 6 || (face !== last && face !== last - 3)) for (let p = 0; p < 3; p++) out.push(face * 3 + p);
  return Int8Array.from(out);
});
const NEXT2 = Array.from({ length: 7 }, (_, last) => Int8Array.from(MOVES2.filter((m) => last === 6 || (((m / 3) | 0) !== last && ((m / 3) | 0) !== last - 3))));
const T = {};
function moveTable(corners, coord, size) {
  const table = new Int32Array(size * 18);
  const cube = new Cube();
  const apply = corners ? 'cornerMultiply' : 'edgeMultiply';
  for (let i = 0; i < size; i++) {
    COORD[coord].set(cube, i);
    for (let j = 0; j < 6; j++) {
      for (let k = 0; k < 3; k++) { cube[apply](BASIC[j]); table[i * 18 + j * 3 + k] = COORD[coord].get(cube); }
      cube[apply](BASIC[j]);
    }
  }
  return table;
}
// ---------------------------------------------------------------- twist-flip table
// Raw (corner twist, edge flip) phase-1 pruning table: 2187 x 2048 = 4,478,976
// entries, Uint8Array (4.27 MiB), generated at startup by frontier BFS with two
// Int32Array frontier buffers — only discovered states are expanded (never the
// full-table-per-depth scan of pruningTable(), which is too slow at this size).
// Index: twist * N_FLIP + flip. Each entry is the exact distance of the
// (twist, flip) projection from solved, so max(old bounds, twistFlip) stays
// an admissible phase-1 bound.
function buildTwistFlip() {
  const N = N_TWIST * N_FLIP;
  const table = new Uint8Array(N).fill(255);
  table[0] = 0;
  let cur = new Int32Array(N), nxt = new Int32Array(N);
  cur[0] = 0;
  let curLen = 1, done = 1, depth = 0, transitions = 0;
  while (done < N) {
    if (curLen === 0) break; // unreachable states remain (must not happen)
    depth++;
    let nxtLen = 0;
    for (let k = 0; k < curLen; k++) {
      const idx = cur[k];
      const twist = (idx / N_FLIP) | 0, flip = idx % N_FLIP;
      const tb = twist * 18, fb = flip * 18;
      for (let m = 0; m < 18; m++) {
        transitions++;
        const j = T.twist[tb + m] * N_FLIP + T.flip[fb + m];
        if (table[j] === 255) { table[j] = depth; nxt[nxtLen++] = j; done++; }
      }
    }
    const tmp = cur; cur = nxt; nxt = tmp; curLen = nxtLen;
  }
  return { table, depth, transitions, done };
}
function pruningTable(size, moves, next) {
  const table = new Uint8Array(size).fill(255);
  table[0] = 0;
  let done = 1;
  for (let depth = 0; done < size; depth++) {
    for (let i = 0; i < size; i++) {
      if (table[i] !== depth) continue;
      for (const m of moves) { const j = next(i, m); if (table[j] === 255) { table[j] = depth + 1; done++; } }
    }
  }
  return table;
}
function initTables() {
  if (T.ready) return;
  T.twist = moveTable(true, 'twist', N_TWIST);
  T.flip = moveTable(false, 'flip', N_FLIP);
  T.FRtoBR = moveTable(false, 'FRtoBR', N_FRtoBR);
  T.URFtoDLF = moveTable(true, 'URFtoDLF', N_URFtoDLF);
  T.URtoDF = moveTable(false, 'URtoDF', N_URtoDF);
  T.URtoUL = moveTable(false, 'URtoUL', N_URtoUL);
  T.UBtoDF = moveTable(false, 'UBtoDF', N_UBtoDF);
  T.merge = new Int32Array(336 * 336);
  const a = new Cube(), b = new Cube();
  for (let x = 0; x < 336; x++) for (let y = 0; y < 336; y++) {
    COORD.URtoUL.set(a, x); COORD.UBtoDF.set(b, y);
    let v = 0;
    for (let i = 0; i < 8; i++) {
      if (a.ep[i] !== -1) { if (b.ep[i] !== -1) { v = -1; break; } b.ep[i] = a.ep[i]; }
    }
    T.merge[x * 336 + y] = v === -1 ? -1 : COORD.URtoDF.get(b);
  }
  const all = Array.from({ length: 18 }, (_, m) => m);
  T.sliceTwist = pruningTable(N_SLICE1 * N_TWIST, all, (i, m) => {
    const slice = i % N_SLICE1, twist = (i / N_SLICE1) | 0;
    return T.twist[twist * 18 + m] * N_SLICE1 + ((T.FRtoBR[slice * 24 * 18 + m] / 24) | 0);
  });
  T.sliceFlip = pruningTable(N_SLICE1 * N_FLIP, all, (i, m) => {
    const slice = i % N_SLICE1, flip = (i / N_SLICE1) | 0;
    return T.flip[flip * 18 + m] * N_SLICE1 + ((T.FRtoBR[slice * 24 * 18 + m] / 24) | 0);
  });
  T.twistFlip = buildTwistFlip().table;
  T.sliceURFtoDLFParity = pruningTable(N_SLICE2 * N_URFtoDLF * N_PARITY, MOVES2, (i, m) => {
    const parity = i % 2, slice = ((i / 2) | 0) % N_SLICE2, c = ((i / 2 / N_SLICE2) | 0);
    return (T.URFtoDLF[c * 18 + m] * N_SLICE2 + T.FRtoBR[slice * 18 + m]) * 2 + PARITY_MOVE[parity][m];
  });
  T.sliceURtoDFParity = pruningTable(N_SLICE2 * N_URtoDF * N_PARITY, MOVES2, (i, m) => {
    const parity = i % 2, slice = ((i / 2) | 0) % N_SLICE2, c = ((i / 2 / N_SLICE2) | 0);
    return (T.URtoDF[c * 18 + m] * N_SLICE2 + T.FRtoBR[slice * 18 + m]) * 2 + PARITY_MOVE[parity][m];
  });
  T.ready = true;
}
function solve(cube, { maxLength = 22, nodes = Infinity, first = false } = {}) {
  initTables();
  const flip0 = COORD.flip.get(cube), twist0 = COORD.twist.get(cube);
  const frtobr0 = COORD.FRtoBR.get(cube), slice0 = (frtobr0 / 24) | 0, parity0 = cornerParity(cube);
  const urftodlf0 = COORD.URFtoDLF.get(cube), urtoul0 = COORD.URtoUL.get(cube), ubtodf0 = COORD.UBtoDF.get(cube);
  const path = new Int8Array(64);
  let best = null, bestLen = maxLength + 1, spent = 0, stop = false;
  const dist1lo = (flip, twist, slice) => Math.max(T.sliceFlip[N_SLICE1 * flip + slice], T.sliceTwist[N_SLICE1 * twist + slice]);
  // Full phase-1 bound, twistFlip consulted LAZILY: the 4.27 MiB twistFlip table
  // is cache-cold on random access, so the lookup is skipped whenever the two
  // slice bounds already prune (max(a,b,c) > t iff a>t or b>t or c>t, so the
  // short-circuit computes exactly the same bound). This keeps solutions
  // byte-identical to the eager version while cutting most table accesses.
  const dist2 = (urtodf, urftodlf, frtobr, parity) =>
    Math.max(T.sliceURtoDFParity[(N_SLICE2 * urtodf + frtobr) * 2 + parity], T.sliceURFtoDLFParity[(N_SLICE2 * urftodlf + frtobr) * 2 + parity]);
  function phase2(depth, togo, urtodf, urftodlf, frtobr, parity, last) {
    if (++spent > nodes) { stop = true; return false; }
    if (togo === 0) return dist2(urtodf, urftodlf, frtobr, parity) === 0;
    if (dist2(urtodf, urftodlf, frtobr, parity) > togo) return false;
    const next = NEXT2[last];
    for (let k = 0; k < next.length; k++) {
      const m = next[k]; path[depth] = m;
      if (phase2(depth + 1, togo - 1, T.URtoDF[urtodf * 18 + m], T.URFtoDLF[urftodlf * 18 + m], T.FRtoBR[frtobr * 18 + m], PARITY_MOVE[parity][m], (m / 3) | 0)) return true;
      if (stop) return false;
    }
    return false;
  }
  function startPhase2(d1) {
    let urftodlf = urftodlf0, frtobr = frtobr0, parity = parity0, urtoul = urtoul0, ubtodf = ubtodf0;
    for (let i = 0; i < d1; i++) {
      const m = path[i];
      urftodlf = T.URFtoDLF[urftodlf * 18 + m]; frtobr = T.FRtoBR[frtobr * 18 + m];
      parity = PARITY_MOVE[parity][m]; urtoul = T.URtoUL[urtoul * 18 + m]; ubtodf = T.UBtoDF[ubtodf * 18 + m];
    }
    const urtodf = T.merge[urtoul * 336 + ubtodf];
    const last = d1 === 0 ? 6 : (path[d1 - 1] / 3) | 0;
    const d2min = dist2(urtodf, urftodlf, frtobr, parity);
    for (let d2 = d2min; d1 + d2 < bestLen; d2++) {
      if (phase2(d1, d2, urtodf, urftodlf, frtobr, parity, last)) {
        best = Array.from(path.subarray(0, d1 + d2)); bestLen = d1 + d2;
        if (first) stop = true;
        return;
      }
      if (stop) return;
    }
  }
  function phase1(depth, togo, flip, twist, slice, last) {
    if (++spent > nodes) { stop = true; return; }
    if (togo === 0) {
      if (dist1lo(flip, twist, slice) === 0 && T.twistFlip[twist * N_FLIP + flip] === 0 && (depth === 0 || !IN_MOVES2[path[depth - 1]])) startPhase2(depth);
      return;
    }
    if (dist1lo(flip, twist, slice) > togo) return;
    if (T.twistFlip[twist * N_FLIP + flip] > togo) return;
    const next = NEXT1[last];
    for (let k = 0; k < next.length; k++) {
      const m = next[k]; path[depth] = m;
      phase1(depth + 1, togo - 1, T.flip[flip * 18 + m], T.twist[twist * 18 + m], (T.FRtoBR[slice * 24 * 18 + m] / 24) | 0, (m / 3) | 0);
      if (stop) return;
    }
  }
  for (let d1 = 0; d1 < bestLen && !stop; d1++) phase1(0, d1, flip0, twist0, slice0, 6);
  return { moves: best, nodes: Math.min(spent, nodes) };
}

// ---------------------------------------------------------------- inverse + rotations
function invertCube(c) {
  const inv = new Cube();
  for (let i = 0; i < 8; i++) { inv.cp[c.cp[i]] = i; inv.co[c.cp[i]] = (3 - c.co[i]) % 3; }
  for (let i = 0; i < 12; i++) { inv.ep[c.ep[i]] = i; inv.eo[c.ep[i]] = c.eo[i]; }
  return inv;
}
const invertMoves = (moves) =>
  moves.slice().reverse().map((m) => {
    const f = (m / 3) | 0, p = m % 3;
    return f * 3 + (p === 0 ? 2 : p === 2 ? 0 : 1);
  });
function solveInverse(c, nodes, cap = 22) {
  const r = solve(invertCube(c), { maxLength: cap, nodes });
  return { moves: r.moves ? invertMoves(r.moves) : null, nodes: r.nodes };
}
// Facelet slot (faces U,R,F,D,L,B; r,c as seen from outside) -> [3D position, outward normal].
const SLOT_KEY = [];
{
  const facePos = [
    (r, c) => [[-1 + c, 1, -1 + r], [0, 1, 0]],
    (r, c) => [[1, 1 - r, 1 - c], [1, 0, 0]],
    (r, c) => [[-1 + c, 1 - r, 1], [0, 0, 1]],
    (r, c) => [[-1 + c, -1, 1 - r], [0, -1, 0]],
    (r, c) => [[-1, 1 - r, -1 + c], [-1, 0, 0]],
    (r, c) => [[1 - c, 1 - r, -1], [0, 0, -1]],
  ];
  for (let f = 0; f < 6; f++) for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) SLOT_KEY.push(facePos[f](r, c));
}
const KEY_TO_SLOT = new Map(SLOT_KEY.map(([p, n], s) => [`${p.join(',')}|${n.join(',')}`, s]));
function slotPerm(rot) {
  return SLOT_KEY.map(([p, n]) => KEY_TO_SLOT.get(`${rot(p).join(',')}|${rot(n).join(',')}`));
}
const PERM_F = slotPerm((p) => [p[1], -p[0], p[2]]); // about F axis, U->R->D->L->U
const PERM_R = slotPerm((p) => [p[0], -p[2], p[1]]); // about R axis, U->F->D->B->U
const RELABEL_F = { U: 'R', R: 'D', D: 'L', L: 'U', F: 'F', B: 'B' };
const RELABEL_R = { U: 'F', F: 'D', D: 'B', B: 'U', R: 'R', L: 'L' };
const UNLABEL_F = { R: 'U', D: 'R', L: 'D', U: 'L', F: 'F', B: 'B' };
const UNLABEL_R = { F: 'U', D: 'F', B: 'D', U: 'B', R: 'R', L: 'L' };
function rotatedCube(c, perm, relabel) {
  const facelets = [...c.toFacelets()];
  const rotated = new Array(54);
  for (let s = 0; s < 54; s++) rotated[perm[s]] = relabel[facelets[s]];
  for (let i = 0; i < 6; i++) rotated[9 * i + 4] = FACES[i];
  return Cube.fromFacelets(rotated.join(''));
}
function mapBack(moves, unlabel) {
  return moves.map((m) => FACES.indexOf(unlabel[FACES[(m / 3) | 0]]) * 3 + (m % 3));
}
function solveRotated(c, nodes, cap, perm, relabel, unlabel) {
  const rel = rotatedCube(c, perm, relabel);
  if (!rel) return { moves: null, nodes: 0 };
  const r = solve(rel, { maxLength: cap, nodes });
  return { moves: r.moves ? mapBack(r.moves, unlabel) : null, nodes: r.nodes };
}
function solveInvRotated(c, nodes, cap, perm, relabel, unlabel) {
  const rel = rotatedCube(c, perm, relabel);
  if (!rel) return { moves: null, nodes: 0 };
  const r = solve(invertCube(rel), { maxLength: cap, nodes });
  return { moves: r.moves ? mapBack(invertMoves(r.moves), unlabel) : null, nodes: r.nodes };
}

// ---------------------------------------------------------------- driver
// 75M nodes/cube total: 10M forward + 15M inverse + 10M rotF + 10M rotR + 15M invRotF + 15M invRotR.
// TOTAL_CAP 90M bounds the whole cube including the bounded fallback, which is
// a correctness reserve (never counted in ordinary score-search allocations).
// SHARED_INCUMBENT (A/B flag): when true, later views only search for solutions
// strictly shorter than the best already found (cap = best.length - 1).
const N_FWD = 10000000, N_INV = 15000000, N_ROTF = 10000000, N_ROTR = 10000000, N_INVROTF = 15000000, N_INVROTR = 15000000;
const TOTAL_CAP = 90000000;
const FB1_NODES = 6000000, FB2_NODES = 4000000;
const SHARED_INCUMBENT = false;
const solves = (cube, moves) => moves !== null && cube.clone().apply(moves).isSolved();

initTables();
for (const id of readdirSync(I).sort()) {
  const cube = Cube.fromFacelets(readFileSync(join(I, id, 'cube.txt'), 'utf8').trim());
  if (cube === null) throw new Error(`${id}/cube.txt names no cube`);
  let spent = 0, best = null;
  const cap = () => (SHARED_INCUMBENT && best !== null ? best.length - 1 : 22);
  // Every candidate is replay-verified before it can become the best.
  const consider = (moves) => {
    if (moves !== null && solves(cube, moves) && (best === null || moves.length < best.length)) best = moves;
  };
  const views = [
    (b) => solve(cube, { maxLength: cap(), nodes: b }),
    (b) => solveInverse(cube, b, cap()),
    (b) => solveRotated(cube, b, cap(), PERM_F, RELABEL_F, UNLABEL_F),
    (b) => solveRotated(cube, b, cap(), PERM_R, RELABEL_R, UNLABEL_R),
    (b) => solveInvRotated(cube, b, cap(), PERM_F, RELABEL_F, UNLABEL_F),
    (b) => solveInvRotated(cube, b, cap(), PERM_R, RELABEL_R, UNLABEL_R),
  ];
  const budgets = [N_FWD, N_INV, N_ROTF, N_ROTR, N_INVROTF, N_INVROTR];
  for (let i = 0; i < 6; i++) {
    const b = Math.min(budgets[i], TOTAL_CAP - spent);
    if (b <= 0) break;
    const r = views[i](b);
    spent += r.nodes;
    consider(r.moves);
  }
  let moves = best;
  if (moves === null) {
    const n1 = Math.min(FB1_NODES, TOTAL_CAP - spent);
    if (n1 > 0) {
      const r1 = solve(cube, { maxLength: 22, nodes: n1, first: true });
      spent += r1.nodes;
      if (solves(cube, r1.moves)) moves = r1.moves;
    }
    if (moves === null) {
      const n2 = Math.min(FB2_NODES, TOTAL_CAP - spent);
      if (n2 > 0) {
        const r2 = solve(cube, { maxLength: 24, nodes: n2, first: true });
        spent += r2.nodes;
        if (solves(cube, r2.moves)) moves = r2.moves;
      }
    }
  }
  mkdirSync(join(O, id), { recursive: true });
  // Write the file even with no verified solution: an empty solution means this
  // cube failed (0 points), it never aborts the run — a throw would zero all 10.
  writeFileSync(join(O, id, 'solution.txt'), moves !== null && solves(cube, moves) ? moves.map(moveName).join(' ') + '\n' : '\n');
}
