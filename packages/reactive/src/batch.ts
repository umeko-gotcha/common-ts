import { ReactiveAggregateError } from "./exception.js";
import { flush } from "./scheduler.js";


class BatcDepth {

    #batchDepth = 0;

    increment() {
        ++this.#batchDepth;
    }

    dicrement() {
        --this.#batchDepth;
    }

    isBatching() {
        return this.#batchDepth !== 0;
    }
}

Object.freeze(BatcDepth.prototype);
const batcDepth = new BatcDepth();

/**
 * バッチ処理を作成する
 * @param callback バッチ処理内で実行する関数
 */
const createBatch = (callback: () => void): void => {
    batcDepth.increment();
    const errors: unknown[] = [];
    try {
        callback();
    } catch (e: unknown) {
        errors.push(e);
    } finally {
        batcDepth.dicrement();
        if (!batcDepth.isBatching()) {
            try {
                flush();
            } catch (e: unknown) {
                errors.push(e);
            }
        }
    }

    if(errors.length > 0) {
        throw new ReactiveAggregateError(errors, "");
    }
};


export { createBatch, batcDepth };