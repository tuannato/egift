/**
 * The renderer. It builds one `div.stage` of `img` layers with createElement
 * only, and moves them with 2D CSS transforms from `poseAt`. Translations are
 * percentages of each layer's own box, so nothing depends on the host's size
 * and resizing needs no observer.
 */
import './stage.css';
import type { Pose, StageClock, StageHandle, StageOptions, WrapperDef } from './format';
import { idleOffset, openLength, particlesAt, poseAt } from './timeline';
import { wrapperProblems } from './validate';

/** Length of the reduced-motion cross-fade: half fades out, the other half fades back in. */
const FADE_MS = 200;

const defaultClock = (): StageClock => ({
    now: () => performance.now(),
    raf: cb => requestAnimationFrame(() => cb()),
    caf: id => cancelAnimationFrame(id),
});

/** Round so transforms are stable strings (no 1e-7 noise). */
const r = (n: number): number => Math.round(n * 10000) / 10000;

function transformOf(p: Pose, boxW: number, boxH: number): string {
    return `translate(${r((p.x / boxW) * 100)}%, ${r((p.y / boxH) * 100)}%) rotate(${r(p.turn)}deg) scale(${r(p.sx)}, ${r(p.sy)})`;
}

/**
 * With nobody at the page for this long (no pointer, key, wheel, touch or scroll), the endless loops rest where
 * they are; the first sign of a hand starts them again from where they stopped. A scene left alone in a tab was
 * drawn sixty times a second for as long as the tab was in front: on Firefox, most of a processor.
 */
export const REST_AFTER_MS = 25_000;

/** Put a wrapper on the stage inside `host` (the stage fills `host`'s width, keeps the wrapper's aspect ratio). */
/** The most a layer of depth 1 shifts for parallax, in wrapper units. */
const PARALLAX_UNITS = 9;

