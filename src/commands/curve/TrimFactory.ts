import * as gk from '../../kernel/kernel';
import { getKernel, getKernelQueue, HandleRef, type Vec3 } from '../../kernel/index';
import { GeometryFactory } from '../../command/GeometryFactory';
import * as visual from '../../visual_model/VisualModel';
import { Interval } from './Interval';

interface Fragment {
    infos: visual.FragmentInfo[];
    handle: HandleRef;
}

export default class TrimFactory extends GeometryFactory {
    set fragment(fragment: visual.SpaceInstance<visual.Curve3D>) {
        this.fragments = [fragment];
    }

    private infos: Map<visual.SpaceInstance<visual.Curve3D>, Fragment> = new Map();
    private _originals: visual.SpaceInstance<visual.Curve3D>[] = [];
    set fragments(fragments: visual.SpaceInstance<visual.Curve3D>[]) {
        const result = new Map<visual.SpaceInstance<visual.Curve3D>, Fragment>();
        for (const fragment of fragments) {
            const fragmentInfo = fragment.underlying.fragmentInfo;
            if (fragmentInfo === undefined) throw new Error("invalid precondition");
            const untrimmed = fragmentInfo.untrimmedAncestor;
            const handle = this.db.lookupHandle?.(untrimmed);
            if (!handle) throw new Error("invalid precondition: missing SMLib HandleRef");
            if (!result.has(untrimmed)) {
                result.set(untrimmed, { infos: [], handle });
            }
            const info = result.get(untrimmed)!;
            info.infos.push(fragmentInfo);
        }
        this._originals = [...result.keys()];
        this.infos = result;
    }

    cut(inst: visual.SpaceInstance<visual.Curve3D>, start: number, stop: number) {
        const handle = this.db.lookupHandle?.(inst);
        if (!handle) throw new Error("invalid precondition: missing SMLib HandleRef");
        this._originals.push(inst);
        this.infos = new Map();
        this.infos.set(inst, { handle, infos: [{ start, stop, untrimmedAncestor: inst }] });
    }

    async calculate() {
        const { infos } = this;
        const kernel = getKernel();

        return getKernelQueue().enqueue(() => {
            const outputs: HandleRef[] = [];
            for (const [, fragment] of infos) {
                const { infos: cuts, handle } = fragment;
                if (cuts.length === 1) {
                    const { start, stop } = cuts[0];
                    if (start === -1 && stop === -1) continue;
                }

                const sampleRes = kernel.curves.sampleCurve({ handle: handle.raw, chordTolerance: 0.01 });
                const isClosed = sampleRes.ok ? sampleRes.value.isClosed : false;

                const interval = new Interval(0, 1, isClosed);
                const keep = interval.multitrim(cuts.map(({ start, stop }) => [start, stop]));

                for (const k of keep) {
                    const span = Math.abs(k.end - k.start);
                    if (span < 1e-6) continue;
                    const steps = Math.max(2, Math.min(64, Math.ceil(span * 48)));
                    const pts: Vec3[] = [];
                    for (let i = 0; i <= steps; i++) {
                        let t = k.start + ((k.end - k.start) * i) / steps;
                        if (isClosed) {
                            t = ((t % 1) + 1) % 1;
                        } else {
                            t = Math.max(0, Math.min(1, t));
                        }
                        const ev = kernel.curves.evaluateCurve({ handle: handle.raw, t });
                        if (ev.ok) {
                            const p = ev.value.point;
                            if (pts.length === 0 || Math.hypot(p[0] - pts[pts.length - 1][0], p[1] - pts[pts.length - 1][1], p[2] - pts[pts.length - 1][2]) > 1e-6) {
                                pts.push(p);
                            }
                        }
                    }
                    if (pts.length < 2) continue;

                    // Check if collinear -> createLine, otherwise createInterpolatedSpline
                    const first = pts[0];
                    const last = pts[pts.length - 1];
                    const dx = last[0] - first[0];
                    const dy = last[1] - first[1];
                    const dz = last[2] - first[2];
                    const len = Math.hypot(dx, dy, dz);
                    let isStraight = len > 1e-6;
                    if (isStraight && pts.length > 2) {
                        const ux = dx / len, uy = dy / len, uz = dz / len;
                        for (let i = 1; i < pts.length - 1; i++) {
                            const vx = pts[i][0] - first[0];
                            const vy = pts[i][1] - first[1];
                            const vz = pts[i][2] - first[2];
                            const cx = vy * uz - vz * uy;
                            const cy = vz * ux - vx * uz;
                            const cz = vx * uy - vy * ux;
                            if (Math.hypot(cx, cy, cz) > 1e-4) {
                                isStraight = false;
                                break;
                            }
                        }
                    }

                    const res = isStraight
                        ? kernel.curves.createLine({ start: first, end: last })
                        : kernel.curves.createInterpolatedSpline({ points: pts, closed: false });
                    if (res.ok) {
                        outputs.push(new HandleRef(res.value, (h) => { kernel.lifecycle.disposeHandle(h); }));
                    }
                }
            }
            return outputs as unknown as gk.SpaceInstance[];
        });
    }

    get originalItem() { return this._originals; }
}
