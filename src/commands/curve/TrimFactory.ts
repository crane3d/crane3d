import * as gk from '../../kernel/kernel';
import { getKernel, getKernelQueue, HandleRef } from '../../kernel/index';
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

                const infoRes = kernel.queries.getCurveCanonicalInfo({ handle: handle.raw });
                const isClosed = infoRes.ok ? infoRes.value.isClosed : false;

                const interval = new Interval(0, 1, isClosed);
                const keep = interval.multitrim(cuts.map(({ start, stop }) => [start, stop]));

                for (const k of keep) {
                    const span = Math.abs(k.end - k.start);
                    if (span < 1e-6) continue;

                    const tStart = k.start;
                    const tEnd = k.end;

                    if (isClosed && (tEnd > 1 + 1e-6 || tStart > tEnd)) {
                        // Wrap-around interval on a closed curve: trim into two native pieces and join
                        const normStart = ((tStart % 1) + 1) % 1;
                        const normEnd = ((tEnd % 1) + 1) % 1;
                        const pieces = [];
                        if (1 - normStart > 1e-6) {
                            const r1 = kernel.curves.trimCurve({ handle: handle.raw, tStart: normStart, tEnd: 1, normalized: true });
                            if (r1.ok) pieces.push(r1.value);
                        }
                        if (normEnd > 1e-6) {
                            const r2 = kernel.curves.trimCurve({ handle: handle.raw, tStart: 0, tEnd: normEnd, normalized: true });
                            if (r2.ok) pieces.push(r2.value);
                        }
                        if (pieces.length === 2) {
                            const joined = kernel.curves.joinCurves({ handles: pieces, tolerance: 1e-3 });
                            for (const p of pieces) kernel.lifecycle.disposeHandle(p);
                            if (joined.ok) {
                                outputs.push(new HandleRef(joined.value, (h) => { kernel.lifecycle.disposeHandle(h); }));
                            }
                        } else if (pieces.length === 1) {
                            outputs.push(new HandleRef(pieces[0], (h) => { kernel.lifecycle.disposeHandle(h); }));
                        }
                        continue;
                    }

                    const clampedStart = Math.max(0, Math.min(1, tStart));
                    const clampedEnd = Math.max(0, Math.min(1, tEnd));
                    if (Math.abs(clampedEnd - clampedStart) < 1e-6) continue;

                    const res = kernel.curves.trimCurve({
                        handle: handle.raw,
                        tStart: Math.min(clampedStart, clampedEnd),
                        tEnd: Math.max(clampedStart, clampedEnd),
                        normalized: true,
                    });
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