export function mountStage(host: HTMLElement, def: WrapperDef, opts: StageOptions): StageHandle {
    const problems = wrapperProblems(def);
    if (problems.length > 0) {
        throw new Error(`This wrapper cannot be shown: ${problems.join(' ')}`);
    }
    // Art loads from this origin only: no scheme, no protocol-relative URL.
    if (typeof opts.assetBase !== 'string' || /^[a-z][a-z0-9+.-]*:/i.test(opts.assetBase) || opts.assetBase.startsWith('//') || opts.assetBase.includes('\\')) {
        throw new Error('assetBase must be a path on this origin, such as /wrappers/lixi/.');
    }
    if (opts.assetQuery !== undefined && !/^(\?v=[a-z0-9]{1,16})?$/.test(opts.assetQuery)) {
        throw new Error('assetQuery must be ?v= and a short version.');
    }
    const query = opts.assetQuery ?? '';
    const base = opts.assetBase === '' || opts.assetBase.endsWith('/') ? opts.assetBase : `${opts.assetBase}/`;

    const doc = host.ownerDocument;
    const clock = opts.clock ?? defaultClock();
    const [W, H] = def.size;
    const len = openLength(def);
    const reduced = opts.reducedMotion;
    const hasIdle = !reduced && (def.idle?.length ?? 0) > 0;
    const hasAfter = !reduced && (def.afterglow?.length ?? 0) > 0;
    // Parallax follows a mouse. On a touch screen it would follow the tilt of the hand, which never rests: every
    // layer would be moved, and held ready to move, for as long as the page is open. A phone has no room for that.
    const touch = (() => {
        try {
            return doc.defaultView?.matchMedia?.('(pointer: coarse)').matches === true;
        } catch {
            return false;
        }
    })();
    const hasDepth = !reduced && !touch && def.layers.some(l => (l.depth ?? 0) > 0);

    const root = doc.createElement('div');
    root.className = 'stage';
    root.style.setProperty('aspect-ratio', `${W} / ${H}`);
    root.style.setProperty('background', def.backdrop);

    // A layer used by a scatter step is only a source of copies: it never shows itself.
    const scatterLayers = new Set<string>();
    for (const s of def.open) if (s.kind === 'scatter') scatterLayers.add(s.layer);

    const boxes = new Map<string, readonly [number, number, number, number]>();
    const origins = new Map<string, string>();
    const arts = new Map<string, string>();
    const blends = new Map<string, string>();
    const els = new Map<string, HTMLImageElement>();
    /** Layers whose picture has not arrived (or failed) yet: frames drawn meanwhile say nothing of the machine. */
    let awaited = 0;

    function makeImg(layerId: string, cls: string): HTMLImageElement {
        const box = boxes.get(layerId)!;
        const img = doc.createElement('img');
        img.className = cls;
        img.src = base + arts.get(layerId)! + query;
        img.alt = '';
        img.draggable = false;
        img.decoding = 'async';
        img.style.setProperty('left', `${r((box[0] / W) * 100)}%`);
        img.style.setProperty('top', `${r((box[1] / H) * 100)}%`);
        img.style.setProperty('width', `${r((box[2] / W) * 100)}%`);
        img.style.setProperty('height', `${r((box[3] / H) * 100)}%`);
        img.style.setProperty('transform-origin', origins.get(layerId)!);
        const blend = blends.get(layerId);
        if (blend !== undefined) img.style.setProperty('mix-blend-mode', blend);
        return img;
    }

    for (const layer of def.layers) {
        boxes.set(layer.id, layer.box);
        const o = layer.origin ?? [0.5, 0.5];
        origins.set(layer.id, `${r(o[0] * 100)}% ${r(o[1] * 100)}%`);
        arts.set(layer.id, layer.art);
        if (layer.blend !== undefined) blends.set(layer.id, layer.blend);
        const img = makeImg(layer.id, 'stage-layer');
        awaited += 1;
        const arrived = (): void => {
            awaited -= 1;
        };
        img.addEventListener('load', arrived, { once: true });
        img.addEventListener('error', arrived, { once: true });
        if (scatterLayers.has(layer.id)) img.style.setProperty('opacity', '0');
        els.set(layer.id, img);
        root.appendChild(img);
    }
    host.appendChild(root);

    const pool = new Map<string, HTMLImageElement[]>();
    let animating = false;
    /** A hand is scrubbing through the opening (`seek` between its two ends): every layer may move at any moment. */
    let scrubbing = false;
    /** What was last asked for, so that asking again for the same thing writes nothing. */
    let promoted = 'none';

    /**
     * Which layers the browser is asked to keep ready to move. A layer kept
     * ready costs memory for all of its area, so only those that move are:
     * every layer while the opening plays; outside it, the few the endless
     * loop sways (idle while closed, the afterglow once open) and, with a
     * mouse, those that shift for parallax.
     */
    function setWillChange(on: boolean): void {
        animating = on;
        const all = on && (mode !== null || scrubbing);
        const want = !on ? 'none' : all ? 'all' : `some:${state}`;
        if (want === promoted) return;
        promoted = want;
        let some: Set<string> | null = null;
        if (on && !all) {
            some = new Set((state === 'open' ? (def.afterglow ?? []) : (def.idle ?? [])).map(st => st.layer));
            if (hasDepth) for (const l of def.layers) if ((l.depth ?? 0) > 0) some.add(l.id);
        }
        for (const [id, el] of els) el.style.setProperty('will-change', all || some?.has(id) ? 'transform, opacity' : '');
        for (const list of pool.values()) for (const el of list) el.style.setProperty('will-change', all ? 'transform, opacity' : '');
    }

    let state: 'closed' | 'opening' | 'open' = 'closed';
    let pos = 0; // ms into the opening
    let mode: 'play' | 'fade' | null = null;
    let fadeT = 0;
    let fadeSwapped = false;
    let last = 0;
    let rafId = 0;
    let revealed = false;
    let everOpened = false; // idle stops for good once open() has been called
    let destroyed = false;
    let promise: Promise<void> | null = null;
    let resolveOpen: (() => void) | null = null;

    /** This frame was asked for by the one before it: the time between them is one frame's time. */
    let chained = false;
    /** When a hand was last at the page, and the wall time the endless loops have spent resting since they began. */
    let touched = clock.now();
    let rested = 0;
    const resting = (): boolean => clock.now() - touched >= REST_AFTER_MS;
    /**
     * The endless loops' own time: wall time less the time spent resting. It stands still from the moment the rest
     * begins, whatever else is painted meanwhile (a phone's tilt still moves the parallax), so a sway goes on from
     * where it stopped.
     */
    const swayNow = (): number => Math.min(clock.now(), touched + REST_AFTER_MS) - rested;

    const hidden = (): boolean => doc.hidden === true;
    let onScreen = true; // until the observer says otherwise

    // Parallax: where the viewer "is", -1..1 on each axis, eased toward its target.
    const look = { x: 0, y: 0, tx: 0, ty: 0 };
    const lookMoving = (): boolean => Math.abs(look.tx - look.x) > 0.002 || Math.abs(look.ty - look.y) > 0.002;

    function paint(ms: number): void {
        const poses = poseAt(def, ms);
        const idle =
            state === 'closed' && hasIdle && !everOpened
                ? idleOffset(def, swayNow(), 'idle')
                : state === 'open' && hasAfter
                  ? idleOffset(def, swayNow(), 'afterglow')
                  : {};
        for (const layer of def.layers) {
            if (scatterLayers.has(layer.id)) continue;
            const p = poses[layer.id]!;
            const o = idle[layer.id];
            const el = els.get(layer.id)!;
            const d = hasDepth ? (layer.depth ?? 0) : 0;
            const base: Pose = d > 0 ? { ...p, x: p.x - look.x * d * PARALLAX_UNITS, y: p.y - look.y * d * PARALLAX_UNITS } : p;
            const shown: Pose = o
                ? { ...base, x: base.x + (o.x ?? 0), y: base.y + (o.y ?? 0), turn: p.turn + (o.turn ?? 0), sx: p.sx + (o.sx ?? 0), sy: p.sy + (o.sy ?? 0), opacity: p.opacity + (o.opacity ?? 0) }
                : base;
            const [, , bw, bh] = layer.box;
            el.style.setProperty('transform', transformOf(shown, bw, bh));
            el.style.setProperty('opacity', String(r(Math.min(1, Math.max(0, shown.opacity)))));
        }
        // Particles: pooled copies, created on demand.
        const used = new Map<string, number>();
        for (const part of particlesAt(def, ms)) {
            const step = def.open[part.step];
            if (!step || step.kind !== 'scatter') continue;
            const id = step.layer;
            const idx = used.get(id) ?? 0;
            used.set(id, idx + 1);
            let list = pool.get(id);
            if (!list) pool.set(id, (list = []));
            let el = list[idx];
            if (!el) {
                el = makeImg(id, 'stage-particle');
                if (animating && (mode !== null || scrubbing)) el.style.setProperty('will-change', 'transform, opacity');
                const src = els.get(id)!;
                root.insertBefore(el, src.nextSibling);
                list[idx] = el;
            }
            const [, , bw, bh] = boxes.get(id)!;
            el.style.setProperty('display', 'block');
            el.style.setProperty('transform', transformOf(part.pose, bw, bh));
            el.style.setProperty('opacity', String(r(part.pose.opacity)));
        }
        for (const [id, list] of pool) {
            const n = used.get(id) ?? 0;
            for (let i = n; i < list.length; i += 1) list[i]!.style.setProperty('display', 'none');
        }
    }

    function reveal(): void {
        if (revealed) return;
        revealed = true;
        opts.onReveal?.();
    }

    /** Resolve a pending open(). The promise is kept (so a second open() returns the same one) unless `forget`. */
    function settle(forget = false): void {
        const done = resolveOpen;
        resolveOpen = null;
        if (forget) promise = null;
        done?.();
    }

    function cancelLoop(): void {
        if (rafId !== 0) clock.caf(rafId);
        rafId = 0;
        chained = false;
    }

    function wantsLoop(): boolean {
        if (destroyed || hidden()) return false;
        // Off-screen, only the endless loops (idle, afterglow, parallax) rest; a playing opening finishes.
        if (!onScreen && mode === null) return false;
        if (mode !== null || (hasDepth && lookMoving())) return true;
        // The endless sway rests once nobody has been at the page for a while.
        return !resting() && ((state === 'closed' && hasIdle && !everOpened) || (state === 'open' && hasAfter));
    }

    function schedule(): void {
        if (rafId !== 0 || !wantsLoop()) return;
        if (!animating) setWillChange(true);
        rafId = clock.raf(tick);
    }

    function stopLoop(): void {
        cancelLoop();
        if (animating) setWillChange(false);
    }

    function finish(): void {
        mode = null;
        scrubbing = false;
        stopLoop();
        root.style.removeProperty('opacity');
        pos = len;
        state = 'open';
        paint(len);
        reveal();
        settle();
        schedule(); // the afterglow, if the wrapper has one
    }

    function tick(): void {
        rafId = 0;
        const wasChained = chained;
        chained = false;
        if (destroyed) return;
        const now = clock.now();
        const dt = Math.max(0, now - last);
        last = now;
        if (hasDepth) {
            const k = Math.min(1, dt / 120); // ease toward the target, frame-rate independent enough
            look.x += (look.tx - look.x) * k;
            look.y += (look.ty - look.y) * k;
        }
        if (mode === 'play') {
            pos = Math.min(len, pos + dt);
            if (pos >= len) {
                finish();
                return;
            }
            paint(pos);
            if (pos >= def.revealAt) reveal();
        } else if (mode === 'fade') {
            fadeT += dt;
            if (fadeT >= FADE_MS) {
                finish();
                return;
            }
            const half = FADE_MS / 2;
            if (fadeT >= half && !fadeSwapped) {
                fadeSwapped = true;
                pos = len;
                paint(len);
                reveal();
            }
            const o = fadeT < half ? 1 - fadeT / half : (fadeT - half) / half;
            root.style.setProperty('opacity', String(r(o)));
        } else {
            paint(pos); // idle sway, the afterglow once open, or parallax settling
            if (wasChained && awaited <= 0) opts.onFrame?.(dt);
        }
        schedule();
        chained = rafId !== 0;
        // Nothing asked for another frame because nobody is at the page: the layers are let go until a hand returns.
        if (rafId === 0 && mode === null && resting() && animating) setWillChange(false);
    }

    function onVisibility(): void {
        if (destroyed) return;
        if (hidden()) {
            cancelLoop(); // time spent hidden is not played
        } else {
            last = clock.now();
            schedule();
        }
    }
    doc.addEventListener('visibilitychange', onVisibility);

    // Rest the endless loops while the stage is scrolled out of view (several stages may be mounted at once).
    let observer: IntersectionObserver | null = null;
    if (typeof IntersectionObserver === 'function') {
        observer = new IntersectionObserver(entries => {
            const e = entries[entries.length - 1];
            if (destroyed || !e || e.isIntersecting === onScreen) return;
            onScreen = e.isIntersecting;
            if (onScreen) {
                last = clock.now();
                schedule();
            } else if (mode === null) {
                cancelLoop();
            }
        });
        observer.observe(root);
    }

    // The pointer anywhere on the page (the frame may cover the stage with a
    // transparent button) and, where the browser gives it without a prompt, the
    // phone's tilt. Both only set a target; the frame loop eases toward it.
    const win = doc.defaultView;
    function lookAt(x: number, y: number): void {
        look.tx = Math.max(-1, Math.min(1, x));
        look.ty = Math.max(-1, Math.min(1, y));
        if (!destroyed && lookMoving()) {
            if (rafId === 0) last = clock.now();
            schedule();
        }
    }
    function onPointer(e: PointerEvent): void {
        const b = root.getBoundingClientRect();
        if (b.width <= 0 || b.height <= 0) return;
        lookAt((e.clientX - (b.left + b.width / 2)) / b.width, (e.clientY - (b.top + b.height / 2)) / b.height);
    }
    function onTilt(e: DeviceOrientationEvent): void {
        if (e.gamma === null || e.beta === null) return;
        lookAt(e.gamma / 25, (e.beta - 45) / 25); // a phone held at ~45°, ±25° of tilt
    }
    if (hasDepth && win) {
        win.addEventListener('pointermove', onPointer, { passive: true });
        win.addEventListener('deviceorientation', onTilt, { passive: true });
    }
    /** A hand is at the page: the sway goes on from where it rested. (The tilt of a phone is not a hand: it never rests.) */
    function onHand(): void {
        if (destroyed) return;
        const now = clock.now();
        const over = now - (touched + REST_AFTER_MS);
        if (over > 0) rested += over;
        touched = now;
        if (rafId === 0) {
            last = now;
            schedule();
        }
    }
    const HAND = ['pointermove', 'pointerdown', 'keydown', 'wheel', 'touchstart'] as const;
    if ((hasIdle || hasAfter) && win) {
        for (const e of HAND) win.addEventListener(e, onHand, { passive: true });
        doc.addEventListener('scroll', onHand, { passive: true, capture: true });
    }

    paint(0);
    schedule();

    const handle: StageHandle = {
        get state() {
            return state;
        },
        open(): Promise<void> {
            if (promise) return promise;
            if (destroyed || state === 'open') return Promise.resolve();
            everOpened = true;
            state = 'opening';
            promise = new Promise<void>(res => {
                resolveOpen = res;
            });
            const p = promise;
            cancelLoop();
            last = clock.now();
            if (reduced) {
                mode = 'fade';
                fadeT = 0;
                fadeSwapped = false;
                paint(0);
            } else {
                mode = 'play';
                scrubbing = false;
                setWillChange(true); // the opening moves every layer
                if (pos >= len) {
                    finish();
                    return p;
                }
                paint(pos);
                if (pos >= def.revealAt) reveal();
            }
            schedule();
            return p;
        },
        skip(): void {
            if (destroyed) return;
            everOpened = true;
            finish();
        },
        seek(ms: number): void {
            if (destroyed) return;
            mode = null;
            cancelLoop();
            root.style.removeProperty('opacity');
            const t = Number.isNaN(ms) ? 0 : Math.min(len, Math.max(0, ms));
            pos = t;
            state = t >= len ? 'open' : t <= 0 ? 'closed' : 'opening';
            // Between the two ends a hand is pulling the opening along, frame after frame: the layers stay ready
            // for as long as it does. At either end they are let go (the idle loop asks again for its few).
            scrubbing = state === 'opening';
            setWillChange(scrubbing);
            paint(t);
            if (t >= def.revealAt) reveal();
            settle(true);
            last = clock.now();
            schedule();
        },
        destroy(): void {
            if (destroyed) return;
            destroyed = true;
            mode = null;
            cancelLoop();
            doc.removeEventListener('visibilitychange', onVisibility);
            observer?.disconnect();
            if (hasDepth && win) {
                win.removeEventListener('pointermove', onPointer);
                win.removeEventListener('deviceorientation', onTilt);
            }
            if ((hasIdle || hasAfter) && win) {
                for (const e of HAND) win.removeEventListener(e, onHand);
                doc.removeEventListener('scroll', onHand, { capture: true });
            }
            root.remove();
            pool.clear();
            els.clear();
            settle(true);
        },
    };
    return handle;
}
