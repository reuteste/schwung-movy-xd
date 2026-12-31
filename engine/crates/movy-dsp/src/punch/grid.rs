//! The beat grid in frames, and a line of it to wait for.

/// A tempo change moves the next line; the last bit of an external clock's
/// step (it counts whole ticks) must not. Frames: 8 ms.
const TOLERANCE: f64 = 0.008 * 44_100.0;

#[derive(Debug, Clone, Copy)]
pub struct Grid {
    /// The ring's frame this block starts at, and the beat it is on (None:
    /// the transport is stopped).
    pub at: f64,
    pub beat: Option<f64>,
    /// Frames per beat.
    pub spb: f64,
}

impl Grid {
    /// The line at or before frame `a`.
    pub fn line_before(&self, a: f64, step: f64) -> Option<f64> {
        let beat = self.beat? + (a - self.at) / self.spb;
        let line = (beat / step + 1e-6).floor() * step;
        Some(a + (line - beat) * self.spb)
    }

    /// Where a line expected at `want` really is.
    fn settle(&self, want: f64, step: f64) -> f64 {
        let half = step * self.spb / 2.0;
        match self.line_before(want + half, step) {
            Some(line) if (line - want).abs() > TOLERANCE => line,
            _ => want,
        }
    }
}

/// Lines `step` beats apart: `line` is the one passed, `next` the one ahead.
pub struct Pulse {
    pub line: f64,
    pub next: f64,
    step: f64,
}

impl Pulse {
    /// On the grid, or from this block on while the transport is stopped.
    pub fn new(step: f64, grid: &Grid) -> Self {
        Self::from(grid.line_before(grid.at, step).unwrap_or(grid.at), step, grid)
    }

    pub fn from(line: f64, step: f64, grid: &Grid) -> Self {
        Self { line, next: line + step * grid.spb, step }
    }

    /// Whether frame `a` reached the next line; the one after is then ahead.
    #[inline]
    pub fn crossed(&mut self, a: f64, grid: &Grid) -> bool {
        if a < self.next {
            return false;
        }
        self.line = self.next;
        self.next = grid.settle(self.line + self.step * grid.spb, self.step);
        true
    }

    /// Another step from the line just passed.
    pub fn set_step(&mut self, step: f64, grid: &Grid) {
        self.step = step;
        self.next = match grid.line_before(self.line + 1.0, step) {
            Some(line) => line + step * grid.spb,
            None => self.line + step * grid.spb,
        };
    }

    /// 0..1 through the step at frame `a`.
    #[inline]
    pub fn phase(&self, a: f64) -> f64 {
        (a - self.line) / (self.next - self.line)
    }
}
