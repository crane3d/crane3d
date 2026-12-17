import * as gk from '../src/kernel/kernel';
import { composeMainName, decomposeMainName } from "../src/util/Conversion";
import { AtomicRef, Redisposable, RefCounter } from "../src/util/Util";
import './matchers';

describe('RefCounter', () => {
    let refCounter: RefCounter<unknown>;

    beforeEach(() => {
        refCounter = new RefCounter();
    });

    test('incr/decr creates and deletes', () => {
        const x = {};
        expect(refCounter.has(x)).toBeFalsy();
        let d1: jest.Mock<unknown>, d2: jest.Mock<unknown>;
        refCounter.incr(x, new Redisposable(d1 = jest.fn()));
        refCounter.incr(x, new Redisposable(d2 = jest.fn()));
        expect(d1).not.toHaveBeenCalled();
        expect(d2).not.toHaveBeenCalled();
        refCounter.decr(x);
        expect(d1).not.toHaveBeenCalled();
        expect(d2).not.toHaveBeenCalled();
        refCounter.decr(x);
        expect(d1).toHaveBeenCalledTimes(1);
        expect(d2).toHaveBeenCalledTimes(1);
    });

    test('when refcounter is copied, the cleanup callbacks are called TWICE -- i.e., do not use Disposable', () => {
        const x = {};
        let d1: jest.Mock<unknown>;
        refCounter.incr(x, new Redisposable(d1 = jest.fn()));
        expect(d1).not.toHaveBeenCalled();

        const copy = new RefCounter(refCounter);

        refCounter.decr(x);
        expect(d1).toHaveBeenCalledTimes(1);

        copy.decr(x);
        expect(d1).toHaveBeenCalledTimes(2);
    });
});

test('compose & decompose main name', () => {
    const mainName = composeMainName(gk.CreatorType.FilletSolid, 1);
    const [type, clock] = decomposeMainName(mainName);
    expect(type).toBe(gk.CreatorType.FilletSolid);
    expect(clock).toBe(1);
});

describe('AtomicRef', () => {
    const ref = new AtomicRef("initial");

    test("compareAndSet", () => {
        const { clock: clock0, value: value0 } = ref.get();
        expect(value0).toBe("initial");

        ref.compareAndSet(clock0, "second");
        const { clock: clock1, value: value1 } = ref.get();
        expect(value1).toBe("second");

        ref.compareAndSet(clock0, "third");
        const { clock: clock2, value: value2 } = ref.get();
        expect(value2).toBe("second");

        ref.compareAndSet(clock1, "third");
        const { clock: clock3, value: value3 } = ref.get();
        expect(value3).toBe("third");
    });
});
