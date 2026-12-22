// Studio Kita — coalescing render untuk event snapshot backend.
//
// `manager-state-changed` bisa datang beruntun saat streaming/generate.
// Render penuh shell + Studio (50 kartu style, 13 kartu font, 8 kartu
// storytelling, galeri) pada setiap event membuang CPU/RAM WebView manager.
// Helper ini menjalankan render pertama segera, lalu menggabungkan event
// berikutnya dalam jendela interval menjadi satu render trailing.
// Perubahan kritis (pindah akun, approval baru, status login berubah)
// tetap bisa meminta render segera lewat request(true).

export interface CoalescedRenderer {
  request: (immediate?: boolean) => void;
  /** Catat render yang terjadi di luar coalescer (klik user, dsb.). */
  markRun: () => void;
  cancel: () => void;
  pending: () => boolean;
}

export function createCoalescedRenderer(
  render: () => void,
  intervalMs: number,
  now: () => number = () => Date.now(),
  setTimer: (fn: () => void, ms: number) => ReturnType<typeof setTimeout> = (
    fn,
    ms
  ) => setTimeout(fn, ms),
  clearTimer: (id: ReturnType<typeof setTimeout>) => void = (id) =>
    clearTimeout(id)
): CoalescedRenderer {
  let lastRunAt = Number.NEGATIVE_INFINITY;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const run = () => {
    if (timer !== null) {
      clearTimer(timer);
      timer = null;
    }
    lastRunAt = now();
    render();
  };

  return {
    request(immediate = false) {
      const elapsed = now() - lastRunAt;
      if (immediate || elapsed >= intervalMs) {
        run();
        return;
      }
      if (timer === null) {
        timer = setTimer(run, intervalMs - elapsed);
      }
    },
    markRun() {
      lastRunAt = now();
    },
    cancel() {
      if (timer !== null) {
        clearTimer(timer);
        timer = null;
      }
    },
    pending() {
      return timer !== null;
    },
  };
}
