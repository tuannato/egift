/**
 * Where the hand is: the pointer, or the tilt of the phone, as two numbers
 * 0..1 written to `--lx` and `--ly` on the root. The foil of the amount
 * catches its light from them. One listener for the page; nothing is read
 * from layout in the handler; off when the viewer asks for reduced motion.
 *
 * A third number, `--py`, is the pointer's height while it is over the wrapper's
 * picture (`.plate`), and stays where it was once the pointer leaves it. The
 * wide layout slides the picture by it when the picture stands large
 * (wrapSize.ts): a hand at work in the capsule beside the picture (an address, a
 * button) no longer drags the picture about, and the whole of it is still looked
 * over by moving the pointer across it. A small picture is seen whole and slides
 * nowhere, so the number is not written: each writing styles the whole page again.
 */
import { lowGraphics } from './calm';

let started = false;

export function clamp01(v: number): number {
    return v < 0 ? 0 : v > 1 ? 1 : v;
}

/** Tilt in degrees to 0..1: a phone held at about 45°, ±30° either way. Pure. */
export function tiltToLight(gamma: number, beta: number): [number, number] {
    return [clamp01(0.5 + gamma / 60), clamp01(0.5 + (beta - 45) / 60)];
}

export function startLight(): void {
    if (started || typeof window === 'undefined') return;
    try {
        if (typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    } catch {
        return;
    }
    started = true;
    const root = document.documentElement;
    let x = 0.32;
    let y = 0.4;
    /** The pointer's height over the picture; null until it has been there (the styles then use their own start). */
    let py: number | null = null;
    let pyWritten: number | null = null;
    let raf = 0;
    const flush = (): void => {
        raf = 0;
        // With light graphics the light stays where it was: a number written on the root is the whole page styled
        // again, at every move of the mouse. The picture's slide is kept: it is how a tall picture is looked over.
        if (!lowGraphics()) {
            root.style.setProperty('--lx', x.toFixed(3));
            root.style.setProperty('--ly', y.toFixed(3));
        }
        if (py !== null && py !== pyWritten) {
            pyWritten = py;
            root.style.setProperty('--py', py.toFixed(3));
        }
    };
    const set = (nx: number, ny: number, coarse = false): void => {
        // A phone held in the hand trembles all the time: a change too small to see is not written.
        if (coarse && Math.abs(clamp01(nx) - x) < 0.02 && Math.abs(clamp01(ny) - y) < 0.02) return;
        x = clamp01(nx);
        y = clamp01(ny);
        if (raf === 0 && typeof requestAnimationFrame === 'function') raf = requestAnimationFrame(flush);
    };
    window.addEventListener(
        'pointermove',
        e => {
            const w = window.innerWidth || 1;
            const hgt = window.innerHeight || 1;
            // Over a picture that stands large: its slide follows. Anywhere else the picture rests where it was left.
            const at = e.target;
            if (root.dataset.wrap === 'large' && typeof Element !== 'undefined' && at instanceof Element && at.closest('.plate') !== null) py = clamp01(e.clientY / hgt);
            set(e.clientX / w, e.clientY / hgt);
        },
        { passive: true },
    );
    window.addEventListener(
        'deviceorientation',
        e => {
            if (e.gamma === null || e.beta === null) return;
            const [lx, ly] = tiltToLight(e.gamma, e.beta);
            set(lx, ly, true);
        },
        { passive: true },
    );
}
