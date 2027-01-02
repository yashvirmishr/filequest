//! Part of the deterministic world generator (split from `world.rs`).

/// FNV-1a 64-bit hash.
pub fn fnv1a(input: &str) -> u64 {
    let mut hash: u64 = 0xcbf29ce484222325;
    for byte in input.as_bytes() {
        hash ^= *byte as u64;
        hash = hash.wrapping_mul(0x100000001b3);
    }
    hash
}

/// Tiny deterministic splitmix64 PRNG.
pub struct Rng {
    pub(crate) state: u64,
}

impl Rng {
    pub fn new(seed: u64) -> Self {
        Rng {
            state: seed.wrapping_add(0x9e3779b97f4a7c15),
        }
    }

    pub fn next_u64(&mut self) -> u64 {
        self.state = self.state.wrapping_add(0x9e3779b97f4a7c15);
        let mut z = self.state;
        z = (z ^ (z >> 30)).wrapping_mul(0xbf58476d1ce4e5b9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94d049bb133111eb);
        z ^ (z >> 31)
    }

    /// Uniform-ish integer in [0, n). Returns 0 when n == 0.
    pub fn below(&mut self, n: u32) -> u32 {
        if n == 0 {
            0
        } else {
            (self.next_u64() % n as u64) as u32
        }
    }

    /// Uniform-ish integer in [lo, hi] inclusive.
    pub fn range(&mut self, lo: i32, hi: i32) -> i32 {
        if hi <= lo {
            lo
        } else {
            lo + self.below((hi - lo + 1) as u32) as i32
        }
    }

    pub fn chance(&mut self, percent: u32) -> bool {
        self.below(100) < percent
    }
}

/// Deterministic variation on a map seed for a sub-map.
pub fn derive_seed(base: u64, salt: &str) -> u64 {
    base ^ fnv1a(salt).wrapping_mul(0x9e3779b97f4a7c15)
}

/// Raw deterministic hash in the 0..1 range for one lattice point.
pub(crate) fn hash_unit(seed: u64, tag: &str, x: i32, y: i32) -> f32 {
    (fnv1a(&format!("{}:{}:{}:{}", tag, seed, x, y)) % 10_000) as f32 / 10_000.0
}

/// Smooth value noise on a coarse lattice. Adjacent tiles sample nearby
/// values so its output forms soft, coherent blobs instead of random speckle.
pub(crate) fn value_noise(seed: u64, tag: &str, x: i32, y: i32, scale: f32) -> f32 {
    let fx = x as f32 / scale;
    let fy = y as f32 / scale;
    let x0 = fx.floor() as i32;
    let y0 = fy.floor() as i32;
    let tx = fx - x0 as f32;
    let ty = fy - y0 as f32;
    // Smoothstep weights.
    let sx = tx * tx * (3.0 - 2.0 * tx);
    let sy = ty * ty * (3.0 - 2.0 * ty);
    let a = hash_unit(seed, tag, x0, y0);
    let b = hash_unit(seed, tag, x0 + 1, y0);
    let c = hash_unit(seed, tag, x0, y0 + 1);
    let d = hash_unit(seed, tag, x0 + 1, y0 + 1);
    let top = a + (b - a) * sx;
    let bottom = c + (d - c) * sx;
    top + (bottom - top) * sy
}
