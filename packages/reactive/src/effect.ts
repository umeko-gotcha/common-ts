import type { Observer, Owner, Dispose } from "./runtime.js";
import { ReactiveError } from "./exception.js";
import { currentObserver, currentOwner, cleanUp, disposeChildren, computedDepth } from "./runtime.js";
import { schedule } from "./scheduler.js";




/**
 * 呼び出しているSignalの変更によって自動追従するためのEffectを作成する
 * @param callback signal<T>.get()を内部で実行している関数
 * @return 作成したEffectを削除するための関数
 * @throws Computed中にcreateEffectを実行、もしくはcallbackが例外を投げた場合
 * @example
 *  // signalを生成する
 *  const signal = new Signal<string>("hello");
 *  // signalのgetを呼び出している関数を定義する
 *  const callback = () => {
 *      console.log(signal.get());
 *  }
 *  // 定義したcallbackを渡す（初回実行される）
 *  createEffect(callback);
 *  // 再度signalに値をセットする
 *  signal.set("test"); // ← 値をセットしたタイミングでeffectに登録したcallbackが実行される
 */
const createEffect = (callback: (this: void) => void): Dispose => {

    // Computedの計算中にEffectの生成はできないようにする
    if(computedDepth.isComputing()) {
        throw new ReactiveError("Computedの計算処理中にcreateEffectを実行することはできません。")
    }
    
    /** 実際にSignalに実行される関数 */
    const run = () => {
        // observerがすでにdisposeされていたら処理しない
        if(observer.isDisposed) {
            return;
        }

        // 自分自身をグローバルに共有しcallback内で子が
        // 自身にownerを登録できるようにする
        const prevOwner = currentOwner.preview(selfOwner);

        // 自身の依存と自身への依存をそれぞれ解消してから処理を始める
        // すでに実行中の関数があれば一度内部に保持する
        // グローバルに登録する
        const prevObserver = currentObserver.preview(observer);
        try {
            callback();
        } finally {
            // callback内で例外が発生したかに関わらずグローバルに保持したコンテキストは解消しておく
            currentOwner.setCurrentOwner(prevOwner);
            currentObserver.setCurrentObserver(prevObserver);
            // もしcallback()内でdisposeを呼ばれている場合は再度cleanUpを実行する
            // #NOTE: callback実行中はcurrentObserverが自身を指したままのため、
            // dispose後に呼ばれたget()で再び依存が登録される。それを外すために再度cleanUpする
            // observer = null にする方針だとここでobserverの型がneverになるため不採用
            if (observer.isDisposed) {
                disposeChildren(selfOwner);
                cleanUp(observer);
            }
        }
    }

    /** モジュール内で実行中のcallbackを共有するためのObserver */
    const observer: Observer = {
        run,
        deps: new Set(),
        isDisposed: false,
        notify: () => schedule(observer),
    }

    /** 自身をメモリから解放するための関数 */
    const dispose = () => {
        // 依存している対象から自身を解除し自身を他から参照できないようにする
        // #NOTE: 実行後はrunとobserverが互いに参照しあっているだけなので参照値は破棄される
        selfOwner.dispose();
    }

    /** dispose時に連鎖して子の参照値を破棄するためのowner */
    const selfOwner: Owner = {
        // 自分自身にネストしているeffectを保持すること
        // 自身のネストしているeffectをcleanUpすること
        children: new Set(),
        dispose: () => {
            // すでにobserverが解除されていたら処理しない
            if(observer.isDisposed) {
                return;
            }
            // 自身の子と孫の関係を切る
            disposeChildren(selfOwner);
            // 親がいれば親から自分自身を削除する
            // 双方向に登録したものは、どちら側から解除しても、両側から外れるかを見る
            parentOwner?.children.delete(selfOwner);
            // 自身の依存関係自体も解消し、誰も管理していないしされていない状態にする
            cleanUp(observer);
            observer.isDisposed = true;
        }
    }

    // 処理終了後にまだ親がある（自分がネストしている）なら親に自分を登録する
    // ここまで来た時点でcreateEffectがcreateEffectの内部で動いている場合は
    // createEffectのrunで自身のOwnerをグローバルに共有する
    // → callback内にcreateEffectがある場合は下の処理で登録される
    const parentOwner = currentOwner.getCurrentOwner();
    parentOwner?.children.add(selfOwner);

    // effectを初回実行する
    try {
        run();
    } catch (e: unknown) {
        // 例外が発生した場合は登録済みの依存関係を解消してから処理を返す
        dispose();
        throw e;
    }
    // 無事にrunが実行できたらdisposeを返す
    return dispose;
}


export { createEffect }