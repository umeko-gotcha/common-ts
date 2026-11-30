import type { Observer } from "./runtime.js";
import { currentObserver, computedDepth } from "./runtime.js";
import { ReactiveError } from "./exception.js";
import { flush } from "./scheduler.js";



/**
 * 状態を保持するためのシグナルクラス
 */
class Signal<T> {

    #value: T;
    #subscribers: Set<Observer>

    /** @param value 初期値 */
    constructor(value: T) {
        this.#value = value;
        this.#subscribers = new Set();
    }

    /** 
     * 値を取得する\
     * **※注意：メソッドを取り出して渡すとthisが失われるため型エラーになる。アロー関数で包んで渡すこと**
     * @example
     * createEffect(signal.get);         // 型エラー
     * createEffect(() => signal.get()); // OK
     */
    get (this: Signal<T>): T {
        // グローバルにコンテキストが実行中なら保持しておく
        const observer = currentObserver.getCurrentObserver();
        if(observer) {
            this.#subscribers.add(observer);
            // 依存しているObserverが自身の依存先を知るため
            // 自分に依存しているObserverをグローバルに共有する
            observer.deps.add(this.#subscribers);
        }
        return this.#value;
    }

    /** 
     * 値を設定する。newValueと以前の値が同じ場合は値の更新が走らない。
     * @param newValue 新しい値
     * 
     * 値の更新を他の依存対象に反映させる過程で例外が発生した場合、\
     * すべての更新処理が実行されてから例外として処理される。
     * 
     * **※注意：Effectに渡す関数内で同じSignalのget()を同じset()に入れると無限ループを起こす**
     * @example
     * const signal = new Signal(0);
     * createEffect(() => {
     *     signal.set(signal.get() + 1); // ← 無限ループを起こす
     * });
     * 
     */
    set (this: Signal<T>, newValue: T) {

        // もしComputedのcallback内でsetされていたらエラーにする
        if(computedDepth.isComputing()) {
            throw new ReactiveError("Computedの計算処理中にSignalのsetを実行することはできません。");
        }

        if (Object.is(newValue, this.#value)) {
            return;
        }
        this.#value = newValue;
        // 内部に保持したコンテキストを実行する
        // notifyの中でcleanUpが行われないため無限ループは起きない
        for(const subscriber of this.#subscribers) {
            subscriber.notify();
        }
        // 自身に依存する全てをスケジュールに登録した後に実行する
        // #NOTE: batch実装の時はここでflushするかどうかの分岐がある
        flush();
    }
}


export { Signal };